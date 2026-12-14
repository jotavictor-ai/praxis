import { Router } from 'express';
import fs from 'fs';
import path from 'path';
import { isWebAuthEnabled, LEGACY_OWNER } from '../praxisAuth.js';
import { asyncRoute } from '../lib/asyncRoute.js';
import { readAgentBoard } from '../lib/agentBoard.js';
import { buildGovernanceSnapshot } from '../services/governance.js';

const DEFAULT_KANBAN_DB = '/root/.hermes/kanban.db';

const publicBackupReasons = new Set([
  'Falha no gzip.',
  'O arquivo gzip está corrompido.',
  'O arquivo registrado não foi encontrado.',
  'O tamanho do arquivo mudou desde o backup.',
]);

export function readBackupMeta(backupDir, { owner, now = Date.now() } = {}) {
  const dailyDir = path.join(backupDir, 'daily');
  let arquivos = [];
  let last = null;
  try {
    arquivos = fs.readdirSync(dailyDir, { withFileTypes: true })
      .filter(item => item.isFile() && item.name.endsWith('.db.gz')).map(item => item.name);
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  try {
    last = JSON.parse(fs.readFileSync(path.join(backupDir, 'last-backup.json'), 'utf8'));
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (last) {
    // O inventário individual fica no metadado privado do servidor.
    delete last.user_counts;
    const ultimaCopia = last.last_success_at || last.at;
    last.stale = now - Date.parse(ultimaCopia) > 36 * 60 * 60 * 1000;
    if (last.verified !== false) {
      if (!arquivos.includes(last.daily)) {
        last.verified = false;
        last.reason = 'O arquivo registrado não foi encontrado.';
      } else if (Number.isFinite(last.bytes) && fs.statSync(path.join(dailyDir, last.daily)).size !== last.bytes) {
        last.verified = false;
        last.reason = 'O tamanho do arquivo mudou desde o backup.';
      }
    }
    if (owner !== LEGACY_OWNER) {
      // O motivo gravado pelo script pode conter a saída do sistema e o caminho de outra conta.
      const { at, daily, bytes, verified, last_success_at, stale, reason } = last;
      last = { at, daily, bytes, verified, last_success_at, stale,
        reason: reason && !publicBackupReasons.has(reason) ? 'Não foi possível verificar o arquivo.' : reason };
    }
  }
  return {
    ok: true, ...(owner === LEGACY_OWNER && { backup_dir: backupDir }),
    daily_snapshots: arquivos.length, last, cron_hint: '15 3 * * * scripts/praxis-backup.sh',
  };
}

export function registerOpsRoutes(app, { apiDir, storage, firebaseMode = 'off' }) {
  app.get('/api/health', (req, res) => {
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      webAuth: isWebAuthEnabled(),
      // off | emulator | google (FROZEN 12.1): o modo emulador nunca pode passar despercebido.
      firebase_mode: firebaseMode,
    });
  });

  app.get('/api/export', asyncRoute(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    if (req.praxisAuth?.type === 'api_key') {
      return res.status(403).json({ error: 'A exportação exige a sessão da sua conta.' });
    }
    if (req.praxisAuth?.type !== 'session' || !req.praxisOwner) {
      return res.status(401).json({ error: 'Entre na sua conta para exportar os dados.' });
    }
    let tables;
    try {
      tables = await storage.dataExport.read();
    } catch {
      return res.status(500).json({ error: 'Não foi possível gerar a exportação. Tente de novo.' });
    }
    const exported_at = new Date().toISOString();
    res.attachment('praxis-export-' + exported_at.slice(0, 10) + '.json');
    res.json({ format_version: 1, exported_at, owner: req.praxisOwner, tables });
  }));

  app.get('/api/ops/backup-meta', (req, res) => {
    try {
      const backupDir = process.env.BACKUP_DIR || path.join(apiDir, 'backups');
      res.set('Cache-Control', 'private, no-store').json(readBackupMeta(backupDir, { owner: req.praxisOwner }));
    } catch {
      res.status(500).json({ error: 'Não foi possível ler o registro do backup.' });
    }
  });

  app.get('/api/ops/agent-board', (req, res) => {
    try {
      const dbPath = process.env.HERMES_KANBAN_DB || DEFAULT_KANBAN_DB;
      res.set('Cache-Control', 'private, no-store').json(
        readAgentBoard(dbPath, {
          owner: req.praxisOwner,
          isDemo: Boolean(req.praxisAuth?.user?.is_demo),
        }),
      );
    } catch {
      res.status(500).json({ error: 'Não foi possível ler o quadro de agentes.' });
    }
  });

  app.get('/api/ops/governance', asyncRoute(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    if (!req.praxisAuth) {
      return res.status(401).json({ error: 'Unauthorized', code: 'auth_required' });
    }
    try {
      const snapshot = await buildGovernanceSnapshot({
        storage,
        owner: req.praxisOwner,
        isDemo: Boolean(req.praxisAuth?.user?.is_demo),
      });
      res.json(snapshot);
    } catch {
      res.status(500).json({ error: 'Não foi possível carregar a central de governança.' });
    }
  }));
}

/** Optional: categories as tiny router */
export function createCategoriesRouter(CATEGORIES) {
  const router = Router();
  router.get('/', (req, res) => {
    const list = Object.entries(CATEGORIES).map(([key, val]) => ({ key, ...val }));
    res.json(list);
  });
  return router;
}
