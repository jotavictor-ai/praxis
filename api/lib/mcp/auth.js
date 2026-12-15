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
  'praxis.tasks.set_status',
  'praxis.habits.log',
  'praxis.captures.add_text',
  'praxis.purchases.add',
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

export function createMcpRateLimiter({
  windowMs = DEFAULT_MCP_WINDOW_MS,
  maxReads = DEFAULT_MCP_READ_LIMIT,
  maxWrites = DEFAULT_MCP_WRITE_LIMIT,
  maxTrackedKeys = DEFAULT_MCP_MAX_TRACKED_KEYS,
  maxTrackedKeysPerAccount = DEFAULT_MCP_MAX_TRACKED_KEYS_PER_ACCOUNT,
  reservedPerAccount = DEFAULT_MCP_RESERVED_KEYS_PER_ACCOUNT,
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
    if (maxTrackedKeys <= 0 || maxTrackedKeysPerAccount <= 0) return false;

    const acctMap = accounts.get(acctKey);
    if (acctMap && acctMap.size >= maxTrackedKeysPerAccount) {
      sweepAccountExpired(acctKey, cutoff);
      while ((accounts.get(acctKey)?.size ?? 0) >= maxTrackedKeysPerAccount) {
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

  return { consume, reset, sizeForAccount, size };
}
