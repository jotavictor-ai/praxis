/**
 * Persistência OAuth 2.1 no banco de controle SQLite (FROZEN seção 4).
 * Clientes (CIMD + DCR), pedidos, códigos, concessões e revogações.
 * Nenhum segredo, código ou token cru é gravado no banco.
 */
import { randomBytes } from 'node:crypto';
import {
  CIMD_CACHE_TTL_MS,
  CIMD_STALE_FALLBACK_MAX_MS,
  CimdError,
  fetchCimdDocument,
  isCimdClientId,
  parseCimdUrl,
  validateCimdDocument,
} from './cimd.js';
import { isAccountAllowed, mcpResource, publicOrigin, SCOPES_SUPPORTED } from './config.js';
import { verifyPkceS256 } from './pkce.js';
import { classifyRedirectUri, formatRedirectDisplay, matchRedirectUri } from './redirects.js';
import { constantTimeEqual, hashToken, issueTokenPair, revokeFamily, revokeUserClient } from './tokens.js';

const CONTROL_CHARS_RE = /\p{Cc}+/gu;
const HAS_CONTROL_CHAR_RE = /\p{Cc}/u;
const FORMAT_CHARS_RE = /\p{Cf}+/gu;
const LATIN_SCRIPT_RE = /\p{Script=Latin}/u;
const CONFUSABLE_SCRIPT_RE = /[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}]/u;
const FALLBACK_DISPLAY_NAME = 'Aplicativo IA';
const MAX_DISPLAY_NAME_LENGTH = 60;

export const KNOWN_AI = Object.freeze([
  Object.freeze({
    name: 'ChatGPT',
    domains: Object.freeze(['chatgpt.com', 'chat.openai.com']),
  }),
  Object.freeze({
    name: 'Claude',
    domains: Object.freeze(['claude.ai', 'claude.com']),
  }),
]);
const MAX_DCR_CLIENT_NAME_LENGTH = 100;
const MAX_REDIRECT_URIS = 20;
export const REQUEST_TTL_MS = 10 * 60 * 1000;
export const AUTH_CODE_TTL_MS = 5 * 60 * 1000;
export const REFRESH_REUSE_GRACE_MS = 60 * 1000;
export const DEFAULT_MAX_UNUSED_DCR_CLIENTS = 1000;
export const DEFAULT_HARD_MAX_DCR_CLIENTS = 5000;
export const DEFAULT_MAX_STORED_REQUESTS = 5000;
const UNUSED_DCR_AGE_MS = 6 * 60 * 60 * 1000;
const DCR_HARD_CAP_RETRY_AFTER_SECONDS = 3600;
// R2 do reteste 2: teto duro também por visitante (registros nas últimas 6 h), além do total: quem não forja IP
// não enche o total sozinho.
export const DEFAULT_HARD_MAX_DCR_CLIENTS_PER_VISITOR = 20;
// R1 do reteste 2: pedido sem conta só sai pelo teto depois deste tempo (a pessoa pode estar fazendo login).
export const UNOPENED_REQUEST_GRACE_MS = 3 * 60 * 1000;

/**
 * R2: registros de DCR por visitante nas últimas 6 h, em memória (teto de chaves; reinício zera, o teto total
 * no banco continua valendo). A chave é a mesma do limitador por visitante.
 */
export function createDcrVisitorLedger({ now = () => Date.now(), windowMs = UNUSED_DCR_AGE_MS, maxKeys = 10_000 } = {}) {
  const byVisitor = new Map();
  const prune = (key) => {
    const list = byVisitor.get(key);
    if (!list) return [];
    const cutoff = resolveNowMs(now) - windowMs;
    while (list.length && list[0] <= cutoff) list.shift();
    if (!list.length) byVisitor.delete(key);
    return list;
  };
  return {
    recent(key) {
      return prune(String(key ?? '')).length;
    },
    record(key) {
      const k = String(key ?? '');
      const list = prune(k);
      if (!byVisitor.has(k)) {
        if (byVisitor.size >= maxKeys) byVisitor.delete(byVisitor.keys().next().value);
        byVisitor.set(k, list);
      }
      list.push(resolveNowMs(now));
    },
  };
}

// I-2 do reteste 2: uma rebusca CIMD em voo por client_id; quem chega no meio espera a mesma busca.
const cimdRefetchInFlight = new WeakMap();
const MAX_TOKEN_LENGTH = 512;
const SUPPORTED_SCOPE_SET = new Set(SCOPES_SUPPORTED);

export const ALLOWED_TOKEN_AUTH_METHODS = Object.freeze([
  'none',
  'client_secret_post',
  'client_secret_basic',
]);

const ALLOWED_GRANT_TYPES = new Set(['authorization_code', 'refresh_token']);

export class OAuthStoreError extends Error {
  constructor(status, code, description, { retryAfterSeconds } = {}) {
    super(description);
    this.name = 'OAuthStoreError';
    this.status = status;
    this.code = code;
    this.description = description;
    if (retryAfterSeconds !== undefined) {
      this.retryAfterSeconds = retryAfterSeconds;
    }
  }
}

function resolveNowMs(now) {
  if (typeof now === 'function') return resolveNowMs(now());
  if (now instanceof Date) return now.getTime();
  if (typeof now === 'number' && Number.isFinite(now)) return now;
  return Date.now();
}

function hasMixedConfusableScripts(text) {
  return LATIN_SCRIPT_RE.test(text) && CONFUSABLE_SCRIPT_RE.test(text);
}

function matchKnownAi(host) {
  if (typeof host !== 'string' || !host) return null;
  const normalized = host.toLowerCase();
  for (const entry of KNOWN_AI) {
    for (const domain of entry.domains) {
      if (normalized === domain) {
        return entry;
      }
    }
  }
  return null;
}

function isSameApprovalDestination(previousRedirectUri, nextRedirectUri) {
  if (typeof previousRedirectUri !== 'string' || !previousRedirectUri) return false;
  if (typeof nextRedirectUri !== 'string' || !nextRedirectUri) return false;
  const prevInfo = classifyRedirectUri(previousRedirectUri);
  const nextInfo = classifyRedirectUri(nextRedirectUri);
  if (!prevInfo.ok || !nextInfo.ok) return false;

  const prevDisplay = formatRedirectDisplay(previousRedirectUri, prevInfo);
  const nextDisplay = formatRedirectDisplay(nextRedirectUri, nextInfo);
  if (!prevDisplay || !nextDisplay) return false;
  if (prevDisplay === nextDisplay) return true;

  // FROZEN 12.7 (N7): dois destinos https cujos hosts estão na mesma entrada da KNOWN_AI
  // (na porta padrão) contam como o mesmo destino.
  if (prevInfo.kind === 'https' && nextInfo.kind === 'https') {
    const prevIsDefaultPort = prevDisplay === prevInfo.label;
    const nextIsDefaultPort = nextDisplay === nextInfo.label;
    if (prevIsDefaultPort && nextIsDefaultPort) {
      const prevKnown = matchKnownAi(prevInfo.label);
      const nextKnown = matchKnownAi(nextInfo.label);
      if (prevKnown && nextKnown && prevKnown === nextKnown) {
        return true;
      }
    }
  }

  return false;
}

function formatConnectionDestination(redirectUri) {
  if (typeof redirectUri !== 'string' || !redirectUri) return null;
  const info = classifyRedirectUri(redirectUri);
  if (!info.ok) return null;
  return {
    kind: info.kind,
    display: formatRedirectDisplay(redirectUri, info),
  };
}

export function sanitizeClientDisplayName(rawName, fallback = FALLBACK_DISPLAY_NAME) {
  const clean = (value) => {
    if (typeof value !== 'string') return '';
    return value
      .replace(FORMAT_CHARS_RE, '')
      .replace(CONTROL_CHARS_RE, ' ')
      .normalize('NFKC')
      .replace(FORMAT_CHARS_RE, '')
      .replace(CONTROL_CHARS_RE, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_DISPLAY_NAME_LENGTH)
      .trim();
  };
  const cleanedRaw = clean(rawName);
  if (cleanedRaw) {
    if (hasMixedConfusableScripts(cleanedRaw)) {
      return FALLBACK_DISPLAY_NAME;
    }
    return cleanedRaw;
  }
  const cleanedFallback = clean(fallback);
  if (cleanedFallback && !hasMixedConfusableScripts(cleanedFallback)) {
    return cleanedFallback;
  }
  return FALLBACK_DISPLAY_NAME;
}

export function getClientIdHost(client, redirectUri = null) {
  if (!client || typeof client !== 'object') return null;
  if (client.kind === 'cimd') {
    try {
      return new URL(client.client_id).hostname.toLowerCase();
    } catch {
      return null;
    }
  }
  if (typeof redirectUri === 'string' && redirectUri) {
    const info = classifyRedirectUri(redirectUri);
    if (info.ok && info.kind === 'https') {
      return info.label;
    }
  }
  return null;
}

export function formatClientForScreen(client, redirectUri = null) {
  const kind = client?.kind === 'cimd' ? 'cimd' : 'dcr';
  const host = getClientIdHost(client, redirectUri);
  const known = matchKnownAi(host);
  const verified = Boolean(known);
  const name = known
    ? known.name
    : sanitizeClientDisplayName(client?.name, host || FALLBACK_DISPLAY_NAME);
  return {
    name,
    kind,
    verified,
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

export async function resolveClientWithMeta(
  db,
  clientId,
  {
    now,
    fetchCimd = fetchCimdDocument,
    consumeCimdFirstFetch,
    consumeCimdFetch,
    checkCimdRefetch,
    recordCimdRefetch,
    checkCimdFailure,
    recordCimdFailure,
    forceRefresh = false,
  } = {},
) {
  if (typeof clientId !== 'string' || !clientId.trim()) {
    return { client: null, fromCache: false };
  }

  if (isCimdClientId(clientId)) {
    parseCimdUrl(clientId);
    const nowMs = resolveNowMs(now);
    const cached = getClientById(db, clientId);
    const hasCached = Boolean(cached && cached.kind === 'cimd');

    if (hasCached) {
      // I-2 (reteste 2): rebusca do mesmo client_id já em voo → espera a mesma busca em vez de usar a reserva
      // (vale tanto para cache vencido quanto para forceRefresh em voo).
      let inFlight = cimdRefetchInFlight.get(db);
      if (!inFlight) {
        inFlight = new Map();
        cimdRefetchInFlight.set(db, inFlight);
      }
      const running = inFlight.get(clientId);
      if (running) return running;

      const fetchedMs = cached.fetched_at ? Date.parse(cached.fetched_at) : NaN;
      const ageMs = Number.isFinite(fetchedMs) ? nowMs - fetchedMs : Infinity;
      if (!forceRefresh && ageMs < CIMD_CACHE_TTL_MS) {
        return { client: cached, fromCache: true };
      }

      // FROZEN 12.4 (N1): rebusca de client_id já em cache não gasta teto global;
      // respeita só o intervalo de 5 min por client_id e o cache negativo de 5 min.
      // Reserva vencida só vale até fetched_at + 1 h + 24 h.
      const canUseStaleFallback = ageMs <= CIMD_STALE_FALLBACK_MAX_MS;
      const failureBlocked = typeof checkCimdFailure === 'function' && !checkCimdFailure(clientId).allowed;
      const cooldownBlocked = typeof checkCimdRefetch === 'function' && !checkCimdRefetch(clientId).allowed;
      if (failureBlocked || cooldownBlocked) {
        if (canUseStaleFallback) {
          return { client: cached, fromCache: true };
        }
        throw new CimdError('CIMD_STALE_EXPIRED', 'Documento CIMD vencido e indisponível para atualização.');
      }

      if (typeof recordCimdRefetch === 'function') {
        recordCimdRefetch(clientId);
      }

      const refetch = (async () => {
        try {
          const rawDoc = await fetchCimd(clientId);
          const validated = validateCimdDocument(clientId, rawDoc);
          return { client: upsertCimdClient(db, validated, { now: nowMs }), fromCache: false };
        } catch (err) {
          if (typeof recordCimdFailure === 'function') {
            recordCimdFailure(clientId);
          }
          if (canUseStaleFallback) {
            return { client: cached, fromCache: true };
          }
          throw err;
        }
      })();
      inFlight.set(clientId, refetch);
      try {
        return await refetch;
      } finally {
        if (inFlight.get(clientId) === refetch) inFlight.delete(clientId);
      }
    }

    // FROZEN 12.4 (N1): primeira busca de client_id sem linha.
    // Falha recente (5 min) responde erro sem ir à rede e sem gastar baldes.
    if (typeof checkCimdFailure === 'function' && !checkCimdFailure(clientId).allowed) {
      throw new CimdError('CIMD_FETCH_FAILED', 'Busca recente do documento CIMD falhou.');
    }

    const firstFetchLimiter = typeof consumeCimdFirstFetch === 'function'
      ? consumeCimdFirstFetch
      : consumeCimdFetch;
    if (typeof firstFetchLimiter === 'function') {
      const fetchLimit = firstFetchLimiter();
      if (!fetchLimit.allowed) {
        throw new OAuthStoreError(
          429,
          'too_many_requests',
          'Muitas buscas de documentos de IA em pouco tempo. Tente novamente em instantes.',
          { retryAfterSeconds: fetchLimit.retryAfterSeconds },
        );
      }
    }

    try {
      const rawDoc = await fetchCimd(clientId);
      const validated = validateCimdDocument(clientId, rawDoc);
      return { client: upsertCimdClient(db, validated, { now: nowMs }), fromCache: false };
    } catch (err) {
      if (typeof recordCimdFailure === 'function') {
        recordCimdFailure(clientId);
      }
      throw err;
    }
  }

  const client = getClientById(db, clientId);
  if (!client || client.kind !== 'dcr') return { client: null, fromCache: false };
  return { client, fromCache: false };
}

export async function resolveClient(db, clientId, options = {}) {
  const { client } = await resolveClientWithMeta(db, clientId, options);
  return client;
}

function validateOptionalUri(value, fieldName) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > 2048 || HAS_CONTROL_CHAR_RE.test(value)) {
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

function normalizedGrantTypesKey(grantTypes) {
  const list = Array.isArray(grantTypes) && grantTypes.length > 0
    ? grantTypes
    : ['authorization_code', 'refresh_token'];
  return [...new Set(list)].sort().join(',');
}

function buildDcrResponseFromExisting(existing) {
  const createdMs = Date.parse(existing.created_at);
  const issuedAtSeconds = Number.isFinite(createdMs) ? Math.floor(createdMs / 1000) : 0;
  const grantTypes = Array.isArray(existing.metadata?.grant_types) && existing.metadata.grant_types.length > 0
    ? [...existing.metadata.grant_types]
    : ['authorization_code', 'refresh_token'];
  const responseTypes = Array.isArray(existing.metadata?.response_types) && existing.metadata.response_types.length > 0
    ? [...existing.metadata.response_types]
    : ['code'];
  return {
    client_id: existing.client_id,
    client_id_issued_at: issuedAtSeconds,
    client_name: existing.metadata?.client_name ?? existing.name,
    redirect_uris: [...existing.redirect_uris],
    grant_types: grantTypes,
    response_types: responseTypes,
    token_endpoint_auth_method: existing.token_endpoint_auth_method || 'none',
    ...(existing.uri ? { client_uri: existing.uri } : {}),
    ...(existing.logo_uri ? { logo_uri: existing.logo_uri } : {}),
  };
}

export function registerDcrClient(
  db,
  payload,
  {
    now,
    maxUnusedDcrClients = DEFAULT_MAX_UNUSED_DCR_CLIENTS,
    hardMaxDcrClients = DEFAULT_HARD_MAX_DCR_CLIENTS,
    onBeforeCreate,
    visitor = null,
    hardMaxDcrClientsPerVisitor = DEFAULT_HARD_MAX_DCR_CLIENTS_PER_VISITOR,
  } = {},
) {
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
  const displayName = sanitizeClientDisplayName(rawClientName ?? '', FALLBACK_DISPLAY_NAME);
  const storedClientName = rawClientName ?? displayName;
  const redirectUrisJson = JSON.stringify(redirectUris);
  const expectedGrantKey = normalizedGrantTypesKey(grantTypes);

  return db.transaction(() => {
    // FROZEN 11.3: registro público idêntico devolve o cliente existente sem gravar linha nova.
    if (rawAuthMethod === 'none') {
      const candidates = db.prepare(`
        SELECT client_id, kind, name, uri, logo_uri, redirect_uris,
               token_endpoint_auth_method, client_secret_hash, metadata_json,
               fetched_at, created_at, last_used_at
        FROM praxis_oauth_clients
        WHERE kind = 'dcr'
          AND token_endpoint_auth_method = 'none'
          AND redirect_uris = ?
        ORDER BY created_at ASC, rowid ASC
      `).all(redirectUrisJson);

      for (const row of candidates) {
        const existing = hydrateClientRow(row);
        const existingName = existing.metadata?.client_name ?? existing.name;
        const existingGrantKey = normalizedGrantTypesKey(existing.metadata?.grant_types);
        if (
          existing.name === displayName &&
          existingName === storedClientName &&
          existingGrantKey === expectedGrantKey
        ) {
          return {
            client: existing,
            response: buildDcrResponseFromExisting(existing),
            reused: true,
          };
        }
      }
    }

    if (typeof onBeforeCreate === 'function') {
      onBeforeCreate();
    }

    // FROZEN 12.3 (N3): teto duro de 5000 clientes DCR sem concessão criados nas últimas 6 h.
    const sixHoursCutoff = new Date(nowMs - UNUSED_DCR_AGE_MS).toISOString();
    if (Number.isInteger(hardMaxDcrClients) && hardMaxDcrClients >= 0) {
      const recentUngrantedCount = db.prepare(`
        SELECT COUNT(*)
        FROM praxis_oauth_clients c
        WHERE c.kind = 'dcr'
          AND c.created_at >= ?
          AND NOT EXISTS (SELECT 1 FROM praxis_oauth_grants g WHERE g.client_id = c.client_id)
      `).pluck().get(sixHoursCutoff);
      // R2: o 429 duro não barra quem já tem concessão viva com o mesmo retorno (todos os redirect_uris
      // do pedido precisam bater com uma concessão viva de conta real, evitando carona de URI maliciosa).
      const liveGrant = () => {
        const hasUsersTable = Boolean(
          db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'praxis_users'").get(),
        );
        const grantedUris = hasUsersTable
          ? db.prepare(`
              SELECT DISTINCT g.redirect_uri
              FROM praxis_oauth_grants g
              INNER JOIN praxis_users u ON u.id = g.user_id
              WHERE u.is_demo = 0
                AND g.redirect_uri IS NOT NULL
            `).pluck().all()
          : db.prepare(`
              SELECT DISTINCT redirect_uri
              FROM praxis_oauth_grants
              WHERE redirect_uri IS NOT NULL
            `).pluck().all();
        if (grantedUris.length === 0) return false;
        const exact = new Set(grantedUris);
        return redirectUris.every((uri) => exact.has(uri) || grantedUris.some((gUri) => matchRedirectUri(gUri, uri)));
      };
      const heavyVisitor = Number.isInteger(visitor?.recentRegistrations)
        && Number.isInteger(hardMaxDcrClientsPerVisitor)
        && visitor.recentRegistrations >= hardMaxDcrClientsPerVisitor;
      if ((recentUngrantedCount >= hardMaxDcrClients || heavyVisitor) && !liveGrant()) {
        throw new OAuthStoreError(
          429,
          'too_many_requests',
          'Limite de registros atingido. Tente novamente mais tarde.',
          { retryAfterSeconds: DCR_HARD_CAP_RETRY_AFTER_SECONDS },
        );
      }
    }

    const clientId = `pxc_${randomBytes(18).toString('base64url')}`;
    const needsSecret = rawAuthMethod === 'client_secret_post' || rawAuthMethod === 'client_secret_basic';
    const clientSecret = needsSecret ? `pxs_${randomBytes(32).toString('base64url')}` : null;
    const clientSecretHash = clientSecret ? hashToken(clientSecret) : null;

    const storedMetadata = {
      client_name: storedClientName,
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
      redirectUrisJson,
      rawAuthMethod,
      clientSecretHash,
      JSON.stringify(storedMetadata),
      nowIso,
    );

    // FROZEN 12.3 (N3): evicção só apaga clientes DCR criados há mais de 6 h,
    // sem concessão e sem pedido nas últimas 6 h. Se nenhum cumpre, o total passa do teto mole.
    if (Number.isInteger(maxUnusedDcrClients) && maxUnusedDcrClients >= 0) {
      const ungrantedIdleCount = db.prepare(`
        SELECT COUNT(*)
        FROM praxis_oauth_clients c
        WHERE c.kind = 'dcr'
          AND NOT EXISTS (SELECT 1 FROM praxis_oauth_grants g WHERE g.client_id = c.client_id)
          AND NOT EXISTS (
            SELECT 1 FROM praxis_oauth_requests r
            WHERE r.client_id = c.client_id AND r.created_at >= ?
          )
      `).pluck().get(sixHoursCutoff);
      const excess = ungrantedIdleCount - maxUnusedDcrClients;
      if (excess > 0) {
        db.prepare(`
          DELETE FROM praxis_oauth_clients
          WHERE client_id IN (
            SELECT c.client_id
            FROM praxis_oauth_clients c
            WHERE c.kind = 'dcr'
              AND c.created_at < ?
              AND NOT EXISTS (SELECT 1 FROM praxis_oauth_grants g WHERE g.client_id = c.client_id)
              AND NOT EXISTS (
                SELECT 1 FROM praxis_oauth_requests r
                WHERE r.client_id = c.client_id AND r.created_at >= ?
              )
            ORDER BY c.created_at ASC, c.rowid ASC
            LIMIT ?
          )
        `).run(sixHoursCutoff, sixHoursCutoff, excess);
      }
    }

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
      reused: false,
    };
  })();
}

export function touchClientLastUsed(db, clientId, { now } = {}) {
  if (typeof clientId !== 'string' || !clientId) return;
  const nowIso = new Date(resolveNowMs(now)).toISOString();
  db.prepare('UPDATE praxis_oauth_clients SET last_used_at = ? WHERE client_id = ?').run(nowIso, clientId);
}

export function loadUserById(db, userId) {
  if (typeof userId !== 'string' || !userId) return null;
  const row = db.prepare(`
    SELECT id, username, display_name, legacy_owner, is_demo, demo_expires_at,
           terms_version, terms_accepted_at
    FROM praxis_users
    WHERE id = ?
  `).get(userId);
  if (!row) return null;
  return {
    ...row,
    legacy_owner: Boolean(row.legacy_owner),
    is_demo: Boolean(row.is_demo),
  };
}

export function buildRedirectUrl(baseUri, params) {
  const url = new URL(baseUri);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

const PRUNE_INTERVAL_MS = 60 * 60 * 1000;
const PRUNE_GRACE_MS = 24 * 60 * 60 * 1000;
const lastPruneByDb = new WeakMap();

/**
 * Apaga pedidos, códigos e tokens vencidos há mais de 1 dia, no máximo 1x por hora por banco.
 * Só some o que já venceu: um refresh válido (30 dias), mesmo girado, fica para a detecção de reuso.
 * Devolve as contagens apagadas, ou null quando ainda não deu a hora.
 */
export function pruneExpiredOAuthRows(db, { now } = {}) {
  const nowMs = resolveNowMs(now);
  const last = lastPruneByDb.get(db);
  if (last !== undefined && nowMs - last < PRUNE_INTERVAL_MS) return null;
  lastPruneByDb.set(db, nowMs);
  const cutoff = new Date(nowMs - PRUNE_GRACE_MS).toISOString();
  return db.transaction(() => {
    const requests = db.prepare('DELETE FROM praxis_oauth_requests WHERE expires_at < ?').run(cutoff).changes;
    const codes = db.prepare('DELETE FROM praxis_oauth_codes WHERE expires_at < ?').run(cutoff).changes;
    const tokens = db.prepare('DELETE FROM praxis_oauth_tokens WHERE expires_at < ?').run(cutoff).changes;
    const clients = db.prepare(`
      DELETE FROM praxis_oauth_clients
      WHERE NOT EXISTS (SELECT 1 FROM praxis_oauth_grants g WHERE g.client_id = praxis_oauth_clients.client_id)
        AND NOT EXISTS (SELECT 1 FROM praxis_oauth_requests r WHERE r.client_id = praxis_oauth_clients.client_id)
        AND (
          (kind = 'dcr' AND created_at < ?)
          OR (kind = 'cimd' AND COALESCE(fetched_at, created_at) < ?)
        )
    `).run(cutoff, cutoff).changes;
    return { requests, codes, tokens, clients };
  })();
}

function pruneQuietly(db, nowMs) {
  try {
    pruneExpiredOAuthRows(db, { now: nowMs });
  } catch {
    // Limpeza oportunista: uma falha aqui nunca derruba autorização nem troca de token.
  }
}

export function createAuthorizationRequest(
  db,
  {
    clientId,
    redirectUri,
    scope = null,
    state = null,
    codeChallenge,
    resource,
    now,
    maxRequests = DEFAULT_MAX_STORED_REQUESTS,
  },
) {
  const nowMs = resolveNowMs(now);
  pruneQuietly(db, nowMs);
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + REQUEST_TTL_MS).toISOString();
  const id = randomBytes(18).toString('base64url');
  const csrf = randomBytes(24).toString('base64url');

  db.transaction(() => {
    db.prepare(`
      INSERT INTO praxis_oauth_requests (
        id, client_id, user_id, redirect_uri, scope, state,
        code_challenge, resource, csrf, status, created_at, expires_at
      ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
    `).run(
      id,
      clientId,
      redirectUri,
      scope,
      state,
      codeChallenge,
      resource,
      csrf,
      createdAt,
      expiresAt,
    );

    if (Number.isInteger(maxRequests) && maxRequests >= 0) {
      const total = db.prepare('SELECT COUNT(*) FROM praxis_oauth_requests').pluck().get();
      let excess = total - maxRequests;

      // FROZEN 12.2 (N2): ordem de saída ao passar do teto:
      // 1. vencidos;
      // 2. mais antigos sem conta do mesmo client_id do pedido novo;
      // 3. mais antigos sem conta (user_id nulo).
      // Pedido com conta (user_id preenchido) e dentro da validade nunca sai pelo teto.
      // R1 (reteste 2): nos passos 2 e 3 só sai pedido sem conta criado há mais de 3 min; sem nenhum, o total
      // passa do teto por um tempo, como já acontece com os pedidos de conta.
      const graceCutoff = new Date(nowMs - UNOPENED_REQUEST_GRACE_MS).toISOString();
      if (excess > 0) {
        const expiredDeleted = db.prepare(`
          DELETE FROM praxis_oauth_requests
          WHERE id IN (
            SELECT id FROM praxis_oauth_requests
            WHERE expires_at <= ? AND id != ?
            ORDER BY expires_at ASC, created_at ASC, rowid ASC
            LIMIT ?
          )
        `).run(createdAt, id, excess).changes;
        excess -= expiredDeleted;
      }

      if (excess > 0) {
        const sameClientDeleted = db.prepare(`
          DELETE FROM praxis_oauth_requests
          WHERE id IN (
            SELECT id FROM praxis_oauth_requests
            WHERE client_id = ? AND user_id IS NULL AND id != ? AND created_at < ?
            ORDER BY created_at ASC, rowid ASC
            LIMIT ?
          )
        `).run(clientId, id, graceCutoff, excess).changes;
        excess -= sameClientDeleted;
      }

      if (excess > 0) {
        db.prepare(`
          DELETE FROM praxis_oauth_requests
          WHERE id IN (
            SELECT id FROM praxis_oauth_requests
            WHERE user_id IS NULL AND id != ? AND created_at < ?
            ORDER BY created_at ASC, rowid ASC
            LIMIT ?
          )
        `).run(id, graceCutoff, excess);
      }
    }
  })();

  return { id, csrf, created_at: createdAt, expires_at: expiresAt };
}

export function openAuthorizationRequest(db, requestId, user, { now } = {}) {
  const nowMs = resolveNowMs(now);

  return db.transaction(() => {
    const row = db.prepare(`
      SELECT id, client_id, user_id, redirect_uri, scope, state,
             code_challenge, resource, csrf, status, created_at, expires_at
      FROM praxis_oauth_requests
      WHERE id = ?
    `).get(requestId);

    if (!row) {
      throw new OAuthStoreError(404, 'request_not_found', 'Não achamos este pedido de conexão.');
    }
    if (row.user_id !== null && row.user_id !== user.id) {
      throw new OAuthStoreError(404, 'request_not_found', 'Não achamos este pedido de conexão.');
    }
    if (row.status !== 'pending') {
      throw new OAuthStoreError(409, 'request_used', 'Este pedido de conexão já foi usado.');
    }
    const expiresMs = Date.parse(row.expires_at);
    if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
      throw new OAuthStoreError(410, 'request_expired', 'Este pedido de conexão expirou.');
    }

    if (row.user_id === null) {
      const claim = db.prepare(`
        UPDATE praxis_oauth_requests
        SET user_id = ?
        WHERE id = ? AND user_id IS NULL AND status = 'pending'
      `).run(user.id, requestId);

      if (claim.changes === 0) {
        const fresh = db.prepare('SELECT user_id, status FROM praxis_oauth_requests WHERE id = ?').get(requestId);
        if (!fresh || fresh.user_id !== user.id) {
          throw new OAuthStoreError(404, 'request_not_found', 'Não achamos este pedido de conexão.');
        }
        if (fresh.status !== 'pending') {
          throw new OAuthStoreError(409, 'request_used', 'Este pedido de conexão já foi usado.');
        }
      }
    }

    const client = getClientById(db, row.client_id);
    if (!client) {
      throw new OAuthStoreError(404, 'request_not_found', 'Não achamos este pedido de conexão.');
    }

    const redirectInfo = classifyRedirectUri(row.redirect_uri);
    if (!redirectInfo.ok) {
      throw new OAuthStoreError(404, 'request_not_found', 'Não achamos este pedido de conexão.');
    }

    const requestedScopes = typeof row.scope === 'string' && row.scope.trim()
      ? row.scope.trim().split(/\s+/).filter(Boolean)
      : null;

    return {
      client: formatClientForScreen(client, row.redirect_uri),
      redirect: {
        kind: redirectInfo.kind,
        label: redirectInfo.label,
        display: formatRedirectDisplay(row.redirect_uri, redirectInfo),
      },
      requested_scopes: requestedScopes,
      account: {
        display_name: user.display_name || user.username || '',
        is_owner: Boolean(user.legacy_owner),
      },
      csrf: row.csrf,
      expires_at: row.expires_at,
    };
  })();
}

function validateDecisionScopes(scopes, requestedScopeStr, isOwner) {
  if (!Array.isArray(scopes) || scopes.length === 0) {
    throw new OAuthStoreError(400, 'invalid_scope', 'Os escopos informados não são válidos para esta conta.');
  }

  const requestedSet = typeof requestedScopeStr === 'string' && requestedScopeStr.trim()
    ? new Set(requestedScopeStr.trim().split(/\s+/).filter(Boolean))
    : null;

  const unique = [];
  const seen = new Set();
  for (const rawScope of scopes) {
    if (typeof rawScope !== 'string') {
      throw new OAuthStoreError(400, 'invalid_scope', 'Os escopos informados não são válidos para esta conta.');
    }
    const scope = rawScope.trim();
    if (!scope || !SUPPORTED_SCOPE_SET.has(scope)) {
      throw new OAuthStoreError(400, 'invalid_scope', 'Os escopos informados não são válidos para esta conta.');
    }
    if (requestedSet && !requestedSet.has(scope)) {
      throw new OAuthStoreError(400, 'invalid_scope', 'Os escopos informados não são válidos para esta conta.');
    }
    if ((scope === 'governance:read' || scope === 'crm:read') && !isOwner) {
      throw new OAuthStoreError(400, 'invalid_scope', 'Os escopos informados não são válidos para esta conta.');
    }
    if (!seen.has(scope)) {
      seen.add(scope);
      unique.push(scope);
    }
  }

  if (unique.length === 0) {
    throw new OAuthStoreError(400, 'invalid_scope', 'Os escopos informados não são válidos para esta conta.');
  }
  return unique;
}

export function decideAuthorizationRequest(
  db,
  requestId,
  user,
  { approve, scopes, csrfHeader, now } = {},
) {
  if (typeof approve !== 'boolean') {
    throw new OAuthStoreError(400, 'invalid_request', 'Decisão inválida.');
  }
  const nowMs = resolveNowMs(now);
  const nowIso = new Date(nowMs).toISOString();

  return db.transaction(() => {
    const row = db.prepare(`
      SELECT id, client_id, user_id, redirect_uri, scope, state,
             code_challenge, resource, csrf, status, created_at, expires_at
      FROM praxis_oauth_requests
      WHERE id = ?
    `).get(requestId);

    if (!row) {
      throw new OAuthStoreError(404, 'request_not_found', 'Não achamos este pedido de conexão.');
    }
    if (row.user_id !== null && row.user_id !== user.id) {
      throw new OAuthStoreError(404, 'request_not_found', 'Não achamos este pedido de conexão.');
    }
    if (row.status !== 'pending') {
      throw new OAuthStoreError(409, 'request_used', 'Este pedido de conexão já foi usado.');
    }
    const expiresMs = Date.parse(row.expires_at);
    if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
      throw new OAuthStoreError(410, 'request_expired', 'Este pedido de conexão expirou.');
    }
    if (typeof csrfHeader !== 'string' || !constantTimeEqual(csrfHeader, row.csrf)) {
      throw new OAuthStoreError(403, 'csrf_invalid', 'Não foi possível validar o pedido de conexão.');
    }

    if (!approve) {
      const denied = db.prepare(`
        UPDATE praxis_oauth_requests
        SET status = 'denied', user_id = COALESCE(user_id, ?)
        WHERE id = ? AND status = 'pending' AND (user_id IS NULL OR user_id = ?)
      `).run(user.id, requestId, user.id);

      if (denied.changes === 0) {
        throw new OAuthStoreError(409, 'request_used', 'Este pedido de conexão já foi usado.');
      }

      return {
        redirect: buildRedirectUrl(row.redirect_uri, {
          error: 'access_denied',
          ...(row.state ? { state: row.state } : {}),
          iss: publicOrigin(),
        }),
      };
    }

    const grantedScopes = validateDecisionScopes(scopes, row.scope, Boolean(user.legacy_owner));
    const scopeStr = grantedScopes.join(' ');

    const approved = db.prepare(`
      UPDATE praxis_oauth_requests
      SET status = 'approved', user_id = COALESCE(user_id, ?)
      WHERE id = ? AND status = 'pending' AND (user_id IS NULL OR user_id = ?)
    `).run(user.id, requestId, user.id);

    if (approved.changes === 0) {
      throw new OAuthStoreError(409, 'request_used', 'Este pedido de conexão já foi usado.');
    }

    // FROZEN 11.4 (B2), 11.4b, 12.7 (N7) e 12.8: revoga todas as famílias vivas e invalida códigos
    // ainda não trocados antes de emitir o novo código quando o escopo novo não contém o da concessão
    // atual, ou quando o destino exibido muda (exceto mesma entrada KNOWN_AI na porta padrão, ou loopback).
    const existingGrant = db.prepare(
      'SELECT scope, redirect_uri FROM praxis_oauth_grants WHERE user_id = ? AND client_id = ?',
    ).get(user.id, row.client_id);
    if (existingGrant && typeof existingGrant.scope === 'string') {
      const existingScopes = existingGrant.scope.trim().split(/\s+/).filter(Boolean);
      const newScopeSet = new Set(grantedScopes);
      const containsExisting = existingScopes.every((s) => newScopeSet.has(s));
      const sameDestination = isSameApprovalDestination(existingGrant.redirect_uri, row.redirect_uri);
      if (!containsExisting || !sameDestination) {
        revokeUserClient(db, user.id, row.client_id, { now: nowMs });
        db.prepare(`
          UPDATE praxis_oauth_codes
          SET used_at = COALESCE(used_at, ?)
          WHERE user_id = ? AND client_id = ? AND used_at IS NULL
        `).run(nowIso, user.id, row.client_id);
      }
    }

    const code = randomBytes(32).toString('base64url');
    const codeHash = hashToken(code);
    const codeExpiresAt = new Date(nowMs + AUTH_CODE_TTL_MS).toISOString();

    db.prepare(`
      INSERT INTO praxis_oauth_codes (
        code_hash, client_id, user_id, redirect_uri, scope,
        code_challenge, resource, family_id, expires_at, used_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL)
    `).run(
      codeHash,
      row.client_id,
      user.id,
      row.redirect_uri,
      scopeStr,
      row.code_challenge,
      row.resource,
      codeExpiresAt,
    );

    db.prepare(`
      INSERT INTO praxis_oauth_grants (user_id, client_id, scope, redirect_uri, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, client_id) DO UPDATE SET
        scope = excluded.scope,
        redirect_uri = excluded.redirect_uri,
        updated_at = excluded.updated_at
    `).run(user.id, row.client_id, scopeStr, row.redirect_uri, nowIso, nowIso);

    return {
      redirect: buildRedirectUrl(row.redirect_uri, {
        code,
        ...(row.state ? { state: row.state } : {}),
        iss: publicOrigin(),
      }),
    };
  })();
}

function isUserActiveForOAuth(db, userId, nowMs) {
  const user = loadUserById(db, userId);
  if (!user) return false;
  if (user.is_demo) return false;
  if (user.demo_expires_at) {
    const expMs = Date.parse(user.demo_expires_at);
    if (Number.isFinite(expMs) && expMs <= nowMs) return false;
  }
  return isAccountAllowed(user);
}

function buildTokenResponseFromPair(db, pair, scopeStr) {
  const scopes = scopeStr ? scopeStr.split(/\s+/).filter(Boolean) : [];
  const hasOfflineAccess = scopes.includes('offline_access');
  if (!hasOfflineAccess) {
    db.prepare('DELETE FROM praxis_oauth_tokens WHERE token_hash = ?').run(hashToken(pair.refresh_token));
    return {
      access_token: pair.access_token,
      token_type: 'Bearer',
      expires_in: pair.expires_in,
      scope: pair.scope,
    };
  }
  return {
    access_token: pair.access_token,
    token_type: 'Bearer',
    expires_in: pair.expires_in,
    refresh_token: pair.refresh_token,
    scope: pair.scope,
  };
}

function isClientGrantTypeAllowed(client, grantType) {
  const registered = client?.metadata?.grant_types;
  if (!Array.isArray(registered) || registered.length === 0) return true;
  return registered.includes(grantType);
}

export function exchangeAuthorizationCode(
  db,
  { client, code, codeVerifier, redirectUri, resource, now, consumeAccountClientLimit },
) {
  if (!isClientGrantTypeAllowed(client, 'authorization_code')) {
    throw new OAuthStoreError(400, 'unauthorized_client', 'Cliente não autorizado para authorization_code.');
  }
  if (typeof code !== 'string' || !code || code.length > MAX_TOKEN_LENGTH) {
    throw new OAuthStoreError(400, 'invalid_grant', 'Código de autorização inválido.');
  }
  if (typeof redirectUri !== 'string' || !redirectUri) {
    throw new OAuthStoreError(400, 'invalid_request', 'redirect_uri é obrigatório.');
  }
  if (typeof codeVerifier !== 'string' || !codeVerifier) {
    throw new OAuthStoreError(400, 'invalid_request', 'code_verifier é obrigatório.');
  }

  const nowMs = resolveNowMs(now);
  const nowIso = new Date(nowMs).toISOString();
  const targetResource = mcpResource();
  const codeHash = hashToken(code);

  // Retornar objeto em vez de lançar dentro da transação garante que revokeFamily persista no commit.
  const outcome = db.transaction(() => {
    const codeRow = db.prepare(`
      SELECT code_hash, client_id, user_id, redirect_uri, scope,
             code_challenge, resource, family_id, expires_at, used_at
      FROM praxis_oauth_codes
      WHERE code_hash = ?
    `).get(codeHash);

    if (!codeRow) {
      return { ok: false, status: 400, code: 'invalid_grant', description: 'Código de autorização inválido.' };
    }

    if (codeRow.used_at !== null && codeRow.used_at !== undefined) {
      if (codeRow.family_id) {
        revokeFamily(db, codeRow.family_id, { now: nowMs });
      }
      return { ok: false, status: 400, code: 'invalid_grant', description: 'Código de autorização já utilizado.' };
    }

    const expiresMs = Date.parse(codeRow.expires_at);
    if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
      return { ok: false, status: 400, code: 'invalid_grant', description: 'Código de autorização expirado.' };
    }

    if (codeRow.client_id !== client.client_id) {
      return { ok: false, status: 400, code: 'invalid_grant', description: 'Código não pertence a este cliente.' };
    }

    if (codeRow.redirect_uri !== redirectUri) {
      return { ok: false, status: 400, code: 'invalid_grant', description: 'redirect_uri não corresponde ao pedido.' };
    }

    if (!verifyPkceS256(codeVerifier, codeRow.code_challenge)) {
      return { ok: false, status: 400, code: 'invalid_grant', description: 'Falha na verificação PKCE.' };
    }

    if (resource && (resource !== targetResource || resource !== codeRow.resource)) {
      return { ok: false, status: 400, code: 'invalid_target', description: 'Recurso solicitado não corresponde ao servidor MCP.' };
    }
    if (codeRow.resource !== targetResource) {
      return { ok: false, status: 400, code: 'invalid_target', description: 'Recurso do código não corresponde ao servidor MCP.' };
    }

    if (!isUserActiveForOAuth(db, codeRow.user_id, nowMs)) {
      return { ok: false, status: 400, code: 'invalid_grant', description: 'Conta sem permissão para conexão MCP.' };
    }

    if (typeof consumeAccountClientLimit === 'function') {
      const rateLimit = consumeAccountClientLimit(codeRow.user_id, codeRow.client_id);
      if (!rateLimit.allowed) {
        return {
          ok: false,
          status: 429,
          code: 'too_many_requests',
          description: 'Limite de requisições de token atingido. Tente novamente em instantes.',
          retryAfterSeconds: rateLimit.retryAfterSeconds,
        };
      }
    }

    const familyId = randomBytes(16).toString('hex');
    const claimed = db.prepare(`
      UPDATE praxis_oauth_codes
      SET used_at = ?, family_id = ?
      WHERE code_hash = ? AND used_at IS NULL
    `).run(nowIso, familyId, codeHash);

    if (claimed.changes === 0) {
      const fresh = db.prepare('SELECT family_id FROM praxis_oauth_codes WHERE code_hash = ?').get(codeHash);
      if (fresh?.family_id) {
        revokeFamily(db, fresh.family_id, { now: nowMs });
      }
      return { ok: false, status: 400, code: 'invalid_grant', description: 'Código de autorização já utilizado.' };
    }

    const pair = issueTokenPair(db, {
      userId: codeRow.user_id,
      clientId: codeRow.client_id,
      scope: codeRow.scope,
      resource: codeRow.resource,
      familyId,
      now: nowMs,
    });

    touchClientLastUsed(db, client.client_id, { now: nowMs });
    return {
      ok: true,
      response: buildTokenResponseFromPair(db, pair, codeRow.scope),
    };
  })();

  if (!outcome.ok) {
    throw new OAuthStoreError(outcome.status, outcome.code, outcome.description, {
      retryAfterSeconds: outcome.retryAfterSeconds,
    });
  }
  return outcome.response;
}

export function exchangeRefreshToken(
  db,
  { client, refreshToken, scope, resource, now, consumeAccountClientLimit },
) {
  if (!isClientGrantTypeAllowed(client, 'refresh_token')) {
    throw new OAuthStoreError(400, 'unauthorized_client', 'Cliente não autorizado para refresh_token.');
  }
  if (typeof refreshToken !== 'string' || !refreshToken || refreshToken.length > MAX_TOKEN_LENGTH) {
    throw new OAuthStoreError(400, 'invalid_grant', 'Refresh token inválido.');
  }

  const nowMs = resolveNowMs(now);
  const nowIso = new Date(nowMs).toISOString();
  const targetResource = mcpResource();
  const tokenHash = hashToken(refreshToken);
  pruneQuietly(db, nowMs);

  if (resource && resource !== targetResource) {
    throw new OAuthStoreError(400, 'invalid_target', 'Recurso solicitado não corresponde ao servidor MCP.');
  }

  const outcome = db.transaction(() => {
    const row = db.prepare(`
      SELECT token_hash, kind, family_id, client_id, user_id, scope,
             resource, expires_at, rotated_at, revoked_at
      FROM praxis_oauth_tokens
      WHERE token_hash = ?
    `).get(tokenHash);

    if (!row || row.kind !== 'refresh' || row.client_id !== client.client_id) {
      return { ok: false, status: 400, code: 'invalid_grant', description: 'Refresh token inválido.' };
    }

    if (row.revoked_at !== null && row.revoked_at !== undefined) {
      return { ok: false, status: 400, code: 'invalid_grant', description: 'Refresh token revogado.' };
    }

    if (row.rotated_at !== null && row.rotated_at !== undefined) {
      const rotatedMs = Date.parse(row.rotated_at);
      const elapsedMs = nowMs - rotatedMs;
      if (!Number.isFinite(rotatedMs) || elapsedMs > REFRESH_REUSE_GRACE_MS) {
        revokeFamily(db, row.family_id, { now: nowMs });
      }
      return { ok: false, status: 400, code: 'invalid_grant', description: 'Refresh token já rotacionado.' };
    }

    const expiresMs = Date.parse(row.expires_at);
    if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
      return { ok: false, status: 400, code: 'invalid_grant', description: 'Refresh token expirado.' };
    }

    if (row.resource !== targetResource || (resource && resource !== row.resource)) {
      return { ok: false, status: 400, code: 'invalid_target', description: 'Recurso do token não corresponde ao servidor MCP.' };
    }

    if (!isUserActiveForOAuth(db, row.user_id, nowMs)) {
      return { ok: false, status: 400, code: 'invalid_grant', description: 'Conta sem permissão para conexão MCP.' };
    }

    let effectiveScope = row.scope;
    if (typeof scope === 'string' && scope.trim()) {
      const grantedSet = new Set(row.scope.split(/\s+/).filter(Boolean));
      const requested = scope.trim().split(/\s+/).filter(Boolean);
      const unique = [];
      const seen = new Set();
      for (const s of requested) {
        if (!grantedSet.has(s)) {
          return { ok: false, status: 400, code: 'invalid_scope', description: 'Escopo excede a concessão original.' };
        }
        if (!seen.has(s)) {
          seen.add(s);
          unique.push(s);
        }
      }
      effectiveScope = unique.join(' ');
    }

    if (typeof consumeAccountClientLimit === 'function') {
      const rateLimit = consumeAccountClientLimit(row.user_id, row.client_id);
      if (!rateLimit.allowed) {
        return {
          ok: false,
          status: 429,
          code: 'too_many_requests',
          description: 'Limite de requisições de token atingido. Tente novamente em instantes.',
          retryAfterSeconds: rateLimit.retryAfterSeconds,
        };
      }
    }

    const rotated = db.prepare(`
      UPDATE praxis_oauth_tokens
      SET rotated_at = ?, last_used_at = ?
      WHERE token_hash = ? AND rotated_at IS NULL AND revoked_at IS NULL
    `).run(nowIso, nowIso, tokenHash);

    if (rotated.changes === 0) {
      return { ok: false, status: 400, code: 'invalid_grant', description: 'Refresh token já rotacionado.' };
    }

    const pair = issueTokenPair(db, {
      userId: row.user_id,
      clientId: row.client_id,
      scope: effectiveScope,
      resource: row.resource,
      familyId: row.family_id,
      now: nowMs,
    });

    touchClientLastUsed(db, client.client_id, { now: nowMs });
    return {
      ok: true,
      response: buildTokenResponseFromPair(db, pair, effectiveScope),
    };
  })();

  if (!outcome.ok) {
    throw new OAuthStoreError(outcome.status, outcome.code, outcome.description, {
      retryAfterSeconds: outcome.retryAfterSeconds,
    });
  }
  return outcome.response;
}

export function revokeTokenByValue(db, token, { expectedClientId = null, now } = {}) {
  if (typeof token !== 'string' || !token || token.length > MAX_TOKEN_LENGTH) {
    return 0;
  }
  const tokenHash = hashToken(token);
  const row = db.prepare(`
    SELECT family_id, client_id
    FROM praxis_oauth_tokens
    WHERE token_hash = ?
  `).get(tokenHash);

  if (!row) return 0;
  if (expectedClientId && row.client_id !== expectedClientId) {
    return 0;
  }
  return revokeFamily(db, row.family_id, { now: resolveNowMs(now) });
}

export function listUserConnections(db, userId) {
  const rows = db.prepare(`
    SELECT
      g.client_id,
      g.scope,
      g.redirect_uri,
      g.created_at,
      c.name AS client_name,
      c.kind AS client_kind,
      (
        SELECT MAX(t.last_used_at)
        FROM praxis_oauth_tokens t
        WHERE t.user_id = g.user_id
          AND t.client_id = g.client_id
          AND t.created_at >= g.created_at
      ) AS last_used_at
    FROM praxis_oauth_grants g
    LEFT JOIN praxis_oauth_clients c ON c.client_id = g.client_id
    WHERE g.user_id = ?
    ORDER BY g.created_at DESC, g.client_id ASC
  `).all(userId);

  return rows.map((row) => {
    const clientKind = row.client_kind || (isCimdClientId(row.client_id) ? 'cimd' : 'dcr');
    const screen = formatClientForScreen(
      {
        client_id: row.client_id,
        kind: clientKind,
        name: row.client_name,
      },
      row.redirect_uri,
    );
    return {
      client_id: row.client_id,
      name: screen.name,
      host: screen.client_id_host,
      verified: screen.verified,
      destination: formatConnectionDestination(row.redirect_uri),
      scopes: typeof row.scope === 'string' && row.scope.trim()
        ? row.scope.trim().split(/\s+/).filter(Boolean)
        : [],
      created_at: row.created_at,
      last_used_at: row.last_used_at ?? null,
    };
  });
}

export function disconnectUserClient(db, userId, clientId, { now } = {}) {
  const nowMs = resolveNowMs(now);
  const nowIso = new Date(nowMs).toISOString();

  return db.transaction(() => {
    db.prepare('DELETE FROM praxis_oauth_grants WHERE user_id = ? AND client_id = ?').run(userId, clientId);
    const revokedTokens = revokeUserClient(db, userId, clientId, { now: nowMs });
    db.prepare(`
      UPDATE praxis_oauth_codes
      SET used_at = COALESCE(used_at, ?)
      WHERE user_id = ? AND client_id = ? AND used_at IS NULL
    `).run(nowIso, userId, clientId);
    db.prepare(`
      UPDATE praxis_oauth_requests
      SET status = 'denied'
      WHERE user_id = ? AND client_id = ? AND status = 'pending'
    `).run(userId, clientId);
    return { ok: true, revoked_tokens: revokedTokens };
  })();
}

const MCP_TOOL_ACTION_LABELS = Object.freeze({
  'praxis.today.summary': 'leu o resumo do seu dia',
  'praxis.tasks.list': 'leu suas tarefas',
  'praxis.tasks.create': 'criou uma tarefa',
  'praxis.tasks.update': 'editou uma tarefa',
  'praxis.tasks.set_status': 'atualizou uma tarefa',
  'praxis.tasks.archive': 'arquivou uma tarefa',
  'praxis.habits.list': 'leu seus hábitos',
  'praxis.habits.create': 'criou um hábito',
  'praxis.habits.log': 'marcou um hábito',
  'praxis.agenda.read': 'leu sua agenda',
  'praxis.focus.summary': 'leu seu foco',
  'praxis.focus.log': 'registrou uma sessão de foco',
  'praxis.goals.list': 'leu suas metas',
  'praxis.goals.create': 'criou uma meta',
  'praxis.goals.update': 'atualizou uma meta',
  'praxis.projects.list': 'leu suas frentes',
  'praxis.ideas.list': 'leu suas ideias',
  'praxis.ideas.add': 'adicionou uma ideia',
  'praxis.captures.add_text': 'guardou uma captura',
  'praxis.purchases.list': 'leu sua lista de compras',
  'praxis.purchases.add': 'adicionou um item de compra',
  'praxis.purchases.mark_bought': 'atualizou um item de compra',
  'praxis.review.summary': 'leu sua revisão',
  'praxis.finance.overview': 'leu suas finanças',
  'praxis.finance.month': 'leu suas finanças do mês',
  'praxis.finance.transactions.create': 'registrou um lançamento financeiro',
  'praxis.business.overview': 'leu seus negócios',
  'praxis.business.clients.list': 'leu seus clientes',
  'praxis.business.deals.list': 'leu seus negócios',
  'praxis.business.events.create': 'registrou uma nota nos seus negócios',
  'praxis.content.list': 'leu seu quadro de conteúdo',
  'praxis.content.create': 'criou uma peça de conteúdo',
  'praxis.content.move': 'moveu uma peça de conteúdo',
  'praxis.crm.radar': 'leu seu radar comercial',
  'praxis.governance.status': 'leu a governança da conta',
});

export function describeMcpToolAction(toolName) {
  if (typeof toolName !== 'string') return 'usou sua conta';
  return MCP_TOOL_ACTION_LABELS[toolName.trim()] || 'usou sua conta';
}

export function getLastMcpAuditForUser(db, userId) {
  if (!db || !userId) return null;
  const row = db.prepare(`
    SELECT a.ts, a.client_id, a.tool, c.name AS client_name
    FROM praxis_mcp_audit a
    LEFT JOIN praxis_oauth_clients c ON c.client_id = a.client_id
    WHERE a.user_id = ? AND a.status = 'ok' AND a.tool IS NOT NULL
    ORDER BY a.ts DESC, a.rowid DESC
    LIMIT 1
  `).get(userId);
  if (!row) return null;
  return {
    tool: row.tool,
    action_label: describeMcpToolAction(row.tool),
    client_id: row.client_id ?? null,
    client_name: row.client_name ? sanitizeClientDisplayName(row.client_name, FALLBACK_DISPLAY_NAME) : null,
    ts: row.ts,
  };
}



