import { randomUUID, timingSafeEqual } from 'crypto';
import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { assertUserId, keepScope } from '../lib/tenantDb.js';
import { LEGACY_OWNER } from '../praxisAuth.js';
import {
  listCaptures,
  getCapture,
  runCaptureTranscription,
  saveCaptureParsedItems,
  archiveCapture,
  CAPTURE_STATUSES,
  enqueueTextCapture,
} from '../captureQueue.js';
import { requireDemoScope } from './insights.js';
import { consumeDailyQuota, createTranscriptionSlots, sendQuotaExceeded, tryDailyQuota } from '../lib/modelRequestBudget.js';

function safeSecretEqual(candidate, expected) {
  if (!candidate || !expected) return false;
  const a = Buffer.from(String(candidate), 'utf8');
  const b = Buffer.from(String(expected), 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

const transcriptionFailure = 'Não foi possível transcrever o áudio.';
const publicCaptureErrors = new Set(['Transcrição vazia', 'Arquivo de áudio ausente no servidor.', transcriptionFailure]);
const captureWebhookLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Muitas tentativas. Tente novamente mais tarde.' },
});

function publicCapture(row) {
  const { audio_path: _path, ...capture } = row;
  if (capture.error_message && !publicCaptureErrors.has(capture.error_message)) capture.error_message = transcriptionFailure;
  return capture;
}

function privateAudioDirectory(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || (process.getuid && stat.uid !== process.getuid())) {
    throw Object.assign(new Error('Pasta de áudio indisponível.'), { code: 'EACCES' });
  }
  if ((stat.mode & 0o777) !== 0o700) fs.chmodSync(dir, 0o700);
  return dir;
}

/**
 * Voice capture + STT routes.
 * Registers absolute paths: /api/transcribe, /api/captures/*, /api/webhooks/capture-text
 * Production paths for TRANSCRIBE_PYTHON default remain /root/.hermes/...
 */
export function registerCaptureRoutes(app, {
  db, apiDir, uploadDir = path.join(os.tmpdir(), 'praxis-audio-' + (process.getuid?.() ?? 'local')),
  maxAudioBytes = 10 * 1024 * 1024,
  isDemoScope,
  accountExists = null,
}) {
  requireDemoScope(isDemoScope, 'registerCaptureRoutes');
  // Áudio sai para o Gemini (transcribe_audio.py) e ocupa a vaga única de transcrição: bloqueado na demo,
  // antes de receber o arquivo, mesmo com PRAXIS_DEMO_AI=live.
  const blockDemoAudio = (req, res, next) => {
    if (!isDemoScope(req)) return next();
    return res.status(403).json({
      error: 'A transcrição de áudio está desativada no modo demonstração.',
      code: 'demo_blocked',
    });
  };
  const CAPTURE_DIR = path.join(apiDir, 'uploads', 'captures');
  try {
    privateAudioDirectory(CAPTURE_DIR);
  } catch { /* A gravação confere novamente e devolve o erro à rota. */ }
  const ALLOWED_AUDIO_MIME_TYPES = new Set([
    'audio/webm',
    'audio/wav',
    'audio/wave',
    'audio/x-wav',
    'audio/mpeg',
    'audio/mp3',
    'audio/mp4',
    'audio/ogg',
    'video/webm',
  ]);
  const upload = multer({
    storage: multer.diskStorage({
      destination(_req, _file, done) {
        let dir;
        try { dir = privateAudioDirectory(uploadDir); } catch (error) { return done(error); }
        done(null, dir);
      },
    }),
    limits: { fileSize: maxAudioBytes },
    fileFilter: (req, file, cb) => {
      if (ALLOWED_AUDIO_MIME_TYPES.has(file.mimetype)) return cb(null, true);
      cb(Object.assign(new Error('Envie um arquivo de áudio compatível.'), { status: 415 }));
    },
  }).single('audio');
  const receiveAudio = keepScope((req, res, next) => upload(req, res, error => {
    if (!error) return next();
    if (error.status === 415) return res.status(415).json({ error: 'Envie um arquivo de áudio compatível.' });
    if (error.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'O áudio passou do tamanho permitido.' });
    if (error instanceof multer.MulterError || !error.code) return res.status(400).json({ error: 'Confira o arquivo de áudio enviado.' });
    return res.status(500).json({ error: 'Não foi possível receber o áudio.' });
  }));
  // M2: uma vaga só do titular + pool comum (FORJA_MAX_ACTIVE_TRANSCRIPTIONS), uma ativa por conta;
  // conta não titular gasta a cota diária de transcrição (PRAXIS_TRANSCRIBE_DAILY_QUOTA).
  const transcriptionSlots = createTranscriptionSlots();
  const BUSY = { error: 'Transcription busy. Tente de novo em instantes.' };
  /** Cota do dia e vaga, nessa ordem. Devolve release ou null (resposta já enviada). */
  function reserveTranscription(req, res) {
    const release = transcriptionSlots.acquire(req.praxisOwner);
    if (!release) {
      res.status(429).json(BUSY);
      return null;
    }
    if (!consumeDailyQuota(app, req, res, 'transcribe')) {
      release();
      return null;
    }
    return release;
  }
  /**
   * Transcritor medido (QA r1 Q6): a primeira chamada já foi paga por reserveTranscription; cada tentativa
   * seguinte paga a sua. Sem cota, a tentativa não chama o transcritor e a rota responde 429.
   */
  function meteredTranscription(req) {
    const state = { calls: 0, quotaStop: null };
    const run = async (audioPath) => {
      state.calls += 1;
      if (state.calls > 1) {
        const quota = tryDailyQuota(app, req, 'transcribe');
        if (!quota.allowed) {
          state.quotaStop = quota;
          throw new Error('Cota diária de transcrição esgotada.');
        }
      }
      return runLocalTranscription(audioPath);
    };
    return { run, state };
  }
  const TRANSCRIBE_TIMEOUT_MS = Number(process.env.FORJA_TRANSCRIBE_TIMEOUT_MS || 120000);
  const TRANSCRIBE_PYTHON = process.env.FORJA_TRANSCRIBE_PYTHON || '/root/.hermes/venvs/forja-stt/bin/python3';
  const CAPTURE_WEBHOOK_SECRET = String(process.env.PRAXIS_CAPTURE_WEBHOOK_SECRET || '').trim();


  function safeUnlink(filePath) {
    if (!filePath) return;
    try { fs.unlinkSync(filePath); } catch {}
  }

  function runLocalTranscription(audioPath) {
    const scriptPath = path.join(apiDir, 'transcribe_audio.py');
    return new Promise((resolve, reject) => {
      execFile(
        TRANSCRIBE_PYTHON,
        [scriptPath, audioPath],
        {
          encoding: 'utf-8',
          timeout: TRANSCRIBE_TIMEOUT_MS,
          env: {
            ...process.env,
            HOME: process.env.HOME || '/root',
          },
          maxBuffer: 10 * 1024 * 1024,
        },
        (error, stdout) => {
          if (error) {
            return reject(new Error(transcriptionFailure, { cause: error }));
          }
          try {
            const parsed = JSON.parse(stdout || '{}');
            resolve(parsed);
          } catch (parseError) {
            reject(new Error(transcriptionFailure, { cause: parseError }));
          }
        }
      );
    });
  }

  // ==================== TRANSCRIPTION ====================
  app.post('/api/transcribe', blockDemoAudio, receiveAudio, async (req, res) => {
    const startedAt = Date.now();
    const audioPath = req.file?.path;
    let releaseSlot = null;
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'No audio file provided' });
      }
      releaseSlot = reserveTranscription(req, res);
      if (!releaseSlot) return undefined;

      let result;
      try {
        result = await runLocalTranscription(audioPath);
      } catch (sttError) {
        console.error('Local STT error:', sttError.message);
        return res.status(503).json({
          error: 'STT backend not configured or failed',
          detail: 'A transcrição local da Praxis ainda não está disponível neste servidor.',
        });
      }

      const text = String(result.text || '').trim();
      const language = result.language || 'pt';
      if (!text) {
        return res.status(422).json({ error: 'Empty transcription' });
      }

      const id = randomUUID();
      db.prepare(`
        INSERT INTO transcriptions (id, audio_path, text, language, duration_ms)
        VALUES (?, ?, ?, ?, ?)
      `).run(id, null, text, language, Date.now() - startedAt);

      res.json({
        id,
        text,
        language,
        success: true,
      });
    } catch (error) {
      console.error('Transcription error:', error);
      res.status(500).json({ error: 'Transcription failed' });
    } finally {
      releaseSlot?.();
      safeUnlink(audioPath);
    }
  });

  function audioExtensionForMime(mime) {
    if (!mime) return 'webm';
    if (mime.includes('ogg')) return 'ogg';
    if (mime.includes('wav')) return 'wav';
    if (mime.includes('mpeg') || mime.includes('mp3')) return 'mp3';
    return 'webm';
  }

  /** Áudio do dono legado fica onde sempre ficou; o das outras contas, em pasta própria. */
  function captureDirFor(owner) {
    privateAudioDirectory(CAPTURE_DIR);
    if (!owner || owner === LEGACY_OWNER) return CAPTURE_DIR;
    // FROZEN 12.4: upload em voo de conta já apagada não recria a pasta dela.
    if (typeof accountExists === 'function' && !accountExists(owner)) {
      throw Object.assign(new Error('Conta inexistente.'), { code: 'ACCOUNT_GONE' });
    }
    const dir = path.join(CAPTURE_DIR, 'users', assertUserId(owner));
    return privateAudioDirectory(dir);
  }

  function persistCaptureAudio(tempPath, captureId, mime, owner) {
    const ext = audioExtensionForMime(mime);
    const destPath = path.join(captureDirFor(owner), `${captureId}.${ext}`);
    fs.chmodSync(tempPath, 0o600);
    fs.copyFileSync(tempPath, destPath, fs.constants.COPYFILE_EXCL);
    return destPath;
  }

  // ==================== CAPTURE QUEUE (voz) ====================
  app.get('/api/captures', (req, res) => {
    const status = req.query.status || 'failed,transcribed,parsed';
    const limit = req.query.limit || 30;
    res.json(listCaptures(db, { status, limit }).map(publicCapture));
  });

  app.get('/api/captures/pending-count', (req, res) => {
    const row = db
      .prepare(
        `SELECT COUNT(*) AS n FROM capture_queue WHERE status IN ('failed', 'transcribed', 'parsed')`,
      )
      .get();
    res.json({ count: row?.n || 0 });
  });

  app.get('/api/captures/:id', (req, res) => {
    const cap = getCapture(db, req.params.id);
    if (!cap) return res.status(404).json({ error: 'Capture not found' });
    res.json(publicCapture(cap));
  });

  app.post('/api/captures', blockDemoAudio, receiveAudio, async (req, res) => {
    const startedAt = Date.now();
    let tempPath = req.file?.path;
    let unregisteredPath = null;
    let releaseSlot = null;
    try {
      if (!req.file) return res.status(400).json({ error: 'No audio file provided' });
      releaseSlot = reserveTranscription(req, res);
      if (!releaseSlot) return undefined;

      const captureId = randomUUID();
      unregisteredPath = persistCaptureAudio(tempPath, captureId, req.file.mimetype, req.praxisOwner);
      safeUnlink(tempPath);
      tempPath = null;

      db.prepare(`
        INSERT INTO capture_queue (id, status, audio_path, audio_mime, audio_bytes, attempt_count, max_attempts)
        VALUES (?, ?, ?, ?, ?, 0, 2)
      `).run(
        captureId,
        CAPTURE_STATUSES.PENDING,
        unregisteredPath,
        req.file.mimetype || 'audio/webm',
        req.file.size || 0,
      );
      unregisteredPath = null;

      const metered = meteredTranscription(req);
      const result = await runCaptureTranscription(db, captureId, {
        runLocalTranscription: metered.run,
        startedAt,
      });

      if (!result.ok && metered.state.quotaStop) return sendQuotaExceeded(res, metered.state.quotaStop.retryAfterSeconds);
      if (!result.ok) {
        const status = result.exhausted ? 503 : 422;
        return res.status(status).json(result);
      }
      return res.json(result);
    } catch (error) {
      console.error('Capture enqueue error:', error);
      return res.status(500).json({ error: 'Capture failed', detail: 'Não foi possível guardar a captura.' });
    } finally {
      releaseSlot?.();
      safeUnlink(tempPath);
      safeUnlink(unregisteredPath);
    }
  });

  function handleTextCapture(req, res, source) {
    const body = req.body || {};
    const text =
      body.text
      ?? body.message
      ?? (body.title && body.url ? `${body.title}\n${body.url}` : null)
      ?? body.title
      ?? '';
    const result = enqueueTextCapture(db, {
      text,
      source: body.source || source,
    });
    if (!result.ok) {
      return res.status(400).json(result);
    }
    return res.status(201).json(result);
  }

  app.post('/api/captures/text', (req, res) => {
    return handleTextCapture(req, res, 'app');
  });

  app.post('/api/webhooks/capture-text', captureWebhookLimiter, (req, res) => {
    if (!CAPTURE_WEBHOOK_SECRET) {
      return res.status(503).json({ error: 'Webhook not configured', code: 'webhook_disabled' });
    }
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ')
      ? header.slice(7)
      : String(req.headers['x-praxis-capture-token'] || '');
    if (!safeSecretEqual(token, CAPTURE_WEBHOOK_SECRET)) {
      return res.status(401).json({ error: 'Unauthorized', code: 'webhook_unauthorized' });
    }
    return handleTextCapture(req, res, 'telegram');
  });

  app.post('/api/captures/:id/retry', blockDemoAudio, async (req, res) => {
    const startedAt = Date.now();
    let releaseSlot = null;
    try {
      const cap = getCapture(db, req.params.id);
      if (!cap) return res.status(404).json({ error: 'Capture not found' });
      releaseSlot = reserveTranscription(req, res);
      if (!releaseSlot) return undefined;
      db.prepare(
        `UPDATE capture_queue SET attempt_count = 0, error_message = NULL, updated_date = datetime('now') WHERE id = ?`,
      ).run(req.params.id);

      const metered = meteredTranscription(req);
      const result = await runCaptureTranscription(db, req.params.id, {
        runLocalTranscription: metered.run,
        startedAt,
      });
      if (!result.ok && metered.state.quotaStop) return sendQuotaExceeded(res, metered.state.quotaStop.retryAfterSeconds);
      if (!result.ok) {
        return res.status(result.exhausted ? 503 : 422).json(result);
      }
      return res.json(result);
    } catch (error) {
      console.error('Capture retry error:', error);
      return res.status(500).json({ error: 'Retry failed', detail: transcriptionFailure });
    } finally {
      releaseSlot?.();
    }
  });

  app.patch('/api/captures/:id', (req, res) => {
    const cap = getCapture(db, req.params.id);
    if (!cap) return res.status(404).json({ error: 'Capture not found' });
    const { parsed_items: parsedItems, status } = req.body || {};
    if (parsedItems !== undefined) {
      return res.json(publicCapture(saveCaptureParsedItems(db, req.params.id, parsedItems)));
    }
    if (status === CAPTURE_STATUSES.ARCHIVED) {
      return res.json(publicCapture(archiveCapture(db, req.params.id)));
    }
    return res.status(400).json({ error: 'Nothing to update' });
  });


}
