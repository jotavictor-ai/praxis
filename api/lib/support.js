/**
 * Pedidos de suporte enviados pelo app (/ajuda -> "Fale com a gente").
 *
 * - Tabela de controle `praxis_support_requests` (nos dois motores da camada api/storage).
 * - Limite de 5 pedidos por conta por dia civil (America/Fortaleza).
 * - Nenhum e-mail é disparado automaticamente.
 * - E-mail de contato opcional vem de PRAXIS_SUPPORT_EMAIL, validado estritamente.
 */
import { randomBytes } from 'node:crypto';
import { fortalezaDay } from './dayStreak.js';

export const SUPPORT_DAILY_LIMIT = 5;
export const SUPPORT_SUBJECT_MIN = 2;
export const SUPPORT_SUBJECT_MAX = 120;
export const SUPPORT_MESSAGE_MAX = 2000;

export const SUPPORT_REQUEST_FIELDS = Object.freeze([
  'id',
  'user_id',
  'owner_ref',
  'account_username',
  'account_name',
  'account_email',
  'subject',
  'message',
  'status',
  'created_day',
  'created_at',
  'resolved_at',
]);

// Caracteres de controle proibidos em assunto/mensagem (preserva \n e \t na mensagem).
// eslint-disable-next-line no-control-regex
const SUBJECT_FORBIDDEN = /[\u0000-\u001F\u007F]/;
// eslint-disable-next-line no-control-regex
const MESSAGE_FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

// Formato RFC enxuto para PRAXIS_SUPPORT_EMAIL (sem espaços, colchetes, quebras ou mailto:).
const EMAIL_PATTERN = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

export function parseSupportEmail(raw) {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim();
  if (!clean || clean.length > 254) return null;
  if (SUBJECT_FORBIDDEN.test(clean) || /\s/.test(clean)) return null;
  if (clean.includes('[') || clean.includes(']') || clean.toLowerCase().startsWith('mailto:')) return null;
  if (!EMAIL_PATTERN.test(clean)) return null;
  const atIndex = clean.indexOf('@');
  const local = clean.slice(0, atIndex);
  if (local.length > 64 || local.startsWith('.') || local.endsWith('.') || local.includes('..')) return null;
  return clean.toLowerCase();
}

export function resolveSupportEmail(env = process.env) {
  const source = typeof env === 'function' ? env() : env;
  return parseSupportEmail(source?.PRAXIS_SUPPORT_EMAIL);
}

export function validateSupportInput({ subject, message } = {}) {
  if (typeof subject !== 'string') {
    return { ok: false, code: 'subject_required', error: 'Escreva um assunto para o pedido.' };
  }
  const cleanSubject = subject.trim().replace(/\s+/g, ' ');
  if (cleanSubject.length < SUPPORT_SUBJECT_MIN) {
    return { ok: false, code: 'subject_required', error: 'Escreva um assunto para o pedido.' };
  }
  if (cleanSubject.length > SUPPORT_SUBJECT_MAX) {
    return { ok: false, code: 'subject_too_long', error: `O assunto pode ter no máximo ${SUPPORT_SUBJECT_MAX} caracteres.` };
  }
  if (SUBJECT_FORBIDDEN.test(cleanSubject)) {
    return { ok: false, code: 'subject_invalid', error: 'O assunto contém caracteres inválidos.' };
  }

  if (typeof message !== 'string') {
    return { ok: false, code: 'message_required', error: 'Escreva sua mensagem antes de enviar.' };
  }
  const cleanMessage = message.replace(/\r\n/g, '\n').trim();
  if (!cleanMessage.length) {
    return { ok: false, code: 'message_required', error: 'Escreva sua mensagem antes de enviar.' };
  }
  if (cleanMessage.length > SUPPORT_MESSAGE_MAX) {
    return { ok: false, code: 'message_too_long', error: `A mensagem pode ter no máximo ${SUPPORT_MESSAGE_MAX} caracteres.` };
  }
  if (MESSAGE_FORBIDDEN.test(cleanMessage)) {
    return { ok: false, code: 'message_invalid', error: 'A mensagem contém caracteres inválidos.' };
  }

  return { ok: true, subject: cleanSubject, message: cleanMessage };
}

export function initSupportSchema(controlDb) {
  controlDb.exec(`
    CREATE TABLE IF NOT EXISTS praxis_support_requests (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT NOT NULL,
      owner_ref TEXT NOT NULL,
      account_username TEXT NOT NULL DEFAULT '',
      account_name TEXT NOT NULL DEFAULT '',
      account_email TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      created_day TEXT NOT NULL,
      created_at TEXT NOT NULL,
      resolved_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_praxis_support_owner_day
      ON praxis_support_requests(owner_ref, created_day);
    CREATE INDEX IF NOT EXISTS idx_praxis_support_status_created
      ON praxis_support_requests(status, created_at);
  `);
}

function readAccountEmailHint(controlDb, userId) {
  if (!controlDb || !userId) return '';
  try {
    const hasTable = controlDb.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'praxis_identities'").get();
    if (!hasTable) return '';
    const row = controlDb.prepare('SELECT email_hint FROM praxis_identities WHERE user_id = ? ORDER BY created_at LIMIT 1').get(userId);
    return typeof row?.email_hint === 'string' ? row.email_hint.trim() : '';
  } catch {
    return '';
  }
}

export function serializeOwnSupportRequest(row) {
  return {
    id: row.id,
    subject: row.subject,
    message: row.message,
    status: row.status,
    created_at: row.created_at,
    resolved_at: row.resolved_at ?? null,
  };
}

export function serializeOwnerSupportRequest(row) {
  return {
    id: row.id,
    account_username: row.account_username || '',
    account_name: row.account_name || '',
    account_email: row.account_email || '',
    subject: row.subject,
    message: row.message,
    status: row.status,
    created_day: row.created_day,
    created_at: row.created_at,
    resolved_at: row.resolved_at ?? null,
  };
}

export function createSupportService({ controlDb, storage, now = () => Date.now() }) {
  if (!storage?.supportRequests || typeof storage.transaction !== 'function') {
    throw new TypeError('support service requires storage with supportRequests domain');
  }

  const currentDay = () => fortalezaDay(new Date(now()));

  async function getQuota(ownerRef) {
    if (!ownerRef) {
      return { daily_limit: SUPPORT_DAILY_LIMIT, sent_today: 0, remaining_today: SUPPORT_DAILY_LIMIT };
    }
    const sent = await storage.supportRequests.countByOwnerOnDay(ownerRef, currentDay());
    return {
      daily_limit: SUPPORT_DAILY_LIMIT,
      sent_today: sent,
      remaining_today: Math.max(0, SUPPORT_DAILY_LIMIT - sent),
    };
  }

  async function submitRequest({ user, ownerRef, subject, message }) {
    const checked = validateSupportInput({ subject, message });
    if (!checked.ok) {
      return { status: 400, body: { error: checked.error, code: checked.code } };
    }

    const day = currentDay();
    const createdAt = new Date(now()).toISOString();
    const accountEmail = readAccountEmailHint(controlDb, user?.id);
    const id = randomBytes(16).toString('hex');

    const row = {
      id,
      user_id: String(user?.id || ownerRef),
      owner_ref: String(ownerRef),
      account_username: String(user?.username || ''),
      account_name: String(user?.display_name || user?.username || ''),
      account_email: accountEmail,
      subject: checked.subject,
      message: checked.message,
      status: 'open',
      created_day: day,
      created_at: createdAt,
      resolved_at: null,
    };

    const result = await storage.transaction(async (tx) => {
      const sentToday = await tx.supportRequests.countByOwnerOnDay(row.owner_ref, day);
      if (sentToday >= SUPPORT_DAILY_LIMIT) {
        return { limited: true, sentToday };
      }
      const created = await tx.supportRequests.create(row);
      return { limited: false, request: created, sentToday: sentToday + 1 };
    });

    if (result.limited) {
      return {
        status: 429,
        body: {
          error: `Você chegou ao limite de ${SUPPORT_DAILY_LIMIT} pedidos hoje. Tente novamente amanhã.`,
          code: 'support_daily_limit',
          daily_limit: SUPPORT_DAILY_LIMIT,
          sent_today: result.sentToday,
          remaining_today: 0,
        },
      };
    }

    return {
      status: 201,
      body: {
        request: serializeOwnSupportRequest(result.request),
        daily_limit: SUPPORT_DAILY_LIMIT,
        sent_today: result.sentToday,
        remaining_today: Math.max(0, SUPPORT_DAILY_LIMIT - result.sentToday),
      },
    };
  }

  async function listAll() {
    const rows = await storage.supportRequests.listAll();
    return rows.map(serializeOwnerSupportRequest);
  }

  async function resolveRequest(id) {
    const cleanId = typeof id === 'string' ? id.trim() : '';
    if (!cleanId) return null;
    const resolvedAt = new Date(now()).toISOString();
    const updated = await storage.supportRequests.resolve(cleanId, resolvedAt);
    return updated ? serializeOwnerSupportRequest(updated) : null;
  }

  async function exportRows(ownerRef) {
    if (!ownerRef) return [];
    const rows = await storage.supportRequests.listByOwner(String(ownerRef));
    return rows.map(serializeOwnSupportRequest);
  }

  return Object.freeze({
    getQuota,
    submitRequest,
    listAll,
    resolveRequest,
    exportRows,
  });
}
