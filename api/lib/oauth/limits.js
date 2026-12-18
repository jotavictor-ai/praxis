/**
 * Limitadores em memória do fluxo OAuth 2.1 (FROZEN seções 7, 11.3 e 12.4).
 * - register: 10/hora por visitante
 * - authorize: 30/10 min por visitante
 * - CIMD primeira busca: 5/10 min por visitante e 300/10 min global; cache negativo 5 min por client_id
 * - CIMD rebusca (client_id já em cache): fora do global, respeita 5 min por client_id
 * - token: 60 falhas/min por visitante (conferido só na falha); 30 trocas válidas/min por conta e cliente
 * - revoke: 60/min por visitante
 */
import { visitorKeyFromRequest } from '../portaLimits.js';
import {
  CIMD_FAILURE_CACHE_TTL_MS,
  CIMD_REDIRECT_MISS_COOLDOWN_MS,
} from './cimd.js';

const HOUR_MS = 60 * 60 * 1000;
const TEN_MINUTES_MS = 10 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

export const OAUTH_LIMIT_DEFAULTS = Object.freeze({
  registerPerVisitorMax: 10,
  registerPerVisitorWindowMs: HOUR_MS,
  authorizePerVisitorMax: 30,
  authorizePerVisitorWindowMs: TEN_MINUTES_MS,
  cimdFirstFetchPerVisitorMax: 5,
  cimdFirstFetchPerVisitorWindowMs: TEN_MINUTES_MS,
  cimdFetchGlobalMax: 300,
  cimdFetchGlobalWindowMs: TEN_MINUTES_MS,
  cimdMissCooldownMs: CIMD_REDIRECT_MISS_COOLDOWN_MS,
  cimdFailureCacheTtlMs: CIMD_FAILURE_CACHE_TTL_MS,
  tokenFailurePerVisitorMax: 60,
  tokenFailurePerVisitorWindowMs: MINUTE_MS,
  tokenSuccessPerAccountClientMax: 30,
  tokenSuccessPerAccountClientWindowMs: MINUTE_MS,
  revokePerVisitorMax: 60,
  revokePerVisitorWindowMs: MINUTE_MS,
});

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
  maxKeyLength = 256,
  now = () => Date.now(),
}) {
  const buckets = new Map();

  function check(rawKey) {
    const current = now();
    const cutoff = current - windowMs;
    const key = String(rawKey || 'unknown').slice(0, maxKeyLength);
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
    let bucket = buckets.get(state.key);
    if (bucket) {
      pruneWindow(bucket, state.cutoff);
      if (bucket.length === 0) {
        buckets.delete(state.key);
        bucket = undefined;
      }
    }
    if (!bucket) {
      if (buckets.size >= maxTrackedKeys) sweepBuckets(buckets, state.cutoff, maxTrackedKeys);
      bucket = [];
      buckets.set(state.key, bucket);
    }
    bucket.push(state.current);
  }

  function recordKey(rawKey) {
    const current = now();
    const cutoff = current - windowMs;
    const key = String(rawKey || 'unknown').slice(0, maxKeyLength);
    record({ current, cutoff, key });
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

  return { check, record, recordKey, consume, reset };
}

export function createOAuthLimiters({
  now = () => Date.now(),
  registerPerVisitorMax = OAUTH_LIMIT_DEFAULTS.registerPerVisitorMax,
  registerPerVisitorWindowMs = OAUTH_LIMIT_DEFAULTS.registerPerVisitorWindowMs,
  authorizePerVisitorMax = OAUTH_LIMIT_DEFAULTS.authorizePerVisitorMax,
  authorizePerVisitorWindowMs = OAUTH_LIMIT_DEFAULTS.authorizePerVisitorWindowMs,
  cimdFirstFetchPerVisitorMax = OAUTH_LIMIT_DEFAULTS.cimdFirstFetchPerVisitorMax,
  cimdFirstFetchPerVisitorWindowMs = OAUTH_LIMIT_DEFAULTS.cimdFirstFetchPerVisitorWindowMs,
  cimdFetchGlobalMax = OAUTH_LIMIT_DEFAULTS.cimdFetchGlobalMax,
  cimdFetchGlobalWindowMs = OAUTH_LIMIT_DEFAULTS.cimdFetchGlobalWindowMs,
  cimdMissCooldownMs = OAUTH_LIMIT_DEFAULTS.cimdMissCooldownMs,
  cimdFailureCacheTtlMs = OAUTH_LIMIT_DEFAULTS.cimdFailureCacheTtlMs,
  tokenFailurePerVisitorMax = OAUTH_LIMIT_DEFAULTS.tokenFailurePerVisitorMax,
  tokenFailurePerVisitorWindowMs = OAUTH_LIMIT_DEFAULTS.tokenFailurePerVisitorWindowMs,
  tokenSuccessPerAccountClientMax = OAUTH_LIMIT_DEFAULTS.tokenSuccessPerAccountClientMax,
  tokenSuccessPerAccountClientWindowMs = OAUTH_LIMIT_DEFAULTS.tokenSuccessPerAccountClientWindowMs,
  revokePerVisitorMax = OAUTH_LIMIT_DEFAULTS.revokePerVisitorMax,
  revokePerVisitorWindowMs = OAUTH_LIMIT_DEFAULTS.revokePerVisitorWindowMs,
} = {}) {
  const registerPerVisitor = createKeyedLimiter({
    windowMs: registerPerVisitorWindowMs,
    max: registerPerVisitorMax,
    now,
  });
  const authorizePerVisitor = createKeyedLimiter({
    windowMs: authorizePerVisitorWindowMs,
    max: authorizePerVisitorMax,
    now,
  });
  const cimdFirstFetchPerVisitor = createKeyedLimiter({
    windowMs: cimdFirstFetchPerVisitorWindowMs,
    max: cimdFirstFetchPerVisitorMax,
    now,
  });
  const cimdFetchGlobal = createKeyedLimiter({
    windowMs: cimdFetchGlobalWindowMs,
    max: cimdFetchGlobalMax,
    maxTrackedKeys: 1,
    now,
  });
  const cimdRefetchPerClient = createKeyedLimiter({
    windowMs: cimdMissCooldownMs,
    max: 1,
    maxKeyLength: 2048,
    now,
  });
  const cimdFailurePerClient = createKeyedLimiter({
    windowMs: cimdFailureCacheTtlMs,
    max: 1,
    maxKeyLength: 2048,
    now,
  });
  const tokenFailuresPerVisitor = createKeyedLimiter({
    windowMs: tokenFailurePerVisitorWindowMs,
    max: tokenFailurePerVisitorMax,
    now,
  });
  const tokenSuccessPerAccountClient = createKeyedLimiter({
    windowMs: tokenSuccessPerAccountClientWindowMs,
    max: tokenSuccessPerAccountClientMax,
    now,
  });
  const revokePerVisitor = createKeyedLimiter({
    windowMs: revokePerVisitorWindowMs,
    max: revokePerVisitorMax,
    now,
  });

  function checkRegister(req) {
    const visitorKey = visitorKeyFromRequest(req || {});
    const state = registerPerVisitor.check(visitorKey);
    if (!state.allowed) {
      return { allowed: false, scope: 'client', retryAfterSeconds: state.retryAfterSeconds, visitorKey };
    }
    return { allowed: true, visitorKey };
  }

  function recordRegister(reqOrCheck) {
    const visitorKey = typeof reqOrCheck?.visitorKey === 'string'
      ? reqOrCheck.visitorKey
      : visitorKeyFromRequest(reqOrCheck || {});
    registerPerVisitor.recordKey(visitorKey);
  }

  function consumeRegister(req) {
    const state = checkRegister(req);
    if (!state.allowed) {
      return { allowed: false, scope: 'client', retryAfterSeconds: state.retryAfterSeconds };
    }
    recordRegister(state);
    return { allowed: true };
  }

  function consumeAuthorize(req) {
    const res = authorizePerVisitor.consume(visitorKeyFromRequest(req || {}));
    return res.allowed ? { allowed: true } : { allowed: false, scope: 'client', retryAfterSeconds: res.retryAfterSeconds };
  }

  function consumeCimdFirstFetch(req) {
    const visitorKey = visitorKeyFromRequest(req || {});
    const visitorState = cimdFirstFetchPerVisitor.check(visitorKey);
    if (!visitorState.allowed) {
      return { allowed: false, scope: 'visitor', retryAfterSeconds: visitorState.retryAfterSeconds };
    }
    const globalState = cimdFetchGlobal.check('global');
    if (!globalState.allowed) {
      return { allowed: false, scope: 'global', retryAfterSeconds: globalState.retryAfterSeconds };
    }
    cimdFirstFetchPerVisitor.record(visitorState);
    cimdFetchGlobal.record(globalState);
    return { allowed: true };
  }

  function consumeCimdFetch(req) {
    if (req) return consumeCimdFirstFetch(req);
    const res = cimdFetchGlobal.consume('global');
    return res.allowed ? { allowed: true } : { allowed: false, scope: 'global', retryAfterSeconds: res.retryAfterSeconds };
  }

  function checkCimdRefetch(clientId) {
    const state = cimdRefetchPerClient.check(String(clientId || ''));
    return state.allowed
      ? { allowed: true }
      : { allowed: false, scope: 'client', retryAfterSeconds: state.retryAfterSeconds };
  }

  function recordCimdRefetch(clientId) {
    cimdRefetchPerClient.recordKey(String(clientId || ''));
  }

  function checkCimdFailure(clientId) {
    const state = cimdFailurePerClient.check(String(clientId || ''));
    return state.allowed
      ? { allowed: true }
      : { allowed: false, scope: 'client', retryAfterSeconds: state.retryAfterSeconds };
  }

  function recordCimdFailure(clientId) {
    cimdFailurePerClient.recordKey(String(clientId || ''));
  }

  function checkCimdMissRefresh(clientId) {
    return checkCimdRefetch(clientId);
  }

  function recordCimdMissRefresh(clientId) {
    recordCimdRefetch(clientId);
  }

  function checkTokenFailure(req) {
    const visitorKey = visitorKeyFromRequest(req || {});
    const state = tokenFailuresPerVisitor.check(visitorKey);
    if (!state.allowed) {
      return { allowed: false, scope: 'visitor', retryAfterSeconds: state.retryAfterSeconds, visitorKey };
    }
    return { allowed: true, visitorKey };
  }

  function recordTokenFailure(reqOrCheck) {
    const visitorKey = typeof reqOrCheck?.visitorKey === 'string'
      ? reqOrCheck.visitorKey
      : visitorKeyFromRequest(reqOrCheck || {});
    tokenFailuresPerVisitor.recordKey(visitorKey);
  }

  function consumeTokenSuccess(userId, clientId) {
    const key = `acct:${String(userId || 'unknown')}::${String(clientId || 'unknown')}`;
    const res = tokenSuccessPerAccountClient.consume(key);
    return res.allowed
      ? { allowed: true }
      : { allowed: false, scope: 'account_client', retryAfterSeconds: res.retryAfterSeconds };
  }

  function consumeRevoke(req) {
    const res = revokePerVisitor.consume(visitorKeyFromRequest(req || {}));
    return res.allowed ? { allowed: true } : { allowed: false, scope: 'visitor', retryAfterSeconds: res.retryAfterSeconds };
  }

  function reset() {
    registerPerVisitor.reset();
    authorizePerVisitor.reset();
    cimdFirstFetchPerVisitor.reset();
    cimdFetchGlobal.reset();
    cimdRefetchPerClient.reset();
    cimdFailurePerClient.reset();
    tokenFailuresPerVisitor.reset();
    tokenSuccessPerAccountClient.reset();
    revokePerVisitor.reset();
  }

  return {
    checkRegister,
    recordRegister,
    consumeRegister,
    consumeAuthorize,
    consumeCimdFirstFetch,
    consumeCimdFetch,
    checkCimdRefetch,
    recordCimdRefetch,
    checkCimdFailure,
    recordCimdFailure,
    checkCimdMissRefresh,
    recordCimdMissRefresh,
    checkTokenFailure,
    recordTokenFailure,
    consumeTokenSuccess,
    consumeRevoke,
    reset,
  };
}
