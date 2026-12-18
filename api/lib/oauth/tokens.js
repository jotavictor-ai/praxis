/**
 * Emissão, verificação e revogação de tokens OAuth opacos (FROZEN seção 5).
 * O banco guarda apenas o hash SHA-256 em hex; nenhum token cru é gravado ou logado.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { isAccountAllowed, mcpResource } from './config.js';

export const ACCESS_TOKEN_PREFIX = 'pxa_';
export const REFRESH_TOKEN_PREFIX = 'pxr_';
export const ACCESS_TOKEN_TTL_SECONDS = 3600;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;

const MAX_TOKEN_LENGTH = 512;

function resolveNowMs(now) {
  if (typeof now === 'function') return resolveNowMs(now());
  if (now instanceof Date) return now.getTime();
  if (typeof now === 'number' && Number.isFinite(now)) return now;
  if (typeof now === 'string') {
    const parsed = Date.parse(now);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Date.now();
}

function normalizeScope(scope) {
  const parts = Array.isArray(scope)
    ? scope.map((item) => String(item ?? '').trim())
    : String(scope ?? '').trim().split(/\s+/);
  const seen = new Set();
  const ordered = [];
  for (const item of parts) {
    if (!item || seen.has(item)) continue;
    seen.add(item);
    ordered.push(item);
  }
  return ordered.join(' ');
}

export function hashToken(token) {
  return createHash('sha256').update(String(token)).digest('hex');
}

export function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    timingSafeEqual(bufA, bufA);
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

function generateOpaqueToken(prefix) {
  return `${prefix}${randomBytes(32).toString('base64url')}`;
}

export function issueTokenPair(db, {
  userId,
  clientId,
  scope = '',
  resource,
  familyId = null,
  now,
} = {}) {
  if (typeof userId !== 'string' || !userId.trim()) {
    throw new TypeError('issueTokenPair: userId obrigatório');
  }
  if (typeof clientId !== 'string' || !clientId.trim()) {
    throw new TypeError('issueTokenPair: clientId obrigatório');
  }
  const targetResource = String(resource ?? '').trim();
  if (!targetResource) {
    throw new TypeError('issueTokenPair: resource obrigatório');
  }

  const nowMs = resolveNowMs(now);
  const createdAt = new Date(nowMs).toISOString();
  const accessExpiresAt = new Date(nowMs + ACCESS_TOKEN_TTL_SECONDS * 1000).toISOString();
  const refreshExpiresAt = new Date(nowMs + REFRESH_TOKEN_TTL_SECONDS * 1000).toISOString();
  const normalizedScope = normalizeScope(scope);
  const resolvedFamilyId = (typeof familyId === 'string' && familyId.trim())
    ? familyId.trim()
    : randomBytes(16).toString('hex');

  const accessToken = generateOpaqueToken(ACCESS_TOKEN_PREFIX);
  const refreshToken = generateOpaqueToken(REFRESH_TOKEN_PREFIX);
  const accessHash = hashToken(accessToken);
  const refreshHash = hashToken(refreshToken);

  const insert = db.prepare(`
    INSERT INTO praxis_oauth_tokens (
      token_hash, kind, family_id, client_id, user_id, scope, resource,
      created_at, expires_at, last_used_at, rotated_at, revoked_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL)
  `);

  db.transaction(() => {
    insert.run(
      accessHash,
      'access',
      resolvedFamilyId,
      clientId,
      userId,
      normalizedScope,
      targetResource,
      createdAt,
      accessExpiresAt,
    );
    insert.run(
      refreshHash,
      'refresh',
      resolvedFamilyId,
      clientId,
      userId,
      normalizedScope,
      targetResource,
      createdAt,
      refreshExpiresAt,
    );
  })();

  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    scope: normalizedScope,
    family_id: resolvedFamilyId,
  };
}

export function verifyAccessToken(db, token, { resource, now } = {}) {
  if (typeof token !== 'string' || token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
    return null;
  }
  if (!token.startsWith(ACCESS_TOKEN_PREFIX)) {
    return null;
  }

  const expectedResource = resource !== undefined ? String(resource) : mcpResource();
  if (!expectedResource) return null;

  const tokenHash = hashToken(token);
  const row = db.prepare(`
    SELECT token_hash, kind, family_id, client_id, user_id, scope, resource,
           expires_at, rotated_at, revoked_at
    FROM praxis_oauth_tokens
    WHERE token_hash = ?
  `).get(tokenHash);

  if (!row) return null;
  if (!constantTimeEqual(row.token_hash, tokenHash)) return null;
  if (row.kind !== 'access') return null;
  if (row.revoked_at !== null && row.revoked_at !== undefined) return null;
  if (row.rotated_at !== null && row.rotated_at !== undefined) return null;
  if (!constantTimeEqual(String(row.resource), expectedResource)) return null;

  const nowMs = resolveNowMs(now);
  const expiresMs = Date.parse(row.expires_at);
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) return null;

  const userRow = db.prepare(`
    SELECT id, username, display_name, legacy_owner, is_demo,
           onboarding_status, onboarding_completed_at, first_steps_dismissed_at, demo_expires_at,
           terms_version, terms_accepted_at
    FROM praxis_users
    WHERE id = ?
  `).get(row.user_id);

  if (!userRow) return null;

  const user = {
    ...userRow,
    legacy_owner: Boolean(userRow.legacy_owner),
    is_demo: Boolean(userRow.is_demo),
  };

  if (user.is_demo) return null;
  if (user.demo_expires_at) {
    const demoExpMs = Date.parse(user.demo_expires_at);
    if (Number.isFinite(demoExpMs) && demoExpMs <= nowMs) return null;
  }
  // Na verificação de Bearer em /api/mcp, o aceite de termos é checado logo em seguida (403 terms_required,
  // FROZEN 12.10), para que a IA não interprete termos vencidos como 401 invalid_token.
  if (!isAccountAllowed(user, { requireTerms: false })) return null;

  const nowIso = new Date(nowMs).toISOString();
  db.prepare('UPDATE praxis_oauth_tokens SET last_used_at = ? WHERE token_hash = ?').run(nowIso, tokenHash);

  const scopes = row.scope ? row.scope.split(/\s+/).filter(Boolean) : [];
  return {
    user,
    clientId: row.client_id,
    scopes,
  };
}

export function revokeFamily(db, familyId, { now } = {}) {
  if (typeof familyId !== 'string' || !familyId.trim()) return 0;
  const nowIso = new Date(resolveNowMs(now)).toISOString();
  const result = db.prepare(`
    UPDATE praxis_oauth_tokens
    SET revoked_at = COALESCE(revoked_at, ?)
    WHERE family_id = ? AND revoked_at IS NULL
  `).run(nowIso, familyId.trim());
  return result.changes;
}

export function revokeUserClient(db, userId, clientId, { now } = {}) {
  if (typeof userId !== 'string' || !userId.trim() || typeof clientId !== 'string' || !clientId.trim()) {
    return 0;
  }
  const nowIso = new Date(resolveNowMs(now)).toISOString();
  const result = db.prepare(`
    UPDATE praxis_oauth_tokens
    SET revoked_at = COALESCE(revoked_at, ?)
    WHERE user_id = ? AND client_id = ? AND revoked_at IS NULL
  `).run(nowIso, userId.trim(), clientId.trim());
  return result.changes;
}
