/**
 * Persistência OAuth 2.1 no banco de controle SQLite (FROZEN seção 4).
 * Clientes (CIMD + DCR), pedidos, códigos, concessões e revogações.
 * Nenhum segredo, código ou token cru é gravado no banco.
 */
import { randomBytes } from 'node:crypto';
import {
  CIMD_CACHE_TTL_MS,
  fetchCimdDocument,
  isCimdClientId,
  parseCimdUrl,
  validateCimdDocument,
} from './cimd.js';
import { classifyRedirectUri, firstHttpsRedirectHost } from './redirects.js';
import { hashToken } from './tokens.js';

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F-\u009F]+/g;
const MAX_DISPLAY_NAME_LENGTH = 60;
const MAX_DCR_CLIENT_NAME_LENGTH = 100;
const MAX_REDIRECT_URIS = 20;

export const ALLOWED_TOKEN_AUTH_METHODS = Object.freeze([
  'none',
  'client_secret_post',
  'client_secret_basic',
]);

const ALLOWED_GRANT_TYPES = new Set(['authorization_code', 'refresh_token']);

export class OAuthStoreError extends Error {
  constructor(status, code, description) {
    super(description);
    this.name = 'OAuthStoreError';
    this.status = status;
    this.code = code;
    this.description = description;
  }
}

function resolveNowMs(now) {
  if (typeof now === 'function') return resolveNowMs(now());
  if (now instanceof Date) return now.getTime();
  if (typeof now === 'number' && Number.isFinite(now)) return now;
  return Date.now();
}

export function sanitizeClientDisplayName(rawName, fallback = 'Aplicativo IA') {
  const clean = (value) => {
    if (typeof value !== 'string') return '';
    return value
      .replace(CONTROL_CHARS_RE, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_DISPLAY_NAME_LENGTH)
      .trim();
  };
  return clean(rawName) || clean(fallback) || 'Aplicativo IA';
}

export function getClientIdHost(client) {
  if (!client || typeof client !== 'object') return null;
  if (client.kind === 'cimd') {
    try {
      return new URL(client.client_id).hostname.toLowerCase();
    } catch {
      return null;
    }
  }
  return firstHttpsRedirectHost(client.redirect_uris);
}

export function formatClientForScreen(client) {
  const host = getClientIdHost(client);
  return {
    name: sanitizeClientDisplayName(client?.name, host || 'Aplicativo IA'),
    client_id_host: host,
  };
}

function hydrateClientRow(row) {
  if (!row) return null;
  let redirectUris = [];
  try {
    const parsed = JSON.parse(row.redirect_uris);
    if (Array.isArray(parsed)) redirectUris = parsed;
  } catch {
    redirectUris = [];
  }
  let metadata = null;
  if (row.metadata_json) {
    try {
      metadata = JSON.parse(row.metadata_json);
    } catch {
      metadata = null;
    }
  }
  return {
    ...row,
    redirect_uris: redirectUris,
    metadata,
  };
}

export function getClientById(db, clientId) {
  if (typeof clientId !== 'string' || !clientId) return null;
  const row = db.prepare(`
    SELECT client_id, kind, name, uri, logo_uri, redirect_uris,
           token_endpoint_auth_method, client_secret_hash, metadata_json,
           fetched_at, created_at, last_used_at
    FROM praxis_oauth_clients
    WHERE client_id = ?
  `).get(clientId);
  return hydrateClientRow(row);
}

export function upsertCimdClient(db, validatedDoc, { now } = {}) {
  const nowIso = new Date(resolveNowMs(now)).toISOString();
  const host = new URL(validatedDoc.client_id).hostname.toLowerCase();
  const displayName = sanitizeClientDisplayName(validatedDoc.client_name, host);
  const metadataPayload = {
    client_id: validatedDoc.client_id,
    client_name: validatedDoc.client_name || displayName,
    redirect_uris: validatedDoc.redirect_uris,
    token_endpoint_auth_method: 'none',
    ...(validatedDoc.client_uri ? { client_uri: validatedDoc.client_uri } : {}),
    ...(validatedDoc.logo_uri ? { logo_uri: validatedDoc.logo_uri } : {}),
  };

  db.prepare(`
    INSERT INTO praxis_oauth_clients (
      client_id, kind, name, uri, logo_uri, redirect_uris,
      token_endpoint_auth_method, client_secret_hash, metadata_json,
      fetched_at, created_at, last_used_at
    ) VALUES (?, 'cimd', ?, ?, ?, ?, 'none', NULL, ?, ?, ?, NULL)
    ON CONFLICT(client_id) DO UPDATE SET
      kind = 'cimd',
      name = excluded.name,
      uri = excluded.uri,
      logo_uri = excluded.logo_uri,
      redirect_uris = excluded.redirect_uris,
      token_endpoint_auth_method = 'none',
      client_secret_hash = NULL,
      metadata_json = excluded.metadata_json,
      fetched_at = excluded.fetched_at
  `).run(
    validatedDoc.client_id,
    displayName,
    validatedDoc.client_uri ?? null,
    validatedDoc.logo_uri ?? null,
    JSON.stringify(validatedDoc.redirect_uris),
    JSON.stringify(metadataPayload),
    nowIso,
    nowIso,
  );

  return getClientById(db, validatedDoc.client_id);
}

export async function resolveClient(
  db,
  clientId,
  { now, fetchCimd = fetchCimdDocument } = {},
) {
  if (typeof clientId !== 'string' || !clientId.trim()) {
    return null;
  }

  if (isCimdClientId(clientId)) {
    parseCimdUrl(clientId);
    const nowMs = resolveNowMs(now);
    const cached = getClientById(db, clientId);
    if (cached && cached.kind === 'cimd' && cached.fetched_at) {
      const fetchedMs = Date.parse(cached.fetched_at);
      if (Number.isFinite(fetchedMs) && nowMs - fetchedMs < CIMD_CACHE_TTL_MS) {
        return cached;
      }
    }

    const rawDoc = await fetchCimd(clientId);
    const validated = validateCimdDocument(clientId, rawDoc);
    return upsertCimdClient(db, validated, { now: nowMs });
  }

  const client = getClientById(db, clientId);
  if (!client || client.kind !== 'dcr') return null;
  return client;
}

function validateOptionalUri(value, fieldName) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > 2048 || CONTROL_CHARS_RE.test(value)) {
    throw new OAuthStoreError(400, 'invalid_client_metadata', `${fieldName} inválido.`);
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new OAuthStoreError(400, 'invalid_client_metadata', `${fieldName} inválido.`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new OAuthStoreError(400, 'invalid_client_metadata', `${fieldName} exige http ou https.`);
  }
  return value;
}

export function registerDcrClient(db, payload, { now } = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new OAuthStoreError(400, 'invalid_client_metadata', 'Corpo JSON inválido.');
  }

  const {
    redirect_uris: redirectUris,
    token_endpoint_auth_method: rawAuthMethod = 'none',
    client_name: rawClientName,
    grant_types: rawGrantTypes,
    response_types: rawResponseTypes,
    client_uri: rawClientUri,
    logo_uri: rawLogoUri,
  } = payload;

  if (!Array.isArray(redirectUris) || redirectUris.length === 0 || redirectUris.length > MAX_REDIRECT_URIS) {
    throw new OAuthStoreError(400, 'invalid_redirect_uri', 'redirect_uris deve conter de 1 a 20 endereços.');
  }
  for (const uri of redirectUris) {
    const check = classifyRedirectUri(uri);
    if (!check.ok) {
      throw new OAuthStoreError(400, 'invalid_redirect_uri', 'Um ou mais redirect_uris não são permitidos.');
    }
  }

  if (typeof rawAuthMethod !== 'string' || !ALLOWED_TOKEN_AUTH_METHODS.includes(rawAuthMethod)) {
    throw new OAuthStoreError(
      400,
      'invalid_client_metadata',
      'token_endpoint_auth_method não suportado.',
    );
  }

  if (rawClientName !== undefined && rawClientName !== null) {
    if (typeof rawClientName !== 'string' || rawClientName.length > MAX_DCR_CLIENT_NAME_LENGTH) {
      throw new OAuthStoreError(
        400,
        'invalid_client_metadata',
        'client_name deve ser texto de até 100 caracteres.',
      );
    }
  }

  let grantTypes = ['authorization_code', 'refresh_token'];
  if (rawGrantTypes !== undefined) {
    if (
      !Array.isArray(rawGrantTypes) ||
      rawGrantTypes.length === 0 ||
      rawGrantTypes.some((g) => typeof g !== 'string' || !ALLOWED_GRANT_TYPES.has(g))
    ) {
      throw new OAuthStoreError(400, 'invalid_client_metadata', 'grant_types não suportado.');
    }
    grantTypes = [...new Set(rawGrantTypes)];
  }

  let responseTypes = ['code'];
  if (rawResponseTypes !== undefined) {
    if (
      !Array.isArray(rawResponseTypes) ||
      rawResponseTypes.length !== 1 ||
      rawResponseTypes[0] !== 'code'
    ) {
      throw new OAuthStoreError(400, 'invalid_client_metadata', 'response_types suporta apenas code.');
    }
    responseTypes = ['code'];
  }

  const clientUri = validateOptionalUri(rawClientUri, 'client_uri');
  const logoUri = validateOptionalUri(rawLogoUri, 'logo_uri');

  const nowMs = resolveNowMs(now);
  const nowIso = new Date(nowMs).toISOString();
  const issuedAtSeconds = Math.floor(nowMs / 1000);
  const clientId = `pxc_${randomBytes(18).toString('base64url')}`;

  const needsSecret = rawAuthMethod === 'client_secret_post' || rawAuthMethod === 'client_secret_basic';
  const clientSecret = needsSecret ? `pxs_${randomBytes(32).toString('base64url')}` : null;
  const clientSecretHash = clientSecret ? hashToken(clientSecret) : null;

  const fallbackHost = firstHttpsRedirectHost(redirectUris) || 'Aplicativo IA';
  const displayName = sanitizeClientDisplayName(rawClientName ?? '', fallbackHost);

  const storedMetadata = {
    client_name: rawClientName ?? displayName,
    redirect_uris: [...redirectUris],
    grant_types: grantTypes,
    response_types: responseTypes,
    token_endpoint_auth_method: rawAuthMethod,
    ...(clientUri ? { client_uri: clientUri } : {}),
    ...(logoUri ? { logo_uri: logoUri } : {}),
  };

  db.prepare(`
    INSERT INTO praxis_oauth_clients (
      client_id, kind, name, uri, logo_uri, redirect_uris,
      token_endpoint_auth_method, client_secret_hash, metadata_json,
      fetched_at, created_at, last_used_at
    ) VALUES (?, 'dcr', ?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL)
  `).run(
    clientId,
    displayName,
    clientUri,
    logoUri,
    JSON.stringify(redirectUris),
    rawAuthMethod,
    clientSecretHash,
    JSON.stringify(storedMetadata),
    nowIso,
  );

  const response = {
    client_id: clientId,
    client_id_issued_at: issuedAtSeconds,
    ...(needsSecret ? { client_secret: clientSecret, client_secret_expires_at: 0 } : {}),
    client_name: storedMetadata.client_name,
    redirect_uris: [...redirectUris],
    grant_types: grantTypes,
    response_types: responseTypes,
    token_endpoint_auth_method: rawAuthMethod,
    ...(clientUri ? { client_uri: clientUri } : {}),
    ...(logoUri ? { logo_uri: logoUri } : {}),
  };

  return {
    client: getClientById(db, clientId),
    response,
  };
}

export function touchClientLastUsed(db, clientId, { now } = {}) {
  if (typeof clientId !== 'string' || !clientId) return;
  const nowIso = new Date(resolveNowMs(now)).toISOString();
  db.prepare('UPDATE praxis_oauth_clients SET last_used_at = ? WHERE client_id = ?').run(nowIso, clientId);
}
