/**
 * Praxis session auth — browser cookie + Bearer FORJA_API_KEY for automation.
 */
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import bcrypt from 'bcryptjs';
import { isAccountAllowed, mcpEnabled } from './lib/oauth/config.js';
import { signupMode, TERMS_VERSION, termsStatus } from './lib/legal.js';
import { publicFirebaseConfig } from './lib/firebaseToken.js';
import { createLoginLimiter } from './lib/loginLimits.js';
import { clientKeyFromRequest } from './lib/portaLimits.js';
import { initBillingSchema } from './lib/billing/schema.js';
import { buildPreferences, readPreferences } from './lib/onboardingPreferences.js';
import { resolveAccess, summarizeAccess } from './lib/entitlements.js';
import { graceDaysFrom, planEnforcementEnabled } from './lib/billing/config.js';

export const SESSION_COOKIE = 'praxis_sid';
/** Aparelho conhecido (FROZEN 12.5): cookie aleatório, só o hash no banco, 180 dias. */
export const DEVICE_COOKIE = 'praxis_dev';
const DEVICE_DAYS = 180;
/** Dono dos dados que já existiam antes das contas: o banco de sempre é dele. */
export const LEGACY_OWNER = 'legacy';
const DEFAULT_USERNAME = 'jota';
const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{1,31}$/;

/** Chave que escolhe o banco da pessoa. Sai do usuário que o servidor verificou, nunca do cliente. */
export function ownerKeyOf(user) {
  if (!user) return null;
  return user.legacy_owner ? LEGACY_OWNER : (user.user_id || user.id || null);
}

export function normalizeUsername(value) {
  const name = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return USERNAME_PATTERN.test(name) ? name : '';
}
export const SESSION_DAYS = 30;
/** Teto de validade das sessões antigas convertidas para hash (FROZEN 12.9). */
const MIGRATED_SESSION_MAX_MS = 7 * 24 * 60 * 60 * 1000;

/** O banco guarda só isto do cookie de sessão (B1): SHA-256 hex do token. */
export function hashSessionToken(token) {
  return createHash('sha256').update(String(token)).digest('hex');
}
const FIRST_STEPS_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
const ONBOARDING_ACTIONS = new Set(['complete', 'skip', 'dismiss_first_steps', 'save_preferences']);
const VALID_ONBOARDING_STATUSES = new Set(['legacy', 'pending', 'done', 'demo']);

export function isVisitorDemoUser(user) {
  return Boolean(user && Boolean(user.is_demo) && !user.legacy_owner && user.demo_expires_at);
}

export function buildOnboardingPayload(user, now = Date.now()) {
  const rawStatus = user?.onboarding_status;
  const status = VALID_ONBOARDING_STATUSES.has(rawStatus) ? rawStatus : 'legacy';
  let firstSteps = 'hidden';
  if (status === 'done' && !user?.first_steps_dismissed_at && user?.onboarding_completed_at) {
    const completedMs = Date.parse(user.onboarding_completed_at);
    if (Number.isFinite(completedMs) && now - completedMs < FIRST_STEPS_WINDOW_MS) {
      firstSteps = 'show';
    }
  }
  return { status, first_steps: firstSteps };
}

export function serializeAuthUser(user, now = Date.now()) {
  const isDemo = Boolean(user.is_demo);
  const serialized = {
    id: user.user_id || user.id,
    username: user.username,
    display_name: user.display_name,
    legacy_owner: Boolean(user.legacy_owner),
    is_demo: isDemo,
    is_founder: !isDemo && Boolean(user.is_founder),
    // A conta pode conectar a própria IA: PRAXIS_MCP ligada e conta liberada em PRAXIS_MCP_ACCOUNTS.
    // A tela usa isso para nem chamar /api/oauth/* quando não pode (sem 404/403 no console).
    mcp_enabled: !isDemo && mcpEnabled() && isAccountAllowed({ ...user, id: user.user_id || user.id }),
    onboarding: buildOnboardingPayload(user, now),
  };
  if (isDemo) {
    serialized.demo_expires_at = user.demo_expires_at ?? null;
  }
  return serialized;
}

export function isWebAuthEnabled() {
  const raw = String(process.env.PRAXIS_WEB_AUTH ?? '1').toLowerCase();
  return !['0', 'false', 'no', 'off'].includes(raw);
}

function loadAppPassword() {
  return (
    process.env.PRAXIS_APP_PASSWORD ||
    process.env.FORJA_APP_PASSWORD ||
    ''
  ).trim();
}

export function initAuthSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS praxis_users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      display_name TEXT DEFAULT '',
      created_date TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS praxis_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      created_date TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES praxis_users(id)
    );

    CREATE INDEX IF NOT EXISTS idx_praxis_sessions_token ON praxis_sessions(token);
    CREATE INDEX IF NOT EXISTS idx_praxis_sessions_expires ON praxis_sessions(expires_at);
  `);
  const columns = db.prepare('PRAGMA table_info(praxis_users)').all().map((column) => column.name);
  if (!columns.includes('legacy_owner')) {
    db.exec('ALTER TABLE praxis_users ADD COLUMN legacy_owner INTEGER NOT NULL DEFAULT 0');
  }
  if (!columns.includes('is_demo')) {
    db.exec('ALTER TABLE praxis_users ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0');
  }
  if (!columns.includes('onboarding_status')) {
    db.exec("ALTER TABLE praxis_users ADD COLUMN onboarding_status TEXT NOT NULL DEFAULT 'legacy'");
  }
  if (!columns.includes('onboarding_completed_at')) {
    db.exec('ALTER TABLE praxis_users ADD COLUMN onboarding_completed_at TEXT');
  }
  if (!columns.includes('first_steps_dismissed_at')) {
    db.exec('ALTER TABLE praxis_users ADD COLUMN first_steps_dismissed_at TEXT');
  }
  if (!columns.includes('demo_expires_at')) {
    db.exec('ALTER TABLE praxis_users ADD COLUMN demo_expires_at TEXT');
  }
  // Fase 1: aceite dos termos no servidor e contas sem senha conhecida (criadas pelo Firebase).
  if (!columns.includes('terms_version')) {
    db.exec('ALTER TABLE praxis_users ADD COLUMN terms_version TEXT');
  }
  if (!columns.includes('terms_accepted_at')) {
    db.exec('ALTER TABLE praxis_users ADD COLUMN terms_accepted_at TEXT');
  }
  if (!columns.includes('password_login')) {
    db.exec('ALTER TABLE praxis_users ADD COLUMN password_login INTEGER NOT NULL DEFAULT 1');
  }
  migrateSessionTokensToHash(db);
  // Quem já usava a Praxis antes das contas segue dono do banco de sempre.
  db.prepare(`
    UPDATE praxis_users SET legacy_owner = 1
    WHERE username = ? AND NOT EXISTS (SELECT 1 FROM praxis_users WHERE legacy_owner = 1)
  `).run(DEFAULT_USERNAME);

  db.exec(`
    CREATE TABLE IF NOT EXISTS praxis_invites (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      name_hint TEXT DEFAULT '',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      used_by TEXT,
      revoked_at TEXT,
      request_id TEXT,
      is_founder INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_praxis_invites_created_at ON praxis_invites(created_at);
    CREATE INDEX IF NOT EXISTS idx_praxis_invites_request_id ON praxis_invites(request_id);

    CREATE TABLE IF NOT EXISTS praxis_access_requests (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      contact TEXT NOT NULL,
      contact_key TEXT NOT NULL,
      interests TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'new',
      invite_id TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_praxis_access_requests_contact_key
      ON praxis_access_requests(contact_key, status, created_at);
    CREATE INDEX IF NOT EXISTS idx_praxis_access_requests_status_created
      ON praxis_access_requests(status, created_at);

    -- Identidade Firebase ligada a uma conta. Nunca acha conta por e-mail: só por (provider, subject).
    CREATE TABLE IF NOT EXISTS praxis_identities (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL CHECK (provider IN ('firebase')),
      subject TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES praxis_users(id),
      email_hint TEXT,
      email_verified INTEGER NOT NULL DEFAULT 0,
      sign_in_provider TEXT,
      created_at TEXT NOT NULL,
      last_login_at TEXT,
      UNIQUE (provider, subject),
      UNIQUE (user_id, provider)
    );
    CREATE INDEX IF NOT EXISTS idx_praxis_identities_user ON praxis_identities(user_id);

    -- Recibo de exclusão de conta, sem dado pessoal: só o sha256 do id.
    CREATE TABLE IF NOT EXISTS praxis_account_deletions (
      id TEXT PRIMARY KEY,
      account_hash TEXT NOT NULL,
      deleted_at TEXT NOT NULL,
      files_removed INTEGER NOT NULL,
      backups_removed INTEGER NOT NULL,
      backup_policy TEXT NOT NULL
    );
    -- FROZEN 12.5: aparelho onde a conta já entrou com a senha certa. Só o hash do cookie praxis_dev.
    CREATE TABLE IF NOT EXISTS praxis_devices (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES praxis_users(id),
      token_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_praxis_devices_user ON praxis_devices(user_id);
    -- FROZEN 12.4: purga de arquivos que ainda não pegou a trava do backup. Só o id e quando entrou.
    CREATE TABLE IF NOT EXISTS praxis_pending_purges (
      id TEXT PRIMARY KEY,
      queued_at TEXT NOT NULL
    );
  `);
  // Fase F (Unidade 4): coluna aditiva is_founder em praxis_invites para convites Founders.
  const inviteColumns = new Set(db.prepare('PRAGMA table_info(praxis_invites)').all().map((column) => column.name));
  if (!inviteColumns.has('is_founder')) {
    db.exec('ALTER TABLE praxis_invites ADD COLUMN is_founder INTEGER NOT NULL DEFAULT 0');
  }
  // Fases 2 e 3 do Launch Foundation: plano, cobrança e preferências do onboarding (só acrescenta).
  initBillingSchema(db);
}

/**
 * B1: troca o valor do cookie guardado em `token` pelo hash em `token_hash`. Idempotente: só toca
 * linhas ainda sem hash. A coluna `token` passa a guardar 'h:' || id (continua NOT NULL UNIQUE) e a
 * validade das linhas convertidas cai para no máximo 7 dias. O cookie antigo segue valendo.
 */
function migrateSessionTokensToHash(db) {
  const sessionColumns = db.prepare('PRAGMA table_info(praxis_sessions)').all().map((column) => column.name);
  if (!sessionColumns.includes('token_hash')) {
    db.exec('ALTER TABLE praxis_sessions ADD COLUMN token_hash TEXT');
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_praxis_sessions_token_hash ON praxis_sessions(token_hash)');
  const pending = db.prepare(
    "SELECT id, token FROM praxis_sessions WHERE token_hash IS NULL AND substr(token, 1, 2) <> 'h:'",
  ).all();
  if (!pending.length) return;
  const cap = new Date(Date.now() + MIGRATED_SESSION_MAX_MS).toISOString();
  const convert = db.prepare(`
    UPDATE praxis_sessions
    SET token_hash = ?, token = 'h:' || id,
        expires_at = CASE WHEN datetime(expires_at) > datetime(?) THEN ? ELSE expires_at END
    WHERE id = ? AND token_hash IS NULL
  `);
  db.transaction(() => {
    for (const row of pending) convert.run(hashSessionToken(row.token), cap, cap, row.id);
  })();
}

/** Cria uma conta do beta. Os dados dela nascem vazios, em banco próprio, no primeiro acesso. */
export function createUser(db, { username, password, displayName = '', isDemo = false }) {
  const name = normalizeUsername(username);
  if (!name) throw new Error('usuário inválido: use de 2 a 32 letras minúsculas, números, ponto, hífen ou sublinhado');
  const secret = typeof password === 'string' ? password.trim() : '';
  if (secret.length < 10) throw new Error('senha curta: use pelo menos 10 caracteres');
  if (db.prepare('SELECT 1 FROM praxis_users WHERE lower(username) = ?').get(name)) {
    throw new Error('já existe uma conta com esse usuário');
  }
  const id = randomBytes(16).toString('hex');
  const demoFlag = isDemo ? 1 : 0;
  db.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, 0, ?)'
  ).run(id, name, bcrypt.hashSync(secret, 12), String(displayName || name).slice(0, 80), demoFlag);
  return { id, username: name, is_demo: Boolean(demoFlag) };
}

export function ensureDefaultUser(db) {
  const password = loadAppPassword();
  if (!password) {
    console.warn('[praxis-auth] PRAXIS_APP_PASSWORD not set — browser login disabled until configured');
    return;
  }
  const existing = db.prepare('SELECT id, password_hash FROM praxis_users WHERE username = ?').get(DEFAULT_USERNAME);
  const hash = bcrypt.hashSync(password, 12);
  if (!existing) {
    const hasLegacyOwner = Boolean(db.prepare('SELECT 1 FROM praxis_users WHERE legacy_owner = 1').get());
    db.prepare(
      'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner) VALUES (?, ?, ?, ?, ?)'
    ).run(randomBytes(16).toString('hex'), DEFAULT_USERNAME, hash, 'João Victor', hasLegacyOwner ? 0 : 1);
    console.log('[praxis-auth] Default user "jota" created from env password');
    return;
  }
  if (!bcrypt.compareSync(password, existing.password_hash)) {
    db.transaction(() => {
      db.prepare('UPDATE praxis_users SET password_hash = ? WHERE id = ?').run(hash, existing.id);
      db.prepare('DELETE FROM praxis_sessions WHERE user_id = ?').run(existing.id);
    })();
    console.log('[praxis-auth] Password hash updated from env');
  }
}

function sessionToken(req) {
  return cookieValue(req, SESSION_COOKIE);
}

function cookieValue(req, name) {
  const header = req.headers.cookie || '';
  let token;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1 || part.slice(0, idx).trim() !== name) continue;
    try {
      token = decodeURIComponent(part.slice(idx + 1).trim());
    } catch {
      token = undefined;
    }
  }
  return token;
}

function safeEqual(a, b) {
  if (!a || !b) return false;
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

export function getSessionFromRequest(db, req) {
  const token = sessionToken(req);
  if (!token) return null;
  const row = db.prepare(`
    SELECT s.id AS session_id, s.user_id, s.expires_at,
           u.username, u.display_name, u.legacy_owner, u.is_demo, u.is_founder,
           u.onboarding_status, u.onboarding_completed_at, u.first_steps_dismissed_at, u.demo_expires_at,
           u.terms_version, u.terms_accepted_at, u.password_login
    FROM praxis_sessions s
    JOIN praxis_users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND datetime(s.expires_at) > datetime('now')
  `).get(hashSessionToken(token));
  if (!row) return null;
  // Conta demo e titular legado ao mesmo tempo abriria o banco e a agenda do titular: recusada.
  if (row.legacy_owner && row.is_demo) return null;
  if (row.is_demo && row.demo_expires_at) {
    const expiresMs = Date.parse(row.demo_expires_at);
    if (Number.isFinite(expiresMs) && expiresMs <= Date.now()) return null;
  }
  return { ...row, legacy_owner: Boolean(row.legacy_owner), is_demo: Boolean(row.is_demo), is_founder: !row.is_demo && Boolean(row.is_founder) };
}

/**
 * Por que a sessão foi recusada. Só para o registro e para o cliente explicar o que houve.
 * "sessao_desconhecida" cobre revogada, apagada (o login limpa as vencidas) ou de outro ambiente.
 */
export function describeSessionFailure(db, req) {
  const token = sessionToken(req);
  if (!token) return 'sem_cookie';
  const row = db.prepare(`
    SELECT s.expires_at, u.legacy_owner, u.is_demo FROM praxis_sessions s
    LEFT JOIN praxis_users u ON u.id = s.user_id WHERE s.token_hash = ?
  `).get(hashSessionToken(token));
  if (!row) return 'sessao_desconhecida';
  if (row.legacy_owner && row.is_demo) return 'conta_inconsistente';
  return 'sessao_expirada';
}

/** 12.4 (QA r1 Q5): conta sendo apagada não abre nem usa sessão nas rotas antes do middleware. */
const DELETING_ACCOUNT = { error: 'Unauthorized', code: 'auth_required', reason: 'conta_apagando' };
function rejectDeleting(res) {
  res.locals.authFailure = 'conta_apagando';
  res.set('Cache-Control', 'no-store');
  return res.status(401).json(DELETING_ACCOUNT);
}

function rejectSession(db, req, res) {
  const reason = describeSessionFailure(db, req);
  res.locals.authFailure = reason;
  return res.status(401).json({ error: 'Unauthorized', code: 'auth_required', reason });
}

function purgeExpiredSessions(db) {
  db.prepare("DELETE FROM praxis_sessions WHERE datetime(expires_at) <= datetime('now')").run();
}

export function setSessionCookie(res, token, { secureCookie, maxAgeSeconds = SESSION_DAYS * 24 * 60 * 60 }) {
  const cookieParts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (secureCookie) cookieParts.push('Secure');
  res.setHeader('Set-Cookie', cookieParts.join('; '));
}

export function createSession(db, userId, res, { secureCookie, expiresAt } = {}) {
  purgeExpiredSessions(db);
  const token = randomBytes(32).toString('hex');
  const sessionId = randomBytes(16).toString('hex');
  const nowMs = Date.now();
  let expiresMs = nowMs + SESSION_DAYS * 24 * 60 * 60 * 1000;
  if (expiresAt !== undefined && expiresAt !== null) {
    const parsed = expiresAt instanceof Date ? expiresAt.getTime() : (typeof expiresAt === 'number' ? expiresAt : Date.parse(expiresAt));
    if (Number.isFinite(parsed)) expiresMs = parsed;
  }
  const expires = new Date(expiresMs).toISOString();
  insertSessionRow(db, { sessionId, userId, token, expiresAt: expires });

  const maxAgeSeconds = Math.max(0, Math.floor((expiresMs - nowMs) / 1000));
  setSessionCookie(res, token, { secureCookie, maxAgeSeconds });
  return token;
}

/** Grava a sessão pelo hash; a coluna `token` recebe 'h:' || id (nunca o valor do cookie). */
export function insertSessionRow(db, { sessionId, userId, token, expiresAt }) {
  db.prepare(
    'INSERT INTO praxis_sessions (id, user_id, token, token_hash, expires_at) VALUES (?, ?, ?, ?, ?)',
  ).run(sessionId, userId, `h:${sessionId}`, hashSessionToken(token), expiresAt);
}

export function clearSessionCookie(res, { secureCookie }) {
  const cookieParts = [
    `${SESSION_COOKIE}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (secureCookie) cookieParts.push('Secure');
  res.setHeader('Set-Cookie', cookieParts.join('; '));
}

export function revokeSession(db, req) {
  const token = sessionToken(req);
  if (token) {
    db.prepare('DELETE FROM praxis_sessions WHERE token_hash = ?').run(hashSessionToken(token));
  }
}

export const PUBLIC_API_PATHS = new Set([
  '/api/health',
  '/api/auth/login',
  '/api/auth/config',
  '/api/auth/demo',
  '/api/auth/access-request',
  '/api/auth/firebase',
  '/api/webhooks/capture-text',
  // Webhook do Asaas (FROZEN LF2/3 6.6): autentica pelo próprio token, em tempo constante.
  '/api/billing/webhook/asaas',
  '/api/mcp',
  '/api/oauth/authorize',
  '/api/oauth/token',
  '/api/oauth/register',
  '/api/oauth/revoke',
]);

/** Rotas públicas que gravam dado: entram sempre na conta do dono legado (captura do Telegram do João). */
const PUBLIC_LEGACY_PATHS = new Set(['/api/webhooks/capture-text']);

function isPublicApiRoute(route) {
  if (PUBLIC_API_PATHS.has(route)) return true;
  return /^\/api\/auth\/invite\/[^/]+(?:\/accept)?$/.test(route);
}

export const TERMS_REQUIRED = Object.freeze({
  error: 'Aceite a versão atual dos termos de uso para continuar.',
  code: 'terms_required',
});
/** O que uma conta sem o aceite vigente ainda alcança: a própria conta (/api/auth/*) e a exportação. */
const TERMS_OPEN_ROUTE = /^\/api\/(?:auth\/|export(?:\/|$))/;

const AUTH_UNAVAILABLE = { error: 'A autenticação está indisponível.', code: 'auth_unavailable' };
const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/**
 * B2 (FROZEN 3 e 12.2): o único jeito de usar a API sem autenticação. Exige PRAXIS_WEB_AUTH=0,
 * PRAXIS_DEV_OPEN_AUTH=1, PRAXIS_ENV_ONLY=1, socket local e nenhum cabeçalho de repasse (o Traefik
 * entrega tudo em 127.0.0.1, então o socket sozinho não prova que o pedido é local).
 */
export function devOpenAuthAllowed(req, env = process.env) {
  if (isWebAuthEnabled()) return false;
  if (env.PRAXIS_DEV_OPEN_AUTH !== '1' || env.PRAXIS_ENV_ONLY !== '1') return false;
  const headers = req?.headers || {};
  for (const name of ['x-forwarded-for', 'x-forwarded-host', 'x-vercel-forwarded-for']) {
    if (headers[name] !== undefined) return false;
  }
  return LOOPBACK_ADDRESSES.has(req?.socket?.remoteAddress);
}

/**
 * @param {object} options
 * @param {import('better-sqlite3').Database} options.db banco de controle (usuários e sessões)
 * @param {string} [options.apiKey] chave dos agentes; vale pela conta do dono legado
 * @param {(owner: string, fn: Function) => any} [options.runAs] abre o escopo de dados da pessoa
 */
export function createApiAuthMiddleware({ db, apiKey, runAs = null, accountActivity = null }) {
  const scoped = (req, owner, next) => {
    req.praxisOwner = owner;
    return runAs ? runAs(owner, next) : next();
  };
  return (req, res, next) => {
    // O Express aceita variações de caixa e uma barra final no mesmo caminho.
    const route = req.path.toLowerCase().replace(/\/$/, '');
    if (route !== '/api' && !route.startsWith('/api/')) return next();
    if (PUBLIC_LEGACY_PATHS.has(route)) return scoped(req, LEGACY_OWNER, next);
    if (isPublicApiRoute(route)) return next();

    const webAuth = isWebAuthEnabled();
    const keyRequired = !webAuth && ['1', 'true', 'yes'].includes(String(process.env.FORJA_AUTH_REQUIRED || '').toLowerCase());
    if (!webAuth && !keyRequired) {
      // Falhar fechado: auth desligada só abre nas condições de devOpenAuthAllowed.
      if (!devOpenAuthAllowed(req)) return res.status(503).json(AUTH_UNAVAILABLE);
      return scoped(req, LEGACY_OWNER, next);
    }
    if (keyRequired && !apiKey) return res.status(503).json(AUTH_UNAVAILABLE);

    const header = req.headers.authorization || '';
    const bearer = header.startsWith('Bearer ') ? header.slice(7) : req.headers['x-forja-key'];
    if (apiKey && bearer && safeEqual(bearer, apiKey)) {
      req.praxisAuth = { type: 'api_key', user: { username: 'automation', legacy_owner: true, is_demo: false } };
      return scoped(req, LEGACY_OWNER, next);
    }
    if (keyRequired) {
      res.locals.authFailure = 'chave_invalida';
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const session = getSessionFromRequest(db, req);
    if (session && accountActivity?.isDeleting(session.user_id)) {
      // 12.4: conta sendo apagada não abre pedido novo.
      res.locals.authFailure = 'conta_apagando';
      return res.status(401).json({ error: 'Unauthorized', code: 'auth_required', reason: 'conta_apagando' });
    }
    if (session) {
      if (accountActivity && !session.legacy_owner) accountActivity.track(session.user_id, res);
      req.praxisAuth = {
        type: 'session',
        session_id: session.session_id,
        user: {
          id: session.user_id,
          username: session.username,
          display_name: session.display_name,
          legacy_owner: Boolean(session.legacy_owner),
          is_demo: Boolean(session.is_demo),
        },
      };
      // A tela confere se a resposta é da conta que ela acha que está aberta (troca em outra aba).
      res.setHeader('X-Praxis-Account', session.user_id);
      // Termos no servidor (FROZEN 12.10): sem o aceite vigente, só /api/auth/* e /api/export.
      if (termsStatus(session).needs_acceptance && !TERMS_OPEN_ROUTE.test(route)) {
        return res.status(403).json(TERMS_REQUIRED);
      }
      return scoped(req, ownerKeyOf(session), next);
    }

    return rejectSession(db, req, res);
  };
}

const UNKNOWN_USER_HASH = bcrypt.hashSync(randomBytes(18).toString('hex'), 12);

/**
 * N3 do Argos: tempo de um bcrypt de custo 12 neste processo, medido uma vez na primeira necessidade.
 * Com o teto global cheio, nome inexistente espera isso e responde 401, sem rodar bcrypt a cada pedido.
 */
let bcryptCostMs = null;
export function unknownNameDelayMs() {
  if (bcryptCostMs === null) {
    const started = process.hrtime.bigint();
    bcrypt.compareSync('medida', UNKNOWN_USER_HASH);
    bcryptCostMs = Math.max(1, Math.round(Number(process.hrtime.bigint() - started) / 1e6));
  }
  return bcryptCostMs;
}

function typedLoginName(req) {
  return typeof req.body?.username === 'string' ? req.body.username.trim() : '';
}

/** praxis_dev válido desta conta (12.5): existe, é dela e não venceu. */
function isKnownDevice(db, req, userId) {
  const token = cookieValue(req, DEVICE_COOKIE);
  if (!token || token.length > 128) return false;
  const row = db.prepare(`
    SELECT user_id FROM praxis_devices WHERE token_hash = ? AND datetime(expires_at) > datetime('now')
  `).get(hashSessionToken(token));
  return Boolean(row && row.user_id === userId);
}

function issueDeviceCookie(db, res, userId, { secureCookie }) {
  db.prepare("DELETE FROM praxis_devices WHERE datetime(expires_at) <= datetime('now')").run();
  const token = randomBytes(32).toString('hex');
  const nowMs = Date.now();
  db.prepare('INSERT INTO praxis_devices (id, user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(
    randomBytes(16).toString('hex'), userId, hashSessionToken(token),
    new Date(nowMs).toISOString(), new Date(nowMs + DEVICE_DAYS * 24 * 60 * 60 * 1000).toISOString(),
  );
  const parts = [
    `${DEVICE_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/api/auth',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${DEVICE_DAYS * 24 * 60 * 60}`,
  ];
  if (secureCookie) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

export function registerAuthRoutes(app, db, {
  secureCookie = true,
  onVisitorDemoLogout = null,
  firebaseConfig = null,
  loginLimiter = createLoginLimiter(),
  accountActivity = null,
} = {}) {
  const isDeleting = (userId) => Boolean(userId && accountActivity?.isDeleting(userId));
  app.get('/api/auth/config', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    const webAuthEnabled = isWebAuthEnabled();
    res.json({
      webAuthEnabled,
      loginAvailable: Boolean(db.prepare('SELECT id FROM praxis_users LIMIT 1').get()),
      publicDemo: webAuthEnabled && String(process.env.PRAXIS_PUBLIC_DEMO ?? '1').trim() !== '0',
      accessRequests: String(process.env.PRAXIS_ACCESS_REQUESTS ?? '1').trim() !== '0',
      signupMode: signupMode(),
      termsVersion: TERMS_VERSION,
      firebase: publicFirebaseConfig(firebaseConfig),
    });
  });

  app.get('/api/auth/me', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isWebAuthEnabled()) {
      if (!devOpenAuthAllowed(req)) return res.status(503).json(AUTH_UNAVAILABLE);
      return res.json({
        user: {
          username: 'local',
          display_name: 'Local dev',
          legacy_owner: true,
          is_demo: false,
          onboarding: { status: 'legacy', first_steps: 'hidden', preferences: readPreferences(null) },
          access: summarizeAccess(resolveAccess({ legacy_owner: 1 }, { enforcement: planEnforcementEnabled() })),
        },
        auth: 'open',
      });
    }
    const session = getSessionFromRequest(db, req);
    if (!session) return rejectSession(db, req, res);
    if (isDeleting(session.user_id)) return rejectDeleting(res);
    const user = serializeAuthUser(session);
    // FROZEN LF2/3 6.8: plano resolvido (resumo) e preferências do onboarding, lidos da própria conta.
    const account = db.prepare('SELECT * FROM praxis_users WHERE id = ?').get(session.user_id) ?? session;
    user.is_founder = !user.is_demo && Boolean(account?.is_founder);
    user.access = summarizeAccess(resolveAccess(account, { enforcement: planEnforcementEnabled(), graceDays: graceDaysFrom() }));
    user.onboarding = { ...user.onboarding, preferences: readPreferences(account) };
    res.json({
      user,
      auth: 'session',
      terms: termsStatus(session),
    });
  });

  app.post('/api/auth/onboarding', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isWebAuthEnabled()) {
      return res.status(409).json({
        error: 'O onboarding não se aplica a esta conta.',
        code: 'not_applicable',
      });
    }
    const session = getSessionFromRequest(db, req);
    if (!session) return rejectSession(db, req, res);
    if (isDeleting(session.user_id)) return rejectDeleting(res);

    const action = typeof req.body?.action === 'string' ? req.body.action.trim() : '';
    if (!ONBOARDING_ACTIONS.has(action)) {
      return res.status(400).json({
        error: 'Ação de onboarding inválida.',
        code: 'invalid_action',
      });
    }

    const user = db.prepare(`
      SELECT id, onboarding_status, onboarding_completed_at, first_steps_dismissed_at
      FROM praxis_users WHERE id = ?
    `).get(session.user_id);
    if (!user) return rejectSession(db, req, res);

    if (user.onboarding_status === 'legacy' || user.onboarding_status === 'demo') {
      return res.status(409).json({
        error: 'O onboarding não se aplica a esta conta.',
        code: 'not_applicable',
      });
    }

    if (action === 'save_preferences') {
      // 12.16: só as 3 colunas, a partir do objeto montado no servidor; nada mais do corpo é lido.
      const built = buildPreferences(req.body);
      if (!built.ok) {
        return res.status(400).json({ error: 'Preferências inválidas.', code: 'invalid_preferences' });
      }
      const { modules, ai_mode: aiMode, goals } = built.preferences;
      db.prepare(`
        UPDATE praxis_users
        SET onboarding_modules_json = ?, onboarding_ai_mode = ?, onboarding_goals_json = ?
        WHERE id = ?
      `).run(JSON.stringify(modules), aiMode, JSON.stringify(goals), user.id);
      const saved = db.prepare(`
        SELECT id, onboarding_status, onboarding_completed_at, first_steps_dismissed_at
        FROM praxis_users WHERE id = ?
      `).get(user.id);
      return res.json({ onboarding: { ...buildOnboardingPayload(saved), preferences: built.preferences } });
    }

    const nowIso = new Date().toISOString();
    if (action === 'complete' || action === 'skip') {
      if (user.onboarding_status === 'pending') {
        db.prepare(`
          UPDATE praxis_users
          SET onboarding_status = 'done',
              onboarding_completed_at = COALESCE(onboarding_completed_at, ?)
          WHERE id = ?
        `).run(nowIso, user.id);
      }
    } else if (action === 'dismiss_first_steps') {
      db.prepare(`
        UPDATE praxis_users
        SET first_steps_dismissed_at = COALESCE(first_steps_dismissed_at, ?)
        WHERE id = ?
      `).run(nowIso, user.id);
    }

    const updated = db.prepare(`
      SELECT id, onboarding_status, onboarding_completed_at, first_steps_dismissed_at
      FROM praxis_users WHERE id = ?
    `).get(user.id);
    return res.json({ onboarding: buildOnboardingPayload(updated) });
  });

  /**
   * M1 e 12.5: quatro baldes de falhas (lib/loginLimits.js), contados pela conta que o servidor achou e pelo
   * cliente (clientKeyFromRequest). Sem usuário no pedido, vale o dono legado: quem já usava segue entrando
   * só com a senha. Entrar certo não gasta tentativa.
   */
  app.post('/api/auth/login', (req, res) => {
    if (!isWebAuthEnabled()) {
      return res.status(400).json({ error: 'Web auth is disabled on this server' });
    }
    const { password } = req.body || {};
    const normalized = typeof password === 'string' ? password.trim() : '';
    if (!normalized) {
      return res.status(400).json({ error: 'Password is required' });
    }
    const typed = typedLoginName(req);
    const name = normalizeUsername(typed);
    let accountId = null;
    if (typed) {
      if (name) accountId = db.prepare('SELECT id FROM praxis_users WHERE lower(username) = ?').pluck().get(name);
    } else {
      accountId = db.prepare('SELECT id FROM praxis_users WHERE legacy_owner = 1').pluck().get();
    }
    const user = accountId ? db.prepare('SELECT * FROM praxis_users WHERE id = ?').get(accountId) : null;
    if (!user && !typed) {
      return res.status(503).json({ error: 'Login not configured. Set PRAXIS_APP_PASSWORD on the server.' });
    }
    const attempt = {
      account: user ? `conta:${user.id}` : `nome:${name || typed.toLowerCase().slice(0, 64)}`,
      client: clientKeyFromRequest(req),
      owner: Boolean(user?.legacy_owner),
      knownDevice: Boolean(user && isKnownDevice(db, req, user.id)),
    };
    const limit = loginLimiter.check(attempt);
    if (!limit.allowed && limit.globalOnly && !user) {
      // N3: mesmo status, corpo e tempo de uma senha errada; não conta como falha nova.
      res.locals.authFailure = 'limite_global_nome';
      const started = process.hrtime.bigint();
      const delay = unknownNameDelayMs();
      const spent = Number(process.hrtime.bigint() - started) / 1e6;
      return setTimeout(() => res.status(401).json({ error: 'Invalid password' }), Math.max(0, delay - spent));
    }
    if (!limit.allowed) {
      res.locals.authFailure = 'limite_de_login';
      res.set('Retry-After', String(limit.retryAfterSeconds));
      return res.status(429).json({
        error: 'Muitas tentativas de entrar. Tente de novo em alguns minutos.',
        code: 'rate_limited',
        retry_after_seconds: limit.retryAfterSeconds,
      });
    }
    // Mesma resposta e mesmo custo para usuário que não existe, senha errada, demonstração descartável
    // ou conta criada pelo Firebase (password_login 0, sem senha conhecida).
    const matches = bcrypt.compareSync(normalized, user ? user.password_hash : UNKNOWN_USER_HASH);
    if (!user || !matches || isVisitorDemoUser(user) || Number(user.password_login) === 0) {
      loginLimiter.fail(attempt);
      res.locals.authFailure = 'senha_incorreta';
      return res.status(401).json({ error: 'Invalid password' });
    }
    // Depois da senha certa: quem não sabe a senha não descobre que a conta está sendo apagada.
    if (isDeleting(user.id)) return rejectDeleting(res);
    if (user.legacy_owner && user.is_demo) {
      res.locals.authFailure = 'conta_inconsistente';
      return res.status(403).json({ error: 'Conta com configuração inválida.', code: 'account_flags_conflict' });
    }
    createSession(db, user.id, res, { secureCookie });
    if (!attempt.knownDevice) issueDeviceCookie(db, res, user.id, { secureCookie });
    res.set('Cache-Control', 'no-store');
    res.json({
      user: serializeAuthUser(user),
      auth: 'session',
      terms: termsStatus(user),
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (typeof onVisitorDemoLogout === 'function') {
      const token = sessionToken(req);
      if (token) {
        const sessionUser = db.prepare(`
          SELECT u.id, u.legacy_owner, u.is_demo, u.demo_expires_at
          FROM praxis_sessions s
          JOIN praxis_users u ON u.id = s.user_id
          WHERE s.token_hash = ?
        `).get(hashSessionToken(token));
        if (isVisitorDemoUser(sessionUser)) {
          try {
            onVisitorDemoLogout(sessionUser.id);
          } catch (error) {
            console.error('[demo] falha ao encerrar demonstração no logout:', sessionUser.id.slice(0, 8), error?.code || error?.name || 'Error');
          }
        }
      }
    }
    revokeSession(db, req);
    clearSessionCookie(res, { secureCookie });
    res.json({ success: true });
  });
}
