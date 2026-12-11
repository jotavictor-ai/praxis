/**
 * Limitadores em memória (por cliente + global) para as rotas públicas da porta de entrada.
 *
 * Na cadeia Vercel → Traefik → API, o Traefik (sem trustedIPs) substitui X-Forwarded-For pelo IP
 * de saída da Vercel, enquanto X-Vercel-Forwarded-For preserva o IP do visitante. Ainda assim,
 * x-vercel-forwarded-for e x-forwarded-for são sinais fracos: quem chama o host da VPS direto
 * pode forjá-los. Por isso os tetos globais e o máximo de demos ativas continuam sendo a trava
 * real do processo.
 */

function firstForwardedIp(headerValue) {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (typeof raw === 'string' && raw.trim()) {
    const first = raw.split(',')[0].trim();
    if (first) return first.slice(0, 128);
  }
  return '';
}

export function clientKeyFromRequest(req) {
  const vercelIp = firstForwardedIp(req.headers?.['x-vercel-forwarded-for']);
  if (vercelIp) return vercelIp;
  const forwardedIp = firstForwardedIp(req.headers?.['x-forwarded-for']);
  if (forwardedIp) return forwardedIp;
  const fallback = req.ip || req.socket?.remoteAddress || 'unknown';
  return String(fallback).trim().slice(0, 128) || 'unknown';
}

function pruneWindow(timestamps, cutoff) {
  let i = 0;
  while (i < timestamps.length && timestamps[i] <= cutoff) i += 1;
  if (i > 0) timestamps.splice(0, i);
}

export function createDualRateLimiter({
  windowMs,
  maxPerClient,
  maxGlobal,
  maxTrackedClients = 5000,
  now = () => Date.now(),
}) {
  const globalHits = [];
  const clientHits = new Map();

  function sweepClients(cutoff) {
    for (const [key, list] of clientHits) {
      pruneWindow(list, cutoff);
      if (list.length === 0) clientHits.delete(key);
    }
    while (clientHits.size >= maxTrackedClients) {
      const oldestKey = clientHits.keys().next().value;
      if (oldestKey === undefined) break;
      clientHits.delete(oldestKey);
    }
  }

  function consume(req) {
    const current = now();
    const cutoff = current - windowMs;
    pruneWindow(globalHits, cutoff);

    const key = clientKeyFromRequest(req);
    let bucket = clientHits.get(key);
    if (bucket) {
      pruneWindow(bucket, cutoff);
      if (bucket.length === 0) {
        clientHits.delete(key);
        bucket = undefined;
      }
    }

    if (bucket && bucket.length >= maxPerClient) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket[0] + windowMs - current) / 1000));
      return { allowed: false, scope: 'client', retryAfterSeconds };
    }

    if (globalHits.length >= maxGlobal) {
      const retryAfterSeconds = Math.max(1, Math.ceil((globalHits[0] + windowMs - current) / 1000));
      return { allowed: false, scope: 'global', retryAfterSeconds };
    }

    if (!bucket) {
      if (clientHits.size >= maxTrackedClients) sweepClients(cutoff);
      bucket = [];
      clientHits.set(key, bucket);
    }
    bucket.push(current);
    globalHits.push(current);
    return { allowed: true };
  }

  function reset() {
    globalHits.length = 0;
    clientHits.clear();
  }

  return { consume, reset };
}
