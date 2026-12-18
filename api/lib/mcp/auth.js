/**
 * Portão Bearer e limite de taxa do servidor MCP (FROZEN §3, §5, §7).
 * Nunca grava token em log nem trata chamada MCP como sessão.
 */
import { ownerKeyOf, TERMS_REQUIRED } from '../../praxisAuth.js';
import { termsStatus } from '../legal.js';
import { mcpResource, publicOrigin } from '../oauth/config.js';
import { verifyAccessToken } from '../oauth/tokens.js';
import { createPlanGate, PLAN_CHECK_UNAVAILABLE } from '../planGate.js';

export const MCP_WRITE_TOOLS = Object.freeze(new Set([
  'praxis.tasks.create',
  'praxis.tasks.update',
  'praxis.tasks.set_status',
  'praxis.tasks.archive',
  'praxis.habits.create',
  'praxis.habits.log',
  'praxis.focus.log',
  'praxis.goals.create',
  'praxis.goals.update',
  'praxis.ideas.add',
  'praxis.captures.add_text',
  'praxis.purchases.add',
  'praxis.purchases.mark_bought',
  'praxis.finance.transactions.create',
  'praxis.content.create',
  'praxis.content.move',
  'praxis.business.events.create',
]));

export const DEFAULT_MCP_READ_LIMIT = 120;
export const DEFAULT_MCP_WRITE_LIMIT = 30;
export const DEFAULT_MCP_WINDOW_MS = 60_000;
export const DEFAULT_MCP_MAX_TRACKED_KEYS = 5000;
export const DEFAULT_MCP_MAX_TRACKED_KEYS_PER_ACCOUNT = 500;
// I-3 (reteste 2): vaga mínima por conta no limitador.
export const DEFAULT_MCP_RESERVED_KEYS_PER_ACCOUNT = 2;
// Cota por conta (Argos F5-9): somando todos os clientes da conta na mesma janela.
export const DEFAULT_MCP_ACCOUNT_READ_LIMIT = 240;
export const DEFAULT_MCP_ACCOUNT_WRITE_LIMIT = 60;
// A5-1(a) do Argos: teto diário de escritas por conta, contado no banco (sobrevive a reinício).
export const DEFAULT_MCP_DAILY_WRITE_LIMIT = 500;
const MCP_DAY_MS = 24 * 60 * 60 * 1000;
const MCP_DAY_OFFSET_MS = -3 * 60 * 60 * 1000; // America/Fortaleza (UTC-3, sem horário de verão)
const MCP_DAILY_RETENTION_DAYS = 90;
const MCP_DAILY_PRUNE_INTERVAL_MS = 60 * 60 * 1000;

export function mcpDailyWriteLimit(env = process.env) {
  const raw = env?.PRAXIS_MCP_DAILY_WRITES;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return DEFAULT_MCP_DAILY_WRITE_LIMIT;
  }
  const parsed = Number(String(raw).trim());
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : DEFAULT_MCP_DAILY_WRITE_LIMIT;
}

export function mcpDailyWriteDay(nowMs) {
  const dayIndex = Math.floor((nowMs + MCP_DAY_OFFSET_MS) / MCP_DAY_MS);
  return new Date(dayIndex * MCP_DAY_MS).toISOString().slice(0, 10);
}

export function mcpDailyWriteResetsAt(nowMs) {
  const dayIndex = Math.floor((nowMs + MCP_DAY_OFFSET_MS) / MCP_DAY_MS);
  return new Date((dayIndex + 1) * MCP_DAY_MS - MCP_DAY_OFFSET_MS).toISOString();
}

function formatFortalezaDayBr(isoDay) {
  const [y, m, d] = String(isoDay || '').split('-');
  return y && m && d ? `${d}/${m}/${y}` : isoDay;
}

export function formatDailyWriteLimitMessage({ limit, nextDay }) {
  const dateBr = formatFortalezaDayBr(nextDay);
  if (limit <= 0) {
    return `As alterações pela IA conectada estão bloqueadas hoje. O limite volta à meia-noite (00:00 de ${dateBr}, horário de Fortaleza).`;
  }
  return `Você atingiu o limite diário de ${limit} escritas por conta pela IA conectada. O limite volta à meia-noite (00:00 de ${dateBr}, horário de Fortaleza).`;
}

export function resourceMetadataUrl() {
  return `${publicOrigin()}/.well-known/oauth-protected-resource/api/mcp`;
}

export function buildUnauthorizedHeader({ hasToken = false } = {}) {
  const base = `Bearer resource_metadata="${resourceMetadataUrl()}"`;
  return hasToken ? `${base}, error="invalid_token"` : base;
}

export function buildInsufficientScopeHeader(scope) {
  const safeScope = String(scope ?? '').replace(/["\\\r\n]/g, '').trim();
  return `Bearer error="insufficient_scope", scope="${safeScope}"`;
}

export function extractBearerToken(req) {
  const raw = req.headers?.authorization;
  const header = Array.isArray(raw) ? raw[0] : raw;
  if (typeof header !== 'string') return { present: false, token: null };
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return { present: false, token: null };
  const token = match[1].trim();
  if (!token) return { present: false, token: null };
  return { present: true, token };
}

export function createMcpBearerAuth({ controlDb, now = () => Date.now(), accountActivity = null, planGate = null } = {}) {
  // Portão de plano (FROZEN LF2/3 12.1). Sem PRAXIS_PLAN_ENFORCEMENT=1 não consulta nada.
  const gate = planGate ?? (controlDb ? createPlanGate({ controlDb, now }) : null);
  return (req, res, next) => {
    const { present, token } = extractBearerToken(req);
    if (!present || !token) {
      res.locals.authFailure = 'sem_token';
      res.set('Cache-Control', 'no-store');
      res.set('WWW-Authenticate', buildUnauthorizedHeader({ hasToken: false }));
      return res.status(401).json({ error: 'unauthorized', message: 'Token Bearer obrigatório.' });
    }

    const verified = controlDb
      ? verifyAccessToken(controlDb, token, { resource: mcpResource(), now })
      : null;

    if (!verified) {
      res.locals.authFailure = 'token_invalido';
      res.set('Cache-Control', 'no-store');
      res.set('WWW-Authenticate', buildUnauthorizedHeader({ hasToken: true }));
      return res.status(401).json({ error: 'invalid_token', message: 'Token inválido, expirado ou revogado.' });
    }

    const ownerKey = ownerKeyOf(verified.user);
    if (!ownerKey) {
      res.locals.authFailure = 'conta_invalida';
      res.set('Cache-Control', 'no-store');
      res.set('WWW-Authenticate', buildUnauthorizedHeader({ hasToken: true }));
      return res.status(401).json({ error: 'invalid_token', message: 'Conta inválida para acesso MCP.' });
    }

    // Conta sendo apagada (12.4): recusa o pedido novo; os aceitos contam como em voo até a resposta.
    if (accountActivity?.isDeleting(verified.user.id)) {
      res.locals.authFailure = 'conta_apagando';
      res.set('Cache-Control', 'no-store');
      res.set('WWW-Authenticate', buildUnauthorizedHeader({ hasToken: true }));
      return res.status(401).json({ error: 'invalid_token', message: 'Token inválido, expirado ou revogado.' });
    }
    if (accountActivity && !verified.user.legacy_owner) accountActivity.track(verified.user.id, res);

    // Termos no servidor também no MCP (FROZEN 12.10): 403, não 401, para a IA não pedir login de novo.
    if (termsStatus(verified.user).needs_acceptance) {
      res.locals.authFailure = 'termos_pendentes';
      res.set('Cache-Control', 'no-store');
      return res.status(403).json(TERMS_REQUIRED);
    }

    // Plano (12.1): a cada chamada, logo depois do token, para a conta dona do token (vale para token emitido
    // antes de a conta perder o plano). Exige `mcp` e o direito do domínio de cada ferramenta. Titular passa.
    const denied = gate?.mcpDenial(verified.user, req.body) ?? null;
    if (denied) {
      const unavailable = denied.code === PLAN_CHECK_UNAVAILABLE.code;
      res.locals.authFailure = unavailable ? 'plano_indisponivel' : 'plano_sem_direito';
      res.set('Cache-Control', 'no-store');
      return res.status(unavailable ? 503 : 402).json(denied);
    }

    req.praxisAuth = {
      type: 'mcp',
      user: verified.user,
      client_id: verified.clientId,
    };
    req.praxisOwner = ownerKey;
    req.mcpAuth = verified;
    return next();
  };
}

export function classifyMcpCallCounts(body, writeTools = MCP_WRITE_TOOLS) {
  const messages = Array.isArray(body) ? body : (body && typeof body === 'object' ? [body] : []);
  let reads = 0;
  let writes = 0;

  for (const msg of messages) {
    if (msg && typeof msg === 'object' && msg.method === 'tools/call') {
      const toolName = msg.params?.name;
      if (typeof toolName === 'string' && writeTools.has(toolName)) {
        writes += 1;
      } else {
        reads += 1;
      }
    } else {
      reads += 1;
    }
  }

  if (reads === 0 && writes === 0) reads = 1;
  return { reads, writes };
}

function pruneWindow(timestamps, cutoff) {
  let i = 0;
  while (i < timestamps.length && timestamps[i] <= cutoff) i += 1;
  if (i > 0) timestamps.splice(0, i);
}

export function countAllowedMcpAccounts(controlDb, env = process.env) {
  const raw = String(env?.PRAXIS_MCP_ACCOUNTS ?? '').trim();
  const mode = raw || 'owner';
  const normalized = mode.toLowerCase();
  if (normalized === 'owner') return 1;
  if (normalized === 'all') {
    if (!controlDb || typeof controlDb.prepare !== 'function') return 1;
    try {
      const count = Number(
        controlDb.prepare('SELECT COUNT(*) FROM praxis_users WHERE is_demo = 0').pluck().get() ?? 1,
      );
      return Number.isFinite(count) && count >= 1 ? count : 1;
    } catch {
      return 1;
    }
  }
  const ids = mode.split(',').map((item) => item.trim()).filter(Boolean);
  return Math.max(1, new Set(ids).size);
}

export function createMcpRateLimiter({
  windowMs = DEFAULT_MCP_WINDOW_MS,
  maxReads = DEFAULT_MCP_READ_LIMIT,
  maxWrites = DEFAULT_MCP_WRITE_LIMIT,
  maxTrackedKeys = DEFAULT_MCP_MAX_TRACKED_KEYS,
  maxTrackedKeysPerAccount = DEFAULT_MCP_MAX_TRACKED_KEYS_PER_ACCOUNT,
  reservedPerAccount = DEFAULT_MCP_RESERVED_KEYS_PER_ACCOUNT,
  accountCount = null,
  maxAccountReads = DEFAULT_MCP_ACCOUNT_READ_LIMIT,
  maxAccountWrites = DEFAULT_MCP_ACCOUNT_WRITE_LIMIT,
  now = () => Date.now(),
  writeTools = MCP_WRITE_TOOLS,
} = {}) {
  const accounts = new Map();
  // Cota por conta: janelas da conta inteira, fora dos baldes por cliente (trocar de cliente não zera a conta).
  const accountWindows = new Map();
  const reserved = Math.max(0, Math.min(Number(reservedPerAccount) || 0, maxTrackedKeysPerAccount));
  let totalEntries = 0;

  // I-3 (reteste 2): além da vaga mínima por conta, limita cada conta a <= total/(contas+1)
  // quando o número de contas liberadas é conhecido.
  function effectivePerAccountLimit() {
    if (accountCount === null || accountCount === undefined) return maxTrackedKeysPerAccount;
    const raw = typeof accountCount === 'function' ? accountCount() : accountCount;
    const count = Number.isFinite(Number(raw)) && Number(raw) >= 0 ? Math.floor(Number(raw)) : 0;
    const fairCap = Math.floor(maxTrackedKeys / (count + 1));
    const floor = reserved > 0 ? Math.min(reserved, maxTrackedKeysPerAccount) : 0;
    if (fairCap >= floor) return Math.min(maxTrackedKeysPerAccount, fairCap);
    return floor;
  }

  function accountKeyOf(userId) {
    return String(userId ?? '');
  }

  function clientKeyOf(clientId) {
    return String(clientId ?? '');
  }

  function deleteBucket(acctKey, acctMap, cliKey) {
    if (!acctMap || !acctMap.delete(cliKey)) return false;
    totalEntries -= 1;
    if (acctMap.size === 0) accounts.delete(acctKey);
    return true;
  }

  function sweepAccountExpired(acctKey, cutoff) {
    const acctMap = accounts.get(acctKey);
    if (!acctMap) return;
    for (const [cliKey, entry] of acctMap) {
      pruneWindow(entry.reads, cutoff);
      pruneWindow(entry.writes, cutoff);
      if (entry.reads.length === 0 && entry.writes.length === 0) {
        acctMap.delete(cliKey);
        totalEntries -= 1;
      }
    }
    if (acctMap.size === 0) accounts.delete(acctKey);
  }

  function sweepAllExpired(cutoff) {
    for (const acctKey of [...accounts.keys()]) {
      sweepAccountExpired(acctKey, cutoff);
    }
  }

  function evictOldestFromAccount(acctKey) {
    const acctMap = accounts.get(acctKey);
    if (!acctMap || acctMap.size === 0) return false;
    const oldestKey = acctMap.keys().next().value;
    if (oldestKey === undefined) return false;
    return deleteBucket(acctKey, acctMap, oldestKey);
  }

  function ensureCapacityFor(acctKey, cutoff) {
    const perAccountCap = effectivePerAccountLimit();
    if (maxTrackedKeys <= 0 || perAccountCap <= 0) return false;

    const acctMap = accounts.get(acctKey);
    if (acctMap && acctMap.size >= perAccountCap) {
      sweepAccountExpired(acctKey, cutoff);
      while ((accounts.get(acctKey)?.size ?? 0) >= perAccountCap) {
        if (!evictOldestFromAccount(acctKey)) break;
      }
    }

    if (totalEntries >= maxTrackedKeys) {
      sweepAllExpired(cutoff);
    }

    // Se ainda atingir o teto global, expulsa primeiro da própria conta (nunca da vizinha), só acima da vaga mínima.
    while (totalEntries >= maxTrackedKeys && (accounts.get(acctKey)?.size ?? 0) >= Math.max(1, reserved)) {
      if (!evictOldestFromAccount(acctKey)) break;
    }

    // I-3: dentro da vaga mínima a conta entra mesmo com o total cheio (o total passa por vaga × contas liberadas).
    return totalEntries < maxTrackedKeys || (accounts.get(acctKey)?.size ?? 0) < reserved;
  }

  function retryAfterCapacity(current) {
    let earliestFreeMs = Infinity;
    for (const acctMap of accounts.values()) {
      for (const entry of acctMap.values()) {
        const lastRead = entry.reads.length > 0 ? entry.reads[entry.reads.length - 1] : -Infinity;
        const lastWrite = entry.writes.length > 0 ? entry.writes[entry.writes.length - 1] : -Infinity;
        const lastTs = Math.max(lastRead, lastWrite);
        if (Number.isFinite(lastTs)) {
          const freeAt = lastTs + windowMs;
          if (freeAt < earliestFreeMs) earliestFreeMs = freeAt;
        }
      }
    }
    if (!Number.isFinite(earliestFreeMs)) {
      return Math.max(1, Math.ceil(windowMs / 1000));
    }
    return Math.max(1, Math.ceil((earliestFreeMs - current) / 1000));
  }

  function getBucket(acctKey, cliKey, cutoff) {
    const acctMap = accounts.get(acctKey);
    const entry = acctMap?.get(cliKey);
    if (!entry) return null;
    pruneWindow(entry.reads, cutoff);
    pruneWindow(entry.writes, cutoff);
    if (entry.reads.length === 0 && entry.writes.length === 0) {
      deleteBucket(acctKey, acctMap, cliKey);
      return null;
    }
    return entry;
  }

  function retryAfter(list, current) {
    const oldest = list && list.length > 0 ? list[0] : current;
    return Math.max(1, Math.ceil((oldest + windowMs - current) / 1000));
  }

  function consume({ userId, clientId, body }) {
    const current = now();
    const cutoff = current - windowMs;
    const acctKey = accountKeyOf(userId);
    const cliKey = clientKeyOf(clientId);
    const { reads, writes } = classifyMcpCallCounts(body, writeTools);

    let entry = getBucket(acctKey, cliKey, cutoff);

    let accountWindow = accountWindows.get(acctKey);
    if (accountWindow) {
      pruneWindow(accountWindow.reads, cutoff);
      pruneWindow(accountWindow.writes, cutoff);
      if (!accountWindow.reads.length && !accountWindow.writes.length) {
        accountWindows.delete(acctKey);
        accountWindow = null;
      }
    }
    if (writes > 0 && (accountWindow ? accountWindow.writes.length : 0) + writes > maxAccountWrites) {
      return {
        allowed: false,
        status: 429,
        code: 'rate_limited',
        retryable: true,
        bucket: 'account_write',
        retryAfterSeconds: retryAfter(accountWindow?.writes, current),
      };
    }
    if (reads > 0 && (accountWindow ? accountWindow.reads.length : 0) + reads > maxAccountReads) {
      return {
        allowed: false,
        status: 429,
        code: 'rate_limited',
        retryable: true,
        bucket: 'account_read',
        retryAfterSeconds: retryAfter(accountWindow?.reads, current),
      };
    }

    if (writes > 0 && (entry ? entry.writes.length : 0) + writes > maxWrites) {
      return {
        allowed: false,
        status: 429,
        code: 'rate_limited',
        retryable: true,
        bucket: 'write',
        retryAfterSeconds: retryAfter(entry?.writes, current),
      };
    }
    if (reads > 0 && (entry ? entry.reads.length : 0) + reads > maxReads) {
      return {
        allowed: false,
        status: 429,
        code: 'rate_limited',
        retryable: true,
        bucket: 'read',
        retryAfterSeconds: retryAfter(entry?.reads, current),
      };
    }

    if (!entry) {
      // FROZEN 12.9 (N9): com memória cheia e conta sem entrada, falha fechada (429 rate_limited retryable)
      // em vez de deixar passar sem contar.
      if (!ensureCapacityFor(acctKey, cutoff)) {
        return {
          allowed: false,
          status: 429,
          code: 'rate_limited',
          retryable: true,
          bucket: 'capacity',
          retryAfterSeconds: retryAfterCapacity(current),
        };
      }
      let acctMap = accounts.get(acctKey);
      if (!acctMap) {
        acctMap = new Map();
        accounts.set(acctKey, acctMap);
      }
      entry = { reads: [], writes: [] };
      acctMap.set(cliKey, entry);
      totalEntries += 1;
    }

    for (let i = 0; i < reads; i += 1) entry.reads.push(current);
    for (let i = 0; i < writes; i += 1) entry.writes.push(current);
    if (!accountWindow) {
      accountWindow = { reads: [], writes: [] };
      accountWindows.set(acctKey, accountWindow);
    }
    for (let i = 0; i < reads; i += 1) accountWindow.reads.push(current);
    for (let i = 0; i < writes; i += 1) accountWindow.writes.push(current);

    return { allowed: true };
  }

  function sizeForAccount(userId) {
    return accounts.get(accountKeyOf(userId))?.size ?? 0;
  }

  function size() {
    return totalEntries;
  }

  function reset() {
    accounts.clear();
    accountWindows.clear();
    totalEntries = 0;
  }

  return { consume, reset, sizeForAccount, size, effectivePerAccountLimit };
}

/**
 * Teto diário de escritas por conta no MCP (Argos A5-1a), persistido em praxis_mcp_daily_writes.
 * Sobrevive a reinício do processo e soma todos os clientes da mesma conta no dia (America/Fortaleza).
 */
export function createMcpDailyWriteLimiter({
  controlDb,
  now = () => Date.now(),
  limit = null,
  writeTools = MCP_WRITE_TOOLS,
  env = process.env,
} = {}) {
  let prepared = null;
  let lastPruneAt = null;

  function ensureStatements() {
    if (!controlDb || typeof controlDb.prepare !== 'function') return null;
    if (prepared) return prepared;
    controlDb.exec(`
      CREATE TABLE IF NOT EXISTS praxis_mcp_daily_writes (
        user_id TEXT NOT NULL,
        day TEXT NOT NULL,
        writes INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, day)
      );
      CREATE INDEX IF NOT EXISTS idx_praxis_mcp_daily_writes_day ON praxis_mcp_daily_writes(day);
    `);
    const readRow = controlDb.prepare('SELECT writes FROM praxis_mcp_daily_writes WHERE user_id = ? AND day = ?').pluck();
    const upsert = controlDb.prepare(`
      INSERT INTO praxis_mcp_daily_writes (user_id, day, writes, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id, day) DO UPDATE SET
        writes = writes + excluded.writes,
        updated_at = excluded.updated_at
    `);
    const pruneOld = controlDb.prepare('DELETE FROM praxis_mcp_daily_writes WHERE day < ?');
    const reserveTx = controlDb.transaction((userId, day, delta, ceiling, nowIso) => {
      const currentUsed = Number(readRow.get(userId, day) ?? 0);
      if (currentUsed + delta > ceiling) {
        return { allowed: false, used: currentUsed };
      }
      upsert.run(userId, day, delta, nowIso);
      return { allowed: true, used: currentUsed + delta };
    });
    prepared = { readRow, reserveTx, pruneOld };
    return prepared;
  }

  function resolveCeiling() {
    if (typeof limit === 'function') {
      const val = Number(limit());
      return Number.isInteger(val) && val >= 0 ? val : mcpDailyWriteLimit(env);
    }
    if (limit !== null && limit !== undefined) {
      const val = Number(limit);
      return Number.isInteger(val) && val >= 0 ? val : mcpDailyWriteLimit(env);
    }
    return mcpDailyWriteLimit(env);
  }

  function consume({ userId, body }) {
    const { writes } = classifyMcpCallCounts(body, writeTools);
    if (writes <= 0) return { allowed: true, writes: 0 };

    const stmts = ensureStatements();
    if (!stmts) return { allowed: true, writes };

    const currentMs = now();
    const day = mcpDailyWriteDay(currentMs);
    const nextDay = mcpDailyWriteDay(currentMs + MCP_DAY_MS);
    const resetsAt = mcpDailyWriteResetsAt(currentMs);
    const ceiling = resolveCeiling();
    const nowIso = new Date(currentMs).toISOString();

    const result = stmts.reserveTx.immediate(String(userId ?? ''), day, writes, ceiling, nowIso);

    if (lastPruneAt === null || currentMs - lastPruneAt >= MCP_DAILY_PRUNE_INTERVAL_MS) {
      const cutoffDay = mcpDailyWriteDay(currentMs - MCP_DAILY_RETENTION_DAYS * MCP_DAY_MS);
      stmts.pruneOld.run(cutoffDay);
      lastPruneAt = currentMs;
    }

    if (!result.allowed) {
      const retryAfterSeconds = Math.max(1, Math.ceil((Date.parse(resetsAt) - currentMs) / 1000));
      return {
        allowed: false,
        status: 429,
        code: 'daily_write_limit_exceeded',
        retryable: true,
        bucket: 'daily_write',
        limit: ceiling,
        used: result.used,
        resetsAt,
        retryAfterSeconds,
        message: formatDailyWriteLimitMessage({ limit: ceiling, nextDay }),
      };
    }

    return {
      allowed: true,
      limit: ceiling,
      used: result.used,
      resetsAt,
    };
  }

  function usedToday(userId) {
    const stmts = ensureStatements();
    if (!stmts) return 0;
    return Number(stmts.readRow.get(String(userId ?? ''), mcpDailyWriteDay(now())) ?? 0);
  }

  return { consume, usedToday };
}
