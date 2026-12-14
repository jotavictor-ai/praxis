// B4 (FROZEN 3 e 12.8): trava de origem da API, desligada sem PRAXIS_ORIGIN_SECRET.
// Ligada, toda /api/* exceto /api/health exige x-praxis-origin igual ao segredo. Isento só o pedido
// local direto (socket de loopback E sem X-Forwarded-For, que o Traefik sempre põe). A comparação usa
// sha256 dos dois lados + timingSafeEqual, então tamanho diferente vira 403 e nunca 500.
import { createHash, timingSafeEqual } from 'node:crypto';

const LOOPBACK = /^(?:127(?:\.\d{1,3}){3}|::1|::ffff:127(?:\.\d{1,3}){3})$/;

function digest(value) {
  return createHash('sha256').update(String(value), 'utf8').digest();
}

function normalizedPath(rawPath) {
  let decoded;
  try { decoded = decodeURIComponent(String(rawPath || '')); } catch { decoded = String(rawPath || ''); }
  return decoded.toLowerCase();
}

function isApiPath(path) {
  return path === '/api' || path.startsWith('/api/');
}

function isHealthPath(path) {
  return path === '/api/health' || path === '/api/health/';
}

function isDirectLocal(req) {
  const remote = req.socket?.remoteAddress || '';
  return LOOPBACK.test(remote) && req.headers?.['x-forwarded-for'] === undefined;
}

export function createOriginLock({ secret, env = process.env } = {}) {
  const value = String((secret !== undefined ? secret : env?.PRAXIS_ORIGIN_SECRET) ?? '').trim();
  if (!value) return null;
  const expected = digest(value);
  return function originLock(req, res, next) {
    const path = normalizedPath(req.path);
    if (!isApiPath(path) || isHealthPath(path) || isDirectLocal(req)) return next();
    const header = req.headers?.['x-praxis-origin'];
    const ok = typeof header === 'string' && header.length > 0 && timingSafeEqual(digest(header), expected);
    if (ok) return next();
    return res.status(403).json({ error: 'Origem não autorizada.', code: 'origin_locked' });
  };
}
