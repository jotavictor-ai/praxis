/**
 * Ciclo de vida da demonstração pública por visitante (descartável).
 *
 * Invariante de segurança: NUNCA apaga o titular legado (legacy_owner = 1), nenhuma conta real
 * (is_demo = 0) nem a conta demo fixa (demo_expires_at IS NULL). Só contas criadas com
 * is_demo = 1, legacy_owner = 0 e demo_expires_at preenchido podem ser removidas.
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import Database from 'better-sqlite3';
import { isWebAuthEnabled, LEGACY_OWNER } from '../praxisAuth.js';
import { assertUserId } from './tenantDb.js';
import {
  localToday,
  populateDemoDatabase,
  prepareDemoSchema,
  VISITOR_DEMO_DISPLAY_NAME,
} from './demoSeed.js';

function parsePositiveInt(raw, fallback) {
  const n = Number.parseInt(String(raw ?? ''), 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function isPublicDemoEnabled(env = process.env) {
  return isWebAuthEnabled() && String(env.PRAXIS_PUBLIC_DEMO ?? '1').trim() !== '0';
}

export function isAccessRequestsEnabled(env = process.env) {
  return String(env.PRAXIS_ACCESS_REQUESTS ?? '1').trim() !== '0';
}

export function demoTtlMinutes(env = process.env) {
  return parsePositiveInt(env.PRAXIS_DEMO_TTL_MINUTES, 180);
}

export function demoMaxActive(env = process.env) {
  return parsePositiveInt(env.PRAXIS_DEMO_MAX_ACTIVE, 40);
}

export function removeUserDbFiles(dataDir, userId) {
  if (!dataDir || !userId || userId === LEGACY_OWNER) return;
  const safeId = assertUserId(userId);
  const basePath = path.join(dataDir, 'users', `${safeId}.db`);
  for (const suffix of ['', '-wal', '-shm']) {
    fs.rmSync(basePath + suffix, { force: true });
  }
}

export function deleteVisitorDemoAccount(controlDb, userId, { dataDir, closeConnections } = {}) {
  if (!userId || userId === LEGACY_OWNER) return false;
  const safeId = assertUserId(userId);
  const row = controlDb.prepare(`
    SELECT id, legacy_owner, is_demo, demo_expires_at
    FROM praxis_users
    WHERE id = ?
  `).get(safeId);
  if (!row || row.legacy_owner || Number(row.is_demo) !== 1 || !row.demo_expires_at) {
    return false;
  }

  let deleted = false;
  controlDb.transaction(() => {
    controlDb.prepare('DELETE FROM praxis_sessions WHERE user_id = ?').run(safeId);
    // Fase 5: o medidor da PraxIA da visita sai com ela.
    if (controlDb.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'praxis_ai_usage'").get()) {
      controlDb.prepare('DELETE FROM praxis_ai_usage WHERE owner_ref = ?').run(safeId);
    }
    // Fase E: participação da visita no ranking sai com ela.
    if (controlDb.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'praxis_ranking_entries'").get()) {
      controlDb.prepare('DELETE FROM praxis_ranking_entries WHERE owner_ref = ?').run(safeId);
    }
    const info = controlDb.prepare(`
      DELETE FROM praxis_users
      WHERE id = ? AND is_demo = 1 AND legacy_owner = 0 AND demo_expires_at IS NOT NULL
    `).run(safeId);
    deleted = info.changes > 0;
  })();

  if (!deleted) return false;
  try {
    closeConnections?.(safeId);
  } catch (error) {
    console.error('[demo] erro ao fechar conexões:', safeId.slice(0, 8), error?.code || error?.name || 'Error');
  }
  removeUserDbFiles(dataDir, safeId);
  return true;
}

export function cleanupExpiredDemos(controlDb, { dataDir, closeConnections, now = Date.now() } = {}) {
  const nowIso = new Date(now).toISOString();
  const expired = controlDb.prepare(`
    SELECT id FROM praxis_users
    WHERE is_demo = 1
      AND legacy_owner = 0
      AND demo_expires_at IS NOT NULL
      AND datetime(demo_expires_at) <= datetime(?)
  `).pluck().all(nowIso);

  const removedIds = [];
  for (const id of expired) {
    if (deleteVisitorDemoAccount(controlDb, id, { dataDir, closeConnections })) {
      removedIds.push(id);
    }
  }
  return { removedIds, removedCount: removedIds.length };
}

export function countActiveVisitorDemos(controlDb, now = Date.now()) {
  const nowIso = new Date(now).toISOString();
  const row = controlDb.prepare(`
    SELECT COUNT(*) AS count, MIN(demo_expires_at) AS earliest_expires_at
    FROM praxis_users
    WHERE is_demo = 1
      AND legacy_owner = 0
      AND demo_expires_at IS NOT NULL
      AND datetime(demo_expires_at) > datetime(?)
  `).get(nowIso);
  return {
    count: Number(row?.count || 0),
    earliestExpiresAt: row?.earliest_expires_at || null,
  };
}

export function seedVisitorDemoDatabase({ dataDir, userId, today = localToday() }) {
  const safeId = assertUserId(userId);
  const usersDir = path.join(dataDir, 'users');
  fs.mkdirSync(usersDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(usersDir, 0o700);
  const dbPath = path.join(usersDir, `${safeId}.db`);

  const demoDb = new Database(dbPath);
  try {
    fs.chmodSync(dbPath, 0o600);
    demoDb.pragma('busy_timeout = 5000');
    demoDb.pragma('journal_mode = WAL');
    prepareDemoSchema(demoDb);
    populateDemoDatabase(demoDb, today);
  } catch (error) {
    try { demoDb.close(); } catch { /* já fechado */ }
    removeUserDbFiles(dataDir, safeId);
    throw error;
  }
  demoDb.close();
}

export function createVisitorDemo(controlDb, {
  dataDir,
  closeConnections,
  seedDemo = seedVisitorDemoDatabase,
  now = Date.now(),
  env = process.env,
  today,
} = {}) {
  cleanupExpiredDemos(controlDb, { dataDir, closeConnections, now });

  const maxActive = demoMaxActive(env);
  const active = countActiveVisitorDemos(controlDb, now);
  if (active.count >= maxActive) {
    let retryAfterSeconds = 60;
    if (active.earliestExpiresAt) {
      const diffSec = Math.ceil((Date.parse(active.earliestExpiresAt) - now) / 1000);
      if (Number.isFinite(diffSec) && diffSec > 0) {
        retryAfterSeconds = Math.min(600, Math.max(30, diffSec));
      }
    }
    return { ok: false, status: 429, code: 'demo_busy', retryAfterSeconds };
  }

  const id = randomBytes(16).toString('hex');
  const ttlMin = demoTtlMinutes(env);
  const expiresAt = new Date(now + ttlMin * 60_000).toISOString();
  const passwordHash = bcrypt.hashSync(randomBytes(32).toString('hex'), 10);

  let username = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = `visita-${randomBytes(4).toString('hex')}`;
    try {
      controlDb.prepare(`
        INSERT INTO praxis_users (
          id, username, password_hash, display_name, legacy_owner, is_demo,
          onboarding_status, demo_expires_at
        ) VALUES (?, ?, ?, ?, 0, 1, 'demo', ?)
      `).run(id, candidate, passwordHash, VISITOR_DEMO_DISPLAY_NAME, expiresAt);
      username = candidate;
      break;
    } catch (error) {
      if (error?.code !== 'SQLITE_CONSTRAINT_UNIQUE') throw error;
    }
  }
  if (!username) {
    return { ok: false, status: 503, code: 'demo_unavailable' };
  }

  try {
    seedDemo({
      dataDir,
      userId: id,
      today: today || localToday(new Date(now)),
    });
  } catch (error) {
    console.error('[demo] falha ao semear conta de demonstração:', id.slice(0, 8), error?.code || error?.name || 'Error');
    deleteVisitorDemoAccount(controlDb, id, { dataDir, closeConnections });
    return { ok: false, status: 503, code: 'demo_unavailable' };
  }

  const user = controlDb.prepare(`
    SELECT id, username, display_name, legacy_owner, is_demo,
           onboarding_status, onboarding_completed_at, first_steps_dismissed_at, demo_expires_at
    FROM praxis_users
    WHERE id = ?
  `).get(id);

  return { ok: true, user, expiresAt };
}
