/**
 * Client ID Metadata Document (CIMD) com proteção SSRF/DNS-rebinding (FROZEN seção 7).
 * - Só https na porta 443
 * - IP conferido no lookup da própria conexão (sem pré-resolução separada)
 * - Recusa IPs privados, loopback, link-local, multicast, reservados e IPv6 mapeados
 * - Nunca segue redirecionamento
 * - Timeout de 3 s e limite de 64 KB
 * - client_id do documento igual à URL e redirect_uris obrigatório
 */
import dns from 'node:dns';
import https from 'node:https';
import net from 'node:net';
import { classifyRedirectUri } from './redirects.js';

export const CIMD_CACHE_TTL_MS = 60 * 60 * 1000;
export const CIMD_STALE_FALLBACK_MAX_MS = CIMD_CACHE_TTL_MS + 24 * 60 * 60 * 1000;
export const CIMD_REDIRECT_MISS_COOLDOWN_MS = 5 * 60 * 1000;
export const CIMD_FAILURE_CACHE_TTL_MS = 5 * 60 * 1000;
export const CIMD_TIMEOUT_MS = 3000;
export const CIMD_MAX_BYTES = 64 * 1024;
const MAX_REDIRECT_URIS = 20;
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F-\u009F]/;

export class CimdError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'CimdError';
    this.code = code;
  }
}

function parseIpv4Octets(address) {
  const parts = address.split('.');
  if (parts.length !== 4) return null;
  const octets = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    if (part.length > 1 && part.startsWith('0')) return null;
    const num = Number(part);
    if (!Number.isInteger(num) || num < 0 || num > 255) return null;
    octets.push(num);
  }
  return octets;
}

function isBlockedIpv4Octets([a, b, c]) {
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 88 && c === 99) return true; // 192.88.99.0/24 (6to4 relay)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved + broadcast
  return false;
}

function parseIpv6Half(segment) {
  if (!segment) return [];
  const rawParts = segment.split(':');
  const groups = [];
  for (let i = 0; i < rawParts.length; i += 1) {
    const part = rawParts[i];
    if (part.includes('.')) {
      if (i !== rawParts.length - 1) return null;
      const octets = parseIpv4Octets(part);
      if (!octets) return null;
      groups.push((octets[0] << 8) | octets[1]);
      groups.push((octets[2] << 8) | octets[3]);
    } else {
      if (!/^[0-9a-fA-F]{1,4}$/.test(part)) return null;
      groups.push(parseInt(part, 16));
    }
  }
  return groups;
}

function parseIpv6Groups(address) {
  const halves = address.split('::');
  if (halves.length > 2) return null;

  if (halves.length === 1) {
    const groups = parseIpv6Half(halves[0]);
    return groups && groups.length === 8 ? groups : null;
  }

  const left = parseIpv6Half(halves[0]);
  const right = parseIpv6Half(halves[1]);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array(missing).fill(0), ...right];
}

function isBlockedIpv6Groups(g) {
  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff) {
    return isBlockedIpv4Octets([g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff]);
  }
  // ::ffff:0:0:0/96 (IPv4-translated)
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0xffff && g[5] === 0) {
    return isBlockedIpv4Octets([g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff]);
  }
  // 64:ff9b::/96 (NAT64 well-known prefix)
  if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
    return isBlockedIpv4Octets([g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff]);
  }
  // 64:ff9b:1::/48 (NAT64 local-use)
  if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0x0001) return true;
  // ::/96 (unspecified ::, loopback ::1, deprecated IPv4-compatible)
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) return true;
  // 100::/64 (discard-only)
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true;
  // fc00::/7 (unique local / private)
  if ((g[0] & 0xfe00) === 0xfc00) return true;
  // fe80::/10 (link-local)
  if ((g[0] & 0xffc0) === 0xfe80) return true;
  // fec0::/10 (site-local deprecated)
  if ((g[0] & 0xffc0) === 0xfec0) return true;
  // ff00::/8 (multicast)
  if ((g[0] & 0xff00) === 0xff00) return true;
  // 2001::/32 (Teredo)
  if (g[0] === 0x2001 && g[1] === 0x0000) return true;
  // 2001:2::/48 (benchmarking)
  if (g[0] === 0x2001 && g[1] === 0x0002 && g[2] === 0x0000) return true;
  // 2001:10::/28 and 2001:20::/28 (ORCHID)
  if (g[0] === 0x2001 && ((g[1] & 0xfff0) === 0x0010 || (g[1] & 0xfff0) === 0x0020)) return true;
  // 2001:db8::/32 (documentation)
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true;
  // 2002::/16 (6to4)
  if (g[0] === 0x2002) return true;

  // Apenas Global Unicast (2000::/3) é aceito como público.
  if ((g[0] & 0xe000) !== 0x2000) return true;
  return false;
}

export function isBlockedIp(rawAddress) {
  if (typeof rawAddress !== 'string' || !rawAddress.trim()) return true;
  let addr = rawAddress.trim();
  if (addr.startsWith('[') && addr.endsWith(']')) {
    addr = addr.slice(1, -1);
  }
  if (addr.includes('%')) return true;

  const ipVersion = net.isIP(addr);
  if (ipVersion === 4) {
    const octets = parseIpv4Octets(addr);
    return octets ? isBlockedIpv4Octets(octets) : true;
  }
  if (ipVersion === 6) {
    const groups = parseIpv6Groups(addr);
    return groups ? isBlockedIpv6Groups(groups) : true;
  }
  return true;
}

export function createSafeLookup(rawLookup = dns.lookup) {
  return function safeLookup(hostname, options, callback) {
    let opts = options;
    let cb = callback;
    if (typeof opts === 'function') {
      cb = opts;
      opts = {};
    }
    const cleanHost = typeof hostname === 'string' && hostname.startsWith('[') && hostname.endsWith(']')
      ? hostname.slice(1, -1)
      : hostname;

    const lookupOpts = {
      ...(opts && typeof opts === 'object' ? opts : {}),
      all: true,
    };

    rawLookup(cleanHost, lookupOpts, (err, records) => {
      if (err) {
        cb(err);
        return;
      }
      if (!Array.isArray(records) || records.length === 0) {
        cb(new CimdError('CIMD_LOOKUP_EMPTY', 'Resolução DNS vazia para cliente CIMD.'));
        return;
      }
      for (const record of records) {
        if (!record || isBlockedIp(record.address)) {
          cb(new CimdError('CIMD_BLOCKED_IP', 'Endereço IP recusado para cliente CIMD.'));
          return;
        }
      }
      if (opts && opts.all) {
        cb(null, records);
      } else {
        cb(null, records[0].address, records[0].family);
      }
    });
  };
}

export function isCimdClientId(clientId) {
  if (typeof clientId !== 'string') return false;
  return /^https:\/\//i.test(clientId);
}

export function parseCimdUrl(clientId) {
  if (typeof clientId !== 'string' || !clientId || clientId.length > 2048 || CONTROL_CHAR_RE.test(clientId)) {
    throw new CimdError('CIMD_INVALID_URL', 'URL de client_id inválida.');
  }
  if (clientId.includes('#')) {
    throw new CimdError('CIMD_INVALID_URL', 'URL CIMD não pode conter fragmento.');
  }
  let url;
  try {
    url = new URL(clientId);
  } catch {
    throw new CimdError('CIMD_INVALID_URL', 'URL de client_id malformada.');
  }
  if (url.protocol !== 'https:') {
    throw new CimdError('CIMD_INVALID_URL', 'CIMD exige esquema https.');
  }
  if (url.port !== '' && url.port !== '443') {
    throw new CimdError('CIMD_INVALID_URL', 'CIMD só aceita porta 443.');
  }
  if (!url.hostname || url.username || url.password || url.hash) {
    throw new CimdError('CIMD_INVALID_URL', 'URL CIMD inválida.');
  }
  return url;
}

export function validateCimdDocument(expectedClientId, doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    throw new CimdError('CIMD_INVALID_DOCUMENT', 'Documento CIMD deve ser um objeto JSON.');
  }
  if (doc.client_id !== expectedClientId) {
    throw new CimdError('CIMD_INVALID_DOCUMENT', 'client_id do documento CIMD não bate com a URL.');
  }
  if (!Array.isArray(doc.redirect_uris) || doc.redirect_uris.length === 0 || doc.redirect_uris.length > MAX_REDIRECT_URIS) {
    throw new CimdError('CIMD_INVALID_DOCUMENT', 'Documento CIMD exige redirect_uris válido.');
  }
  for (const uri of doc.redirect_uris) {
    const check = classifyRedirectUri(uri);
    if (!check.ok) {
      throw new CimdError('CIMD_INVALID_DOCUMENT', 'Documento CIMD contém redirect_uri não permitido.');
    }
  }
  if (doc.token_endpoint_auth_method !== undefined && doc.token_endpoint_auth_method !== 'none') {
    throw new CimdError('CIMD_INVALID_DOCUMENT', 'Documento CIMD só aceita token_endpoint_auth_method none.');
  }
  if (doc.client_name !== undefined && typeof doc.client_name !== 'string') {
    throw new CimdError('CIMD_INVALID_DOCUMENT', 'client_name inválido no documento CIMD.');
  }
  if (doc.client_uri !== undefined && doc.client_uri !== null && doc.client_uri !== '') {
    if (typeof doc.client_uri !== 'string' || doc.client_uri.length > 2048 || CONTROL_CHAR_RE.test(doc.client_uri)) {
      throw new CimdError('CIMD_INVALID_DOCUMENT', 'client_uri inválido no documento CIMD.');
    }
    try {
      const parsed = new URL(doc.client_uri);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new CimdError('CIMD_INVALID_DOCUMENT', 'client_uri deve usar http ou https.');
      }
    } catch (err) {
      if (err instanceof CimdError) throw err;
      throw new CimdError('CIMD_INVALID_DOCUMENT', 'client_uri inválido no documento CIMD.');
    }
  }
  if (doc.logo_uri !== undefined && doc.logo_uri !== null && doc.logo_uri !== '') {
    if (typeof doc.logo_uri !== 'string' || doc.logo_uri.length > 2048 || CONTROL_CHAR_RE.test(doc.logo_uri)) {
      throw new CimdError('CIMD_INVALID_DOCUMENT', 'logo_uri inválido no documento CIMD.');
    }
    try {
      const parsed = new URL(doc.logo_uri);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new CimdError('CIMD_INVALID_DOCUMENT', 'logo_uri deve usar http ou https.');
      }
    } catch (err) {
      if (err instanceof CimdError) throw err;
      throw new CimdError('CIMD_INVALID_DOCUMENT', 'logo_uri inválido no documento CIMD.');
    }
  }
  return {
    client_id: doc.client_id,
    client_name: doc.client_name ?? '',
    client_uri: doc.client_uri ?? null,
    logo_uri: doc.logo_uri ?? null,
    redirect_uris: [...doc.redirect_uris],
    token_endpoint_auth_method: 'none',
    raw: doc,
  };
}

export async function fetchCimdDocument(
  clientId,
  {
    requestImpl = https.request,
    lookup = createSafeLookup(),
    timeoutMs = CIMD_TIMEOUT_MS,
    maxBytes = CIMD_MAX_BYTES,
  } = {},
) {
  const url = parseCimdUrl(clientId);

  // Node ignora options.lookup quando o host já é literal IP: recusar antes de abrir socket.
  const rawHost = url.hostname.startsWith('[') && url.hostname.endsWith(']')
    ? url.hostname.slice(1, -1)
    : url.hostname;
  if (net.isIP(rawHost) && isBlockedIp(rawHost)) {
    throw new CimdError('CIMD_BLOCKED_IP', 'Endereço IP recusado para cliente CIMD.');
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const controller = new AbortController();

    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(value);
    };

    const timer = setTimeout(() => {
      controller.abort();
      finish(new CimdError('CIMD_TIMEOUT', 'Tempo esgotado ao buscar documento CIMD.'));
    }, timeoutMs);

    const req = requestImpl(
      url,
      {
        method: 'GET',
        agent: false,
        lookup,
        timeout: timeoutMs,
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'Praxis-OAuth-CIMD/1.0',
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.resume();
          req.destroy();
          finish(new CimdError('CIMD_REDIRECT_FORBIDDEN', 'Redirecionamento proibido ao buscar CIMD.'));
          return;
        }
        if (status !== 200) {
          res.resume();
          req.destroy();
          finish(new CimdError('CIMD_HTTP_ERROR', `Busca CIMD respondeu status ${status}.`));
          return;
        }

        const contentLength = Number(res.headers['content-length']);
        if (Number.isFinite(contentLength) && contentLength > maxBytes) {
          res.resume();
          req.destroy();
          finish(new CimdError('CIMD_TOO_LARGE', 'Documento CIMD excede 64 KB.'));
          return;
        }

        const chunks = [];
        let totalBytes = 0;

        res.on('data', (chunk) => {
          totalBytes += chunk.length;
          if (totalBytes > maxBytes) {
            res.resume();
            req.destroy();
            finish(new CimdError('CIMD_TOO_LARGE', 'Documento CIMD excede 64 KB.'));
            return;
          }
          chunks.push(chunk);
        });

        res.on('end', () => {
          if (settled) return;
          try {
            const rawText = Buffer.concat(chunks).toString('utf8');
            const parsed = JSON.parse(rawText);
            const validated = validateCimdDocument(clientId, parsed);
            finish(null, validated);
          } catch (err) {
            if (err instanceof CimdError) {
              finish(err);
            } else {
              finish(new CimdError('CIMD_INVALID_DOCUMENT', 'JSON inválido no documento CIMD.'));
            }
          }
        });

        res.on('error', (err) => {
          if (err instanceof CimdError) {
            finish(err);
          } else {
            finish(new CimdError('CIMD_FETCH_FAILED', 'Falha ao ler documento CIMD.'));
          }
        });
      },
    );

    req.on('timeout', () => {
      req.destroy();
      finish(new CimdError('CIMD_TIMEOUT', 'Tempo esgotado ao buscar documento CIMD.'));
    });

    req.on('error', (err) => {
      if (err instanceof CimdError) {
        finish(err);
      } else if (err?.code === 'CIMD_BLOCKED_IP') {
        finish(err);
      } else if (err?.name === 'AbortError' || controller.signal.aborted) {
        finish(new CimdError('CIMD_TIMEOUT', 'Tempo esgotado ao buscar documento CIMD.'));
      } else {
        finish(new CimdError('CIMD_FETCH_FAILED', 'Não foi possível buscar o documento CIMD.'));
      }
    });

    req.end();
  });
}
