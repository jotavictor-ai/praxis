/**
 * Verificação do ID token do Firebase Auth (FROZEN 4, 12.1 e 12.7). Só precisa do id do projeto,
 * que é público: nenhuma conta de serviço, nenhum segredo, nada de firebase-admin.
 *
 * - Produção: JWT RS256 com kid presente nas chaves públicas do Google (securetoken). Chaves em
 *   cache pelo max-age; kid desconhecido dispara no máximo uma nova busca a cada 30 s; falha de rede
 *   é 503 firebase_unavailable e nunca aceita o token.
 * - Emulador: só com PRAXIS_FIREBASE_AUTH_EMULATOR válido (host loopback exato + projeto demo- +
 *   PRAXIS_ENV_ONLY=1 ou NODE_TEST_CONTEXT). Aceita o token sem assinatura (alg none) do emulador,
 *   com os mesmos claims.
 * - Claims: aud = projeto, iss = securetoken/<projeto>, exp > agora, iat e auth_time no máximo 60 s
 *   no futuro, sub texto de 1 a 128, sign_in_provider google.com ou password, email_verified true.
 */
import { decodeProtectedHeader, importJWK, jwtVerify } from 'jose';

export const GOOGLE_JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const ALLOWED_PROVIDERS = new Set(['google.com', 'password']);
const CLOCK_SKEW_SECONDS = 60;
const MAX_TOKEN_LENGTH = 4096;
const DEFAULT_REFETCH_COOLDOWN_MS = 30_000;
const DEFAULT_KEYS_MAX_AGE_SECONDS = 3600;
// Regras de id de projeto do Google Cloud: 6 a 30, minúsculas, dígitos e hífen, começa com letra.
const PROJECT_ID_PATTERN = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const EMULATOR_HOST_PATTERN = /^(?:127\.0\.0\.1|localhost):\d{1,5}$/;

export class FirebaseTokenError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'FirebaseTokenError';
    this.status = status;
    this.code = code;
  }
}

const invalid = () => new FirebaseTokenError(401, 'invalid_token', 'Não foi possível confirmar o login. Tente entrar de novo.');
const unavailable = () => new FirebaseTokenError(503, 'firebase_unavailable', 'O login com Google está indisponível agora. Tente em instantes.');

/**
 * Lê a configuração só do ambiente. Qualquer valor ausente ou inválido desliga a função (mode 'off'),
 * nunca abre. O modo emulador recusado vira log de erro.
 * @returns {{ mode: 'off'|'emulator'|'google', projectId: string|null, apiKey: string|null, authDomain: string|null, emulatorHost: string|null }}
 */
export function resolveFirebaseConfig(env = process.env, { log = console } = {}) {
  const off = { mode: 'off', projectId: null, apiKey: null, authDomain: null, emulatorHost: null };
  const projectId = typeof env.PRAXIS_FIREBASE_PROJECT_ID === 'string' ? env.PRAXIS_FIREBASE_PROJECT_ID.trim() : '';
  if (!projectId) return off;
  if (!PROJECT_ID_PATTERN.test(projectId)) {
    log.error('[firebase] PRAXIS_FIREBASE_PROJECT_ID inválido: login Firebase desligado.');
    return off;
  }
  const apiKey = typeof env.PRAXIS_FIREBASE_API_KEY === 'string' && env.PRAXIS_FIREBASE_API_KEY.trim()
    ? env.PRAXIS_FIREBASE_API_KEY.trim() : null;
  const authDomain = typeof env.PRAXIS_FIREBASE_AUTH_DOMAIN === 'string' && env.PRAXIS_FIREBASE_AUTH_DOMAIN.trim()
    ? env.PRAXIS_FIREBASE_AUTH_DOMAIN.trim() : `${projectId}.firebaseapp.com`;
  const emulatorRaw = env.PRAXIS_FIREBASE_AUTH_EMULATOR;
  if (emulatorRaw === undefined || emulatorRaw === '') {
    return { mode: 'google', projectId, apiKey, authDomain, emulatorHost: null };
  }
  const envOnly = env.PRAXIS_ENV_ONLY === '1' || Boolean(env.NODE_TEST_CONTEXT);
  const hostOk = typeof emulatorRaw === 'string' && EMULATOR_HOST_PATTERN.test(emulatorRaw);
  const projectOk = projectId.startsWith('demo-');
  if (!envOnly || !hostOk || !projectOk) {
    log.error('[firebase] PRAXIS_FIREBASE_AUTH_EMULATOR recusado (exige PRAXIS_ENV_ONLY=1, host 127.0.0.1:<porta> ou localhost:<porta> e projeto demo-): login Firebase desligado.');
    return off;
  }
  return { mode: 'emulator', projectId, apiKey, authDomain, emulatorHost: emulatorRaw };
}

/** O que vai para a tela em /api/auth/config (null quando desligado). */
export function publicFirebaseConfig(config) {
  if (!config || config.mode === 'off') return null;
  const result = { apiKey: config.apiKey, authDomain: config.authDomain, projectId: config.projectId };
  if (config.mode === 'emulator') result.emulatorHost = config.emulatorHost;
  return result;
}

function maxAgeFromCacheControl(header) {
  const match = /max-age=(\d+)/i.exec(String(header || ''));
  return match ? Number(match[1]) : DEFAULT_KEYS_MAX_AGE_SECONDS;
}

/** Busca padrão das chaves públicas do Google (só em produção; os testes injetam a sua). */
export async function fetchGoogleJwks({ fetchImpl = fetch } = {}) {
  const response = await fetchImpl(GOOGLE_JWKS_URL, { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = await response.json();
  if (!Array.isArray(body?.keys)) throw new Error('JWKS sem keys');
  return { keys: body.keys, maxAgeSeconds: maxAgeFromCacheControl(response.headers.get('cache-control')) };
}

function validateClaims(payload, { projectId, nowSeconds }) {
  if (!payload || typeof payload !== 'object') throw invalid();
  if (payload.aud !== projectId) throw invalid();
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw invalid();
  if (typeof payload.exp !== 'number' || !(payload.exp > nowSeconds)) throw invalid();
  if (typeof payload.iat !== 'number' || payload.iat > nowSeconds + CLOCK_SKEW_SECONDS) throw invalid();
  if (typeof payload.auth_time !== 'number' || payload.auth_time > nowSeconds + CLOCK_SKEW_SECONDS) throw invalid();
  if (typeof payload.sub !== 'string' || payload.sub.length < 1 || payload.sub.length > 128) throw invalid();
  const provider = payload.firebase?.sign_in_provider;
  if (!ALLOWED_PROVIDERS.has(provider)) {
    throw new FirebaseTokenError(403, 'provider_not_allowed', 'Use o Google ou e-mail e senha para entrar.');
  }
  if (payload.email_verified !== true) {
    throw new FirebaseTokenError(403, 'email_unverified', 'Confirme seu e-mail antes de entrar.');
  }
  return {
    sub: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : null,
    emailVerified: true,
    signInProvider: provider,
    authTime: payload.auth_time,
    iat: payload.iat,
    name: typeof payload.name === 'string' ? payload.name : null,
  };
}

function decodeEmulatorToken(token) {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[2] !== '') throw invalid();
  let header;
  let payload;
  try {
    header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    throw invalid();
  }
  if (header?.alg !== 'none') throw invalid();
  return payload;
}

/**
 * @param {object} options
 * @param {ReturnType<typeof resolveFirebaseConfig>} options.config
 * @param {() => Promise<{ keys: object[], maxAgeSeconds?: number }>} [options.fetchKeys] JWKS injetável
 * @param {() => number} [options.now] relógio em ms
 */
export function createFirebaseTokenVerifier({
  config,
  fetchKeys = () => fetchGoogleJwks(),
  now = () => Date.now(),
  refetchCooldownMs = DEFAULT_REFETCH_COOLDOWN_MS,
} = {}) {
  let cache = null; // { byKid: Map, expiresAt }
  let lastFetchAt = null;
  let inflight = null;

  async function refresh() {
    if (!inflight) {
      lastFetchAt = now();
      inflight = (async () => {
        try {
          const { keys, maxAgeSeconds = DEFAULT_KEYS_MAX_AGE_SECONDS } = await fetchKeys();
          const byKid = new Map();
          for (const jwk of keys) if (jwk && typeof jwk.kid === 'string') byKid.set(jwk.kid, jwk);
          cache = { byKid, expiresAt: now() + Math.max(0, Number(maxAgeSeconds) || 0) * 1000 };
        } finally {
          inflight = null;
        }
      })();
    }
    return inflight;
  }

  async function keyFor(kid) {
    const fresh = cache && cache.expiresAt > now();
    if (!fresh) {
      if (inflight) await inflight.catch(() => {});
      if (!cache || cache.expiresAt <= now()) {
        try { await refresh(); } catch { throw unavailable(); }
      }
    } else if (!cache.byKid.has(kid)) {
      // Kid desconhecido com cache válido: no máximo uma busca nova a cada 30 s.
      if (inflight) await inflight.catch(() => {});
      else if (lastFetchAt === null || now() - lastFetchAt >= refetchCooldownMs) {
        try { await refresh(); } catch { throw unavailable(); }
      }
    }
    const jwk = cache?.byKid.get(kid);
    if (!jwk) throw invalid();
    try {
      return await importJWK({ ...jwk, alg: 'RS256' }, 'RS256');
    } catch {
      throw invalid();
    }
  }

  async function verify(idToken) {
    if (!config || config.mode === 'off') {
      throw new FirebaseTokenError(503, 'firebase_disabled', 'O login com Google não está ligado neste servidor.');
    }
    if (typeof idToken !== 'string' || !idToken || idToken.length > MAX_TOKEN_LENGTH) throw invalid();
    const nowMs = now();
    const nowSeconds = Math.floor(nowMs / 1000);

    if (config.mode === 'emulator') {
      return validateClaims(decodeEmulatorToken(idToken), { projectId: config.projectId, nowSeconds });
    }

    let header;
    try {
      header = decodeProtectedHeader(idToken);
    } catch {
      throw invalid();
    }
    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) throw invalid();
    const key = await keyFor(header.kid);
    let payload;
    try {
      ({ payload } = await jwtVerify(idToken, key, {
        algorithms: ['RS256'],
        audience: config.projectId,
        issuer: `https://securetoken.google.com/${config.projectId}`,
        currentDate: new Date(nowMs),
      }));
    } catch {
      throw invalid();
    }
    return validateClaims(payload, { projectId: config.projectId, nowSeconds });
  }

  return { verify };
}
