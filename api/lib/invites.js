/**
 * Gestão e consumo atômico de convites de acesso (tabela praxis_invites no banco de controle).
 *
 * O token aleatório (32 bytes base64url) só é devolvido na criação e nunca é gravado nem logado:
 * no banco persiste apenas token_hash (SHA-256).
 */
import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { insertSessionRow, SESSION_DAYS } from '../praxisAuth.js';
import { acceptsCurrentTerms, signupMode, TERMS_VERSION } from './legal.js';
import { findIdentityBySubject, insertFirebaseIdentity } from './identities.js';

const INVITE_USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,31}$/;
const INVITE_INVALID_MESSAGE = 'Este convite não é válido ou já expirou.';
const SIGNUP_CLOSED_MESSAGE = 'O cadastro de contas novas está fechado no momento.';
const TERMS_REQUIRED_MESSAGE = 'Para criar a conta, aceite os termos de uso e a política de privacidade.';

export class InviteFlowError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Mesmas recusas, na mesma ordem, para o aceite por senha e pelo Firebase (5.2 e 5.8). */
export function assertInviteAcceptable(controlDb, token, acceptTerms, { now = Date.now() } = {}) {
  if (signupMode() === 'closed') throw new InviteFlowError(403, 'signup_closed', SIGNUP_CLOSED_MESSAGE);
  const invite = findOpenInviteByToken(controlDb, token, { now });
  if (!invite) throw new InviteFlowError(404, 'invite_invalid', INVITE_INVALID_MESSAGE);
  if (!acceptsCurrentTerms(acceptTerms)) throw new InviteFlowError(400, 'terms_required', TERMS_REQUIRED_MESSAGE);
  return invite;
}

export function hashInviteToken(token) {
  return createHash('sha256').update(String(token)).digest('hex');
}

export function computeInviteStatus(row, now = Date.now()) {
  if (row.used_at) return 'used';
  if (row.revoked_at) return 'revoked';
  const expMs = Date.parse(row.expires_at);
  if (Number.isFinite(expMs) && expMs <= now) return 'expired';
  return 'open';
}

export function serializeInviteRow(row, now = Date.now()) {
  return {
    id: row.id,
    name_hint: row.name_hint ?? '',
    created_at: row.created_at,
    expires_at: row.expires_at,
    status: computeInviteStatus(row, now),
    used_at: row.used_at ?? null,
    used_by_username: row.used_by_username ?? null,
    request_id: row.request_id ?? null,
    is_founder: Boolean(row.is_founder),
  };
}

export function listInvites(controlDb, { now = Date.now() } = {}) {
  const rows = controlDb.prepare(`
    SELECT i.id, i.name_hint, i.created_at, i.expires_at, i.used_at, i.used_by, i.revoked_at, i.request_id, i.is_founder,
           u.username AS used_by_username
    FROM praxis_invites i
    LEFT JOIN praxis_users u ON u.id = i.used_by
    ORDER BY i.created_at DESC, i.rowid DESC
  `).all();
  return rows.map((row) => serializeInviteRow(row, now));
}

function hasAccessRequestsTable(controlDb) {
  return Boolean(
    controlDb.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'praxis_access_requests'").get(),
  );
}

export function createInvite(controlDb, {
  createdBy,
  nameHint = '',
  requestId = null,
  expiresInDays = 7,
  isFounder = false,
  now = Date.now(),
} = {}) {
  if (nameHint !== undefined && nameHint !== null && typeof nameHint !== 'string') {
    throw new InviteFlowError(400, 'invalid_name_hint', 'O nome sugerido precisa ser texto.');
  }
  const cleanHint = String(nameHint ?? '').trim().slice(0, 80);

  if (isFounder !== undefined && typeof isFounder !== 'boolean') {
    throw new InviteFlowError(400, 'invalid_is_founder', 'O marcador Founders deve ser verdadeiro ou falso.');
  }
  const founderFlag = isFounder ? 1 : 0;

  let days = 7;
  if (expiresInDays !== undefined && expiresInDays !== null) {
    if (typeof expiresInDays !== 'number' || !Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > 30) {
      throw new InviteFlowError(400, 'invalid_expires_in_days', 'A validade do convite deve ficar entre 1 e 30 dias.');
    }
    days = expiresInDays;
  }

  let cleanRequestId = null;
  if (requestId !== undefined && requestId !== null && requestId !== '') {
    if (typeof requestId !== 'string') {
      throw new InviteFlowError(400, 'invalid_request_id', 'Identificador de pedido inválido.');
    }
    cleanRequestId = requestId.trim().slice(0, 64) || null;
  }

  const id = randomBytes(16).toString('hex');
  const token = randomBytes(32).toString('base64url');
  const tokenHash = hashInviteToken(token);
  const createdAt = new Date(now).toISOString();
  const expiresAt = new Date(now + days * 24 * 60 * 60 * 1000).toISOString();

  controlDb.transaction(() => {
    if (cleanRequestId && hasAccessRequestsTable(controlDb)) {
      const reqRow = controlDb.prepare('SELECT id FROM praxis_access_requests WHERE id = ?').get(cleanRequestId);
      if (!reqRow) {
        throw new InviteFlowError(404, 'not_found', 'Pedido de acesso não encontrado.');
      }
    }

    controlDb.prepare(`
      INSERT INTO praxis_invites (
        id, token_hash, name_hint, created_by, created_at, expires_at, request_id, is_founder
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, tokenHash, cleanHint, createdBy, createdAt, expiresAt, cleanRequestId, founderFlag);

    if (cleanRequestId && hasAccessRequestsTable(controlDb)) {
      controlDb.prepare(`
        UPDATE praxis_access_requests
        SET status = 'invited', invite_id = ?
        WHERE id = ?
      `).run(id, cleanRequestId);
    }
  }).immediate();

  const row = controlDb.prepare(`
    SELECT i.id, i.name_hint, i.created_at, i.expires_at, i.used_at, i.used_by, i.revoked_at, i.request_id, i.is_founder,
           u.username AS used_by_username
    FROM praxis_invites i
    LEFT JOIN praxis_users u ON u.id = i.used_by
    WHERE i.id = ?
  `).get(id);

  return {
    invite: serializeInviteRow(row, now),
    token,
    path: `/convite/${token}`,
  };
}

export function revokeInvite(controlDb, id, { now = Date.now() } = {}) {
  const cleanId = typeof id === 'string' ? id.trim() : '';
  if (!cleanId) return false;
  const existing = controlDb.prepare('SELECT id FROM praxis_invites WHERE id = ?').get(cleanId);
  if (!existing) return false;
  const nowIso = new Date(now).toISOString();
  controlDb.prepare(`
    UPDATE praxis_invites
    SET revoked_at = COALESCE(revoked_at, ?)
    WHERE id = ? AND used_at IS NULL
  `).run(nowIso, cleanId);
  return true;
}

export function findOpenInviteByToken(controlDb, token, { now = Date.now() } = {}) {
  if (typeof token !== 'string' || !token.trim() || token.length > 256) return null;
  const tokenHash = hashInviteToken(token.trim());
  const nowIso = new Date(now).toISOString();
  return controlDb.prepare(`
    SELECT id, name_hint, expires_at, is_founder
    FROM praxis_invites
    WHERE token_hash = ?
      AND used_at IS NULL
      AND revoked_at IS NULL
      AND datetime(expires_at) > datetime(?)
  `).get(tokenHash, nowIso) || null;
}

function validateAcceptPayload(payload) {
  const displayName = typeof payload?.display_name === 'string' ? payload.display_name.trim() : '';
  if (displayName.length < 1 || displayName.length > 60) {
    throw new InviteFlowError(400, 'invalid_display_name', 'Informe um nome com 1 a 60 caracteres.');
  }

  const rawUsername = typeof payload?.username === 'string' ? payload.username.trim().toLowerCase() : '';
  if (!INVITE_USERNAME_PATTERN.test(rawUsername)) {
    throw new InviteFlowError(
      400,
      'invalid_username',
      'Use de 3 a 32 caracteres: letras minúsculas, números, ponto, hífen ou sublinhado.',
    );
  }

  const password = typeof payload?.password === 'string' ? payload.password.trim() : '';
  if (password.length < 10) {
    throw new InviteFlowError(400, 'weak_password', 'Use uma senha com pelo menos 10 caracteres.');
  }

  return { displayName, username: rawUsername, password };
}

export async function acceptInviteToken(controlDb, token, payload, {
  now = () => Date.now(),
  provisionUserDb = null,
  cleanupFailedProvision = null,
} = {}) {
  assertInviteAcceptable(controlDb, token, payload?.accept_terms, { now: now() });

  const { displayName, username, password } = validateAcceptPayload(payload);

  // Pré-checagem antes do custo do bcrypt (ainda revalidada dentro da transação IMMEDIATE).
  if (controlDb.prepare('SELECT 1 FROM praxis_users WHERE lower(username) = ?').get(username)) {
    throw new InviteFlowError(409, 'username_taken', 'Este nome de usuário já está em uso.');
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const tokenHash = hashInviteToken(token.trim());
  const userId = randomBytes(16).toString('hex');
  const sessionId = randomBytes(16).toString('hex');
  const sessionToken = randomBytes(32).toString('hex');
  const currentNow = now();
  const nowIso = new Date(currentNow).toISOString();
  const sessionExpiresAt = new Date(currentNow + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();

  const commitAccept = controlDb.transaction(() => {
    const invite = lockOpenInvite(controlDb, tokenHash, nowIso);

    if (controlDb.prepare('SELECT 1 FROM praxis_users WHERE lower(username) = ?').get(username)) {
      throw new InviteFlowError(409, 'username_taken', 'Este nome de usuário já está em uso.');
    }

    insertInvitedUser(controlDb, {
      userId, username, passwordHash, displayName, passwordLogin: 1, isFounder: Boolean(invite.is_founder), nowIso,
    });
    return finishInviteAccept(controlDb, {
      inviteId: invite.id, userId, displayName, nowIso, sessionId, sessionToken, sessionExpiresAt,
      provisionUserDb, cleanupFailedProvision,
    });
  });

  const user = commitAccept.immediate();
  return {
    user,
    sessionToken,
    maxAgeSeconds: SESSION_DAYS * 24 * 60 * 60,
  };
}

function lockOpenInvite(controlDb, tokenHash, nowIso) {
  const invite = controlDb.prepare(`
    SELECT id, is_founder FROM praxis_invites
    WHERE token_hash = ?
      AND used_at IS NULL
      AND revoked_at IS NULL
      AND datetime(expires_at) > datetime(?)
  `).get(tokenHash, nowIso);
  if (!invite) throw new InviteFlowError(404, 'invite_invalid', INVITE_INVALID_MESSAGE);
  return invite;
}

function insertInvitedUser(controlDb, { userId, username, passwordHash, displayName, passwordLogin, isFounder = false, nowIso }) {
  // O aceite dos termos já foi conferido (assertInviteAcceptable) e é gravado na mesma transação da conta.
  if (isFounder) {
    controlDb.prepare(`
      INSERT INTO praxis_users (
        id, username, password_hash, display_name, legacy_owner, is_demo,
        onboarding_status, onboarding_completed_at, first_steps_dismissed_at, demo_expires_at,
        terms_version, terms_accepted_at, password_login,
        is_founder, plan, plan_status, paid_until, had_paid_plan, highest_paid_plan, plan_changed_at
      ) VALUES (?, ?, ?, ?, 0, 0, 'pending', NULL, NULL, NULL, ?, ?, ?, 1, 'business', 'active', NULL, 1, 'business', ?)
    `).run(userId, username, passwordHash, displayName, TERMS_VERSION, nowIso, passwordLogin, nowIso);
    return;
  }
  controlDb.prepare(`
    INSERT INTO praxis_users (
      id, username, password_hash, display_name, legacy_owner, is_demo,
      onboarding_status, onboarding_completed_at, first_steps_dismissed_at, demo_expires_at,
      terms_version, terms_accepted_at, password_login
    ) VALUES (?, ?, ?, ?, 0, 0, 'pending', NULL, NULL, NULL, ?, ?, ?)
  `).run(userId, username, passwordHash, displayName, TERMS_VERSION, nowIso, passwordLogin);
}

/** Gasta o convite, abre a sessão e provisiona o banco da conta, dentro da transação do chamador. */
function finishInviteAccept(controlDb, {
  inviteId, userId, displayName, nowIso, sessionId, sessionToken, sessionExpiresAt, provisionUserDb, cleanupFailedProvision,
}) {
  const updated = controlDb.prepare(`
    UPDATE praxis_invites
    SET used_at = ?, used_by = ?
    WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL
  `).run(nowIso, userId, inviteId);
  if (updated.changes !== 1) {
    throw new InviteFlowError(404, 'invite_invalid', INVITE_INVALID_MESSAGE);
  }

  insertSessionRow(controlDb, { sessionId, userId, token: sessionToken, expiresAt: sessionExpiresAt });

  if (typeof provisionUserDb === 'function') {
    try {
      provisionUserDb(userId, displayName);
    } catch (error) {
      try { cleanupFailedProvision?.(userId); } catch { /* melhor esforço */ }
      throw error;
    }
  }

  return controlDb.prepare(`
    SELECT id, username, display_name, legacy_owner, is_demo, is_founder,
           onboarding_status, onboarding_completed_at, first_steps_dismissed_at, demo_expires_at,
           terms_version, terms_accepted_at, password_login
    FROM praxis_users
    WHERE id = ?
  `).get(userId);
}

/** Username de conta criada pelo Firebase: conta-<hex>, nunca derivado do e-mail (FROZEN 12.11). */
function generatedUsername(controlDb) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = `conta-${randomBytes(6).toString('hex')}`;
    if (!controlDb.prepare('SELECT 1 FROM praxis_users WHERE lower(username) = ?').get(candidate)) return candidate;
  }
  throw new Error('não foi possível gerar um nome de usuário livre');
}

function firebaseDisplayName(payload, invite, claims) {
  for (const raw of [payload?.display_name, invite?.name_hint, claims?.name]) {
    const value = typeof raw === 'string' ? raw.trim() : '';
    if (value) return value.slice(0, 60);
  }
  return 'Nova conta';
}

/**
 * Conta nova por convite com identidade Firebase já verificada (5.2). Mesmas recusas do aceite por senha;
 * dentro da transação IMMEDIATE, o mesmo uid já ligado dá 409 identity_in_use sem gastar o convite (12.11).
 * A conta nasce sem senha conhecida (password_login 0, bcrypt de 32 bytes aleatórios descartados).
 */
export async function acceptInviteWithFirebase(controlDb, token, claims, payload, {
  now = () => Date.now(),
  provisionUserDb = null,
  cleanupFailedProvision = null,
} = {}) {
  const invite = assertInviteAcceptable(controlDb, token, payload?.accept_terms, { now: now() });
  const displayName = firebaseDisplayName(payload, invite, claims);
  const passwordHash = await bcrypt.hash(randomBytes(32).toString('hex'), 12);
  const tokenHash = hashInviteToken(token.trim());
  const userId = randomBytes(16).toString('hex');
  const sessionId = randomBytes(16).toString('hex');
  const sessionToken = randomBytes(32).toString('hex');
  const currentNow = now();
  const nowIso = new Date(currentNow).toISOString();
  const sessionExpiresAt = new Date(currentNow + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();

  const commit = controlDb.transaction(() => {
    if (findIdentityBySubject(controlDb, claims.sub)) {
      throw new InviteFlowError(409, 'identity_in_use', 'Essa conta Google ou e-mail já está ligada a outra conta Praxis.');
    }
    const locked = lockOpenInvite(controlDb, tokenHash, nowIso);
    const username = generatedUsername(controlDb);
    insertInvitedUser(controlDb, {
      userId, username, passwordHash, displayName, passwordLogin: 0, isFounder: Boolean(locked.is_founder), nowIso,
    });
    insertFirebaseIdentity(controlDb, { userId, claims, nowIso, lastLoginAt: nowIso });
    return finishInviteAccept(controlDb, {
      inviteId: locked.id, userId, displayName, nowIso, sessionId, sessionToken, sessionExpiresAt,
      provisionUserDb, cleanupFailedProvision,
    });
  });

  const user = commit.immediate();
  return { user, sessionToken, maxAgeSeconds: SESSION_DAYS * 24 * 60 * 60 };
}

/** Lista contas ativas com selo Founders (uso exclusivo do titular em /api/access/founders). */
export function listFounderAccounts(controlDb) {
  return controlDb.prepare(`
    SELECT id, username, display_name, created_date, plan_changed_at
    FROM praxis_users
    WHERE is_founder = 1 AND legacy_owner = 0 AND is_demo = 0
    ORDER BY COALESCE(plan_changed_at, created_date) DESC, username ASC
  `).all().map((row) => ({
    id: row.id,
    username: row.username,
    display_name: row.display_name || '',
    created_date: row.created_date || null,
    plan_changed_at: row.plan_changed_at || null,
  }));
}

/**
 * Remove o selo Founders de uma conta: volta para Free mantendo todos os módulos anteriores
 * em modo só leitura (had_paid_plan = 1, highest_paid_plan = 'business'). Nunca mexe no titular nem na demo.
 */
export function revokeFounderStatus(controlDb, userId, { now = Date.now() } = {}) {
  const cleanId = typeof userId === 'string' ? userId.trim() : '';
  if (!cleanId) return false;
  const nowIso = new Date(now).toISOString();
  const updated = controlDb.prepare(`
    UPDATE praxis_users
    SET is_founder = 0,
        plan = 'free',
        plan_status = 'active',
        paid_until = NULL,
        pending_plan = NULL,
        pending_plan_cycle = NULL,
        had_paid_plan = 1,
        highest_paid_plan = 'business',
        plan_changed_at = ?
    WHERE id = ? AND is_founder = 1 AND legacy_owner = 0 AND is_demo = 0
  `).run(nowIso, cleanId);
  return updated.changes === 1;
}
