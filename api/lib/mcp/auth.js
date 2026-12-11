/**
 * Portão Bearer e limite de taxa do servidor MCP (FROZEN §3, §5, §7).
 * Nunca grava token em log nem trata chamada MCP como sessão.
 */
import { ownerKeyOf } from '../../praxisAuth.js';
import { mcpResource, publicOrigin } from '../oauth/config.js';
import { verifyAccessToken } from '../oauth/tokens.js';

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

export function createMcpBearerAuth({ controlDb, now = () => Date.now() } = {}) {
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
  maxTrackedKeys = 5000,
  now = () => Date.now(),
  writeTools = MCP_WRITE_TOOLS,
} = {}) {
  const readBuckets = new Map();
  const writeBuckets = new Map();

  function sweep(map, cutoff) {
    for (const [key, list] of map) {
      pruneWindow(list, cutoff);
      if (list.length === 0) map.delete(key);
    }
    while (map.size >= maxTrackedKeys) {
      const oldestKey = map.keys().next().value;
      if (oldestKey === undefined) break;
      map.delete(oldestKey);
    }
  }

  function getBucket(map, key, cutoff) {
    const list = map.get(key);
    if (!list) return null;
    pruneWindow(list, cutoff);
    if (list.length === 0) {
      map.delete(key);
      return null;
    }
    return list;
  }

  function retryAfter(list, current) {
    const oldest = list && list.length > 0 ? list[0] : current;
    return Math.max(1, Math.ceil((oldest + windowMs - current) / 1000));
  }

  function consume({ userId, clientId, body }) {
    const current = now();
    const cutoff = current - windowMs;
    const key = `${userId}::${clientId}`;
    const { reads, writes } = classifyMcpCallCounts(body, writeTools);

    const readList = getBucket(readBuckets, key, cutoff);
    const writeList = getBucket(writeBuckets, key, cutoff);

    if (writes > 0 && (writeList ? writeList.length : 0) + writes > maxWrites) {
      return { allowed: false, bucket: 'write', retryAfterSeconds: retryAfter(writeList, current) };
    }
    if (reads > 0 && (readList ? readList.length : 0) + reads > maxReads) {
      return { allowed: false, bucket: 'read', retryAfterSeconds: retryAfter(readList, current) };
    }

    if (reads > 0) {
      let target = readList;
      if (!target) {
        if (readBuckets.size >= maxTrackedKeys) sweep(readBuckets, cutoff);
        target = [];
        readBuckets.set(key, target);
      }
      for (let i = 0; i < reads; i += 1) target.push(current);
    }

    if (writes > 0) {
      let target = writeList;
      if (!target) {
        if (writeBuckets.size >= maxTrackedKeys) sweep(writeBuckets, cutoff);
        target = [];
        writeBuckets.set(key, target);
      }
      for (let i = 0; i < writes; i += 1) target.push(current);
    }

    return { allowed: true };
  }

  function reset() {
    readBuckets.clear();
    writeBuckets.clear();
  }

  return { consume, reset };
}
