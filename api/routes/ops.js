import { Router } from 'express';
import fs from 'fs';
import path from 'path';
import { isWebAuthEnabled, LEGACY_OWNER } from '../praxisAuth.js';
import { asyncRoute } from '../lib/asyncRoute.js';
import { readAgentBoard } from '../lib/agentBoard.js';
import { buildGovernanceSnapshot } from '../services/governance.js';

const DEFAULT_KANBAN_DB = '/root/.hermes/kanban.db';

const CRON_HINT = '15 3 * * * scripts/praxis-backup.sh';
const STALE_MS = 36 * 60 * 60 * 1000;
const ACCOUNT_ID = /^[0-9a-f]{32}$/;

/**
 * B3 (FROZEN 5.10): conta não titular vê só os próprios arquivos (praxis-user-<id>-<data>.db.gz em users/,
 * os diários; o script só publica arquivo já verificado), nunca o registro do banco principal.
 */
function readAccountBackupMeta(backupDir, owner, now) {
  const empty = { ok: true, daily_snapshots: 0, last: null, cron_hint: CRON_HINT };
  if (typeof owner !== 'string' || !ACCOUNT_ID.test(owner)) return empty;
  const pattern = new RegExp(`^praxis-user-${owner}-(\\d{8}_\\d{6})\\.db\\.gz$`);
  let names = [];
  try {
    names = fs.readdirSync(path.join(backupDir, 'users'), { withFileTypes: true })
      .filter((item) => item.isFile() && pattern.test(item.name)).map((item) => item.name);
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (names.length === 0) return empty;
  const newest = names.sort().at(-1);
  const stat = fs.statSync(path.join(backupDir, 'users', newest));
  const at = stat.mtime.toISOString();
  return {
    ok: true,
    daily_snapshots: names.length,
    last: { at, daily: newest, bytes: stat.size, verified: true, last_success_at: at, stale: now - stat.mtimeMs > STALE_MS },
    cron_hint: CRON_HINT,
  };
}

export function readBackupMeta(backupDir, { owner, now = Date.now() } = {}) {
  if (owner !== LEGACY_OWNER) return readAccountBackupMeta(backupDir, owner, now);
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
    last.stale = now - Date.parse(ultimaCopia) > STALE_MS;
    if (last.verified !== false) {
      if (!arquivos.includes(last.daily)) {
        last.verified = false;
        last.reason = 'O arquivo registrado não foi encontrado.';
      } else if (Number.isFinite(last.bytes) && fs.statSync(path.join(dailyDir, last.daily)).size !== last.bytes) {
        last.verified = false;
        last.reason = 'O tamanho do arquivo mudou desde o backup.';
      }
    }
  }
  return { ok: true, backup_dir: backupDir, daily_snapshots: arquivos.length, last, cron_hint: CRON_HINT };
}

/**
 * planSummary(req): resumo do plano da própria conta para a exportação (FROZEN LF2/3 2.2), sem ids do Asaas.
 * Sem a função, a exportação fica como antes.
 * aiUsage(req): linhas do medidor da PraxIA da própria conta (Fase 5); sem a função, nada muda.
 */
export function registerOpsRoutes(app, { apiDir, storage, firebaseMode = 'off', planSummary = null, aiUsage = null, rankingRow = null, supportRequests = null }) {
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
    let plan;
    if (typeof planSummary === 'function') {
      try { plan = planSummary(req) ?? null; } catch { plan = null; }
    }
    let ai_usage;
    if (typeof aiUsage === 'function') {
      try { ai_usage = aiUsage(req) ?? []; } catch { ai_usage = []; }
    }
    let ranking;
    if (typeof rankingRow === 'function') {
      try { ranking = rankingRow(req) ?? null; } catch { ranking = null; }
    }
    let support_requests;
    if (typeof supportRequests === 'function') {
      try { support_requests = (await supportRequests(req)) ?? []; } catch { support_requests = []; }
    }
    res.json({ format_version: 1, exported_at, owner: req.praxisOwner, ...(plan !== undefined && { plan }), ...(ai_usage !== undefined && { ai_usage }), ...(ranking !== undefined && { ranking }), ...(support_requests !== undefined && { support_requests }), tables });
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
