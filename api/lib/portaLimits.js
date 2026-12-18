/**
 * Limitadores em memória (por cliente + global) para as rotas públicas da porta de entrada.
 *
 * Na cadeia Vercel → Traefik → API, o Traefik (sem trustedIPs) substitui X-Forwarded-For pelo IP
 * de saída da Vercel, enquanto X-Vercel-Forwarded-For preserva o IP do visitante. Ainda assim,
 * x-vercel-forwarded-for e x-forwarded-for são sinais fracos: quem chama o host da VPS direto
 * pode forjá-los. Por isso os tetos globais e o máximo de demos ativas continuam sendo a trava
 * real do processo.
 */

import { isIP } from 'node:net';

function firstForwardedIp(headerValue) {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (typeof raw === 'string' && raw.trim()) {
    const first = raw.split(',')[0].trim();
    if (first) return first.slice(0, 128);
  }
  return '';
}

function stripIpDecoration(raw) {
  let value = String(raw ?? '').trim();
  if (!value) return '';

  // [IPv6]:port ou [IPv6]
  if (value.startsWith('[')) {
    const close = value.indexOf(']');
    if (close > 1) {
      value = value.slice(1, close);
    }
  }

  // Remove sufixo de zona (%eth0)
  const zoneIdx = value.indexOf('%');
  if (zoneIdx >= 0) {
    value = value.slice(0, zoneIdx);
  }

  // IPv4:porta (um único ':' e prefixo é IPv4 válido)
  const firstColon = value.indexOf(':');
  if (firstColon > 0 && value.indexOf(':', firstColon + 1) === -1) {
    const hostPart = value.slice(0, firstColon);
    const portPart = value.slice(firstColon + 1);
    if (/^\d{1,5}$/.test(portPart) && isIP(hostPart) === 4) {
      return hostPart;
    }
  }

  return value;
}

function parseIpv6Groups(ip) {
  const lower = ip.toLowerCase();
  const hasDouble = lower.includes('::');
  const halves = hasDouble ? lower.split('::') : [lower];
  if (halves.length > 2) return null;

  const parsePart = (part) => {
    if (!part) return [];
    const tokens = part.split(':');
    const out = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (tok.includes('.')) {
        if (i !== tokens.length - 1 || isIP(tok) !== 4) return null;
        const octets = tok.split('.').map((n) => Number(n));
        out.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        out.push(parseInt(tok, 16));
      }
    }
    return out;
  };

  const left = parsePart(halves[0]);
  const right = hasDouble ? parsePart(halves[1]) : [];
  if (!left || !right) return null;

  if (hasDouble) {
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    return [...left, ...new Array(missing).fill(0), ...right];
  }
  return left.length === 8 ? left : null;
}

/**
 * Normaliza IP para chave de visitante nos limitadores OAuth/DCR (A5-1b):
 * - IPv4 (e IPv4-mapped IPv6 ::ffff:a.b.c.d): contado por endereço exato;
 * - IPv6: agrupado pelo prefixo /64 canônico (xxxx:xxxx:xxxx:xxxx::/64);
 * - texto não-IP: devolve o valor limpo (até 128 chars) ou 'unknown'.
 */
export function normalizeVisitorIpKey(rawIp) {
  const raw = String(rawIp ?? '').trim().slice(0, 128);
  if (!raw) return 'unknown';

  const cleaned = stripIpDecoration(raw);
  const kind = isIP(cleaned);
  if (kind === 4) {
    return cleaned;
  }
  if (kind === 6) {
    const groups = parseIpv6Groups(cleaned);
    if (groups) {
      // IPv4-mapped IPv6 (::ffff:0:0/96): desembrulha para IPv4 para não agrupar todo IPv4 junto.
      if (
        groups[0] === 0
        && groups[1] === 0
        && groups[2] === 0
        && groups[3] === 0
        && groups[4] === 0
        && groups[5] === 0xffff
      ) {
        const a = (groups[6] >> 8) & 0xff;
        const b = groups[6] & 0xff;
        const c = (groups[7] >> 8) & 0xff;
        const d = groups[7] & 0xff;
        return `${a}.${b}.${c}.${d}`;
      }
      const prefix = groups
        .slice(0, 4)
        .map((g) => g.toString(16).padStart(4, '0'))
        .join(':');
      return `${prefix}::/64`;
    }
  }
  return raw || 'unknown';
}

export function clientKeyFromRequest(req) {
  const vercelIp = firstForwardedIp(req.headers?.['x-vercel-forwarded-for']);
  if (vercelIp) return vercelIp;
  const forwardedIp = firstForwardedIp(req.headers?.['x-forwarded-for']);
  if (forwardedIp) return forwardedIp;
  const fallback = req.ip || req.socket?.remoteAddress || 'unknown';
  return String(fallback).trim().slice(0, 128) || 'unknown';
}

/** Chave de visitante com IPv6 agrupado por /64 e IPv4 por endereço (A5-1b). */
export function visitorKeyFromRequest(req) {
  return normalizeVisitorIpKey(clientKeyFromRequest(req));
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
