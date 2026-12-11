/**
 * Limitadores em memória do fluxo OAuth 2.1 (FROZEN seção 7).
 * - register: 10/hora por visitante e 200/dia global
 * - authorize: 30/10 min por visitante
 * - token: 60/min por cliente
 */
import { clientKeyFromRequest } from '../portaLimits.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const TEN_MINUTES_MS = 10 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

function pruneWindow(timestamps, cutoff) {
  let i = 0;
  while (i < timestamps.length && timestamps[i] <= cutoff) i += 1;
  if (i > 0) timestamps.splice(0, i);
}

function sweepBuckets(buckets, cutoff, maxTrackedKeys) {
  for (const [key, list] of buckets) {
    pruneWindow(list, cutoff);
    if (list.length === 0) buckets.delete(key);
  }
  while (buckets.size >= maxTrackedKeys) {
    const oldestKey = buckets.keys().next().value;
    if (oldestKey === undefined) break;
    buckets.delete(oldestKey);
  }
}

export function createKeyedLimiter({
  windowMs,
  max,
  maxTrackedKeys = 5000,
  now = () => Date.now(),
}) {
  const buckets = new Map();

  function check(rawKey) {
    const current = now();
    const cutoff = current - windowMs;
    const key = String(rawKey || 'unknown').slice(0, 256);
    let bucket = buckets.get(key);
    if (bucket) {
      pruneWindow(bucket, cutoff);
      if (bucket.length === 0) {
        buckets.delete(key);
        bucket = undefined;
      }
    }
    if (bucket && bucket.length >= max) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket[0] + windowMs - current) / 1000));
      return { allowed: false, retryAfterSeconds, current, cutoff, key };
    }
    return { allowed: true, current, cutoff, key, bucket };
  }

  function record(state) {
    let bucket = state.bucket;
    if (!bucket) {
      if (buckets.size >= maxTrackedKeys) sweepBuckets(buckets, state.cutoff, maxTrackedKeys);
      bucket = [];
      buckets.set(state.key, bucket);
    }
    bucket.push(state.current);
  }

  function consume(rawKey) {
    const state = check(rawKey);
    if (!state.allowed) {
      return { allowed: false, retryAfterSeconds: state.retryAfterSeconds };
    }
    record(state);
    return { allowed: true };
  }

  function reset() {
    buckets.clear();
  }

  return { check, record, consume, reset };
}

export function createOAuthLimiters({ now = () => Date.now() } = {}) {
  const registerPerVisitor = createKeyedLimiter({
    windowMs: HOUR_MS,
    max: 10,
    now,
  });
  const registerGlobal = createKeyedLimiter({
    windowMs: DAY_MS,
    max: 200,
    maxTrackedKeys: 1,
    now,
  });
  const authorizePerVisitor = createKeyedLimiter({
    windowMs: TEN_MINUTES_MS,
    max: 30,
    now,
  });
  const tokenPerClient = createKeyedLimiter({
    windowMs: MINUTE_MS,
    max: 60,
    now,
  });
  const revokePerClient = createKeyedLimiter({
    windowMs: MINUTE_MS,
    max: 60,
    now,
  });

  function consumeRegister(req) {
    const visitorKey = clientKeyFromRequest(req);
    const visitorCheck = registerPerVisitor.check(visitorKey);
    if (!visitorCheck.allowed) {
      return { allowed: false, scope: 'client', retryAfterSeconds: visitorCheck.retryAfterSeconds };
    }
    const globalCheck = registerGlobal.check('global');
    if (!globalCheck.allowed) {
      return { allowed: false, scope: 'global', retryAfterSeconds: globalCheck.retryAfterSeconds };
    }
    registerPerVisitor.record(visitorCheck);
    registerGlobal.record(globalCheck);
    return { allowed: true };
  }

  function consumeAuthorize(req) {
    const res = authorizePerVisitor.consume(clientKeyFromRequest(req));
    return res.allowed ? { allowed: true } : { allowed: false, scope: 'client', retryAfterSeconds: res.retryAfterSeconds };
  }

  function consumeToken(clientKeyOrReq, maybeClientId) {
    const key = typeof maybeClientId === 'string' && maybeClientId.trim()
      ? `client:${maybeClientId.trim()}`
      : (typeof clientKeyOrReq === 'string' && clientKeyOrReq.trim()
        ? `client:${clientKeyOrReq.trim()}`
        : `visitor:${clientKeyFromRequest(clientKeyOrReq || {})}`);
    const res = tokenPerClient.consume(key);
    return res.allowed ? { allowed: true } : { allowed: false, scope: 'client', retryAfterSeconds: res.retryAfterSeconds };
  }

  function consumeRevoke(req, maybeClientId) {
    const key = typeof maybeClientId === 'string' && maybeClientId.trim()
      ? `client:${maybeClientId.trim()}`
      : `visitor:${clientKeyFromRequest(req || {})}`;
    const res = revokePerClient.consume(key);
    return res.allowed ? { allowed: true } : { allowed: false, scope: 'client', retryAfterSeconds: res.retryAfterSeconds };
  }

  function reset() {
    registerPerVisitor.reset();
    registerGlobal.reset();
    authorizePerVisitor.reset();
    tokenPerClient.reset();
    revokePerClient.reset();
  }

  return {
    consumeRegister,
    consumeAuthorize,
    consumeToken,
    consumeRevoke,
    reset,
  };
}
