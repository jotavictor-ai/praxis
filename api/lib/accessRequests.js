/**
 * Pedidos públicos de acesso (tabela praxis_access_requests no banco de controle).
 *
 * Sem log de nome ou contato; deduplicação em 30 dias por contact_key normalizado;
 * teto de 500 pedidos abertos; limpeza periódica de pedidos 'new' com mais de 90 dias.
 */
import { randomBytes } from 'node:crypto';

export const ALLOWED_INTERESTS = new Set(['rotina', 'trabalho', 'dinheiro', 'estudos', 'negocio']);
export const MAX_OPEN_REQUESTS = 500;
const DEDUPE_DAYS = 30;
const STALE_NEW_DAYS = 90;

export class AccessRequestError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function normalizeContactKey(contact) {
  const trimmed = String(contact ?? '').trim();
  if (!trimmed) return '';
  if (trimmed.includes('@')) {
    return trimmed.toLowerCase().replace(/\s+/g, '');
  }
  const hasLetters = /[a-zA-Z]/.test(trimmed);
  const digits = trimmed.replace(/\D+/g, '');
  if (!hasLetters && digits.length >= 7) {
    return digits;
  }
  return trimmed.toLowerCase().replace(/\s+/g, '');
}

export function sanitizeInterests(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const key = item.trim().toLowerCase();
    if (!ALLOWED_INTERESTS.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
    if (out.length >= 5) break;
  }
  return out;
}

export function submitAccessRequest(controlDb, payload, {
  now = Date.now(),
  maxOpen = MAX_OPEN_REQUESTS,
} = {}) {
  // Armadilha para robôs: responde 201 { ok: true } sem gravar nada.
  if (payload?.website !== undefined && payload?.website !== null && String(payload.website).trim() !== '') {
    return { ok: true, recorded: false, reason: 'honeypot' };
  }

  const name = typeof payload?.name === 'string' ? payload.name.trim() : '';
  if (name.length < 2 || name.length > 80) {
    throw new AccessRequestError(400, 'invalid_name', 'Informe seu nome com 2 a 80 caracteres.');
  }

  const contact = typeof payload?.contact === 'string' ? payload.contact.trim() : '';
  if (contact.length < 5 || contact.length > 120) {
    throw new AccessRequestError(400, 'invalid_contact', 'Informe um contato válido com 5 a 120 caracteres.');
  }

  const contactKey = normalizeContactKey(contact);
  const interests = sanitizeInterests(payload?.interests);
  const nowIso = new Date(now).toISOString();
  const dedupeCutoffIso = new Date(now - DEDUPE_DAYS * 24 * 60 * 60 * 1000).toISOString();

  return controlDb.transaction(() => {
    const duplicate = controlDb.prepare(`
      SELECT id FROM praxis_access_requests
      WHERE contact_key = ?
        AND status = 'new'
        AND datetime(created_at) >= datetime(?)
      LIMIT 1
    `).get(contactKey, dedupeCutoffIso);
    if (duplicate) {
      return { ok: true, recorded: false, reason: 'duplicate' };
    }

    const openCount = Number(
      controlDb.prepare("SELECT COUNT(*) FROM praxis_access_requests WHERE status = 'new'").pluck().get() || 0,
    );
    if (openCount >= maxOpen) {
      throw new AccessRequestError(
        503,
        'requests_full',
        'A fila de pedidos está cheia no momento. Tente novamente em breve.',
      );
    }

    const id = randomBytes(16).toString('hex');
    controlDb.prepare(`
      INSERT INTO praxis_access_requests (
        id, name, contact, contact_key, interests, created_at, status, invite_id
      ) VALUES (?, ?, ?, ?, ?, ?, 'new', NULL)
    `).run(id, name, contact, contactKey, JSON.stringify(interests), nowIso);

    return { ok: true, recorded: true, id };
  }).immediate();
}

function parseInterests(raw) {
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function listAccessRequests(controlDb) {
  const rows = controlDb.prepare(`
    SELECT id, name, contact, interests, created_at, status, invite_id
    FROM praxis_access_requests
    ORDER BY created_at DESC, rowid DESC
  `).all();
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    contact: row.contact,
    interests: parseInterests(row.interests),
    created_at: row.created_at,
    status: row.status,
    invite_id: row.invite_id ?? null,
  }));
}

export function deleteAccessRequest(controlDb, id) {
  const cleanId = typeof id === 'string' ? id.trim() : '';
  if (!cleanId) return false;
  const info = controlDb.prepare('DELETE FROM praxis_access_requests WHERE id = ?').run(cleanId);
  return info.changes > 0;
}

export function cleanupExpiredAccessRequests(controlDb, {
  now = Date.now(),
  maxAgeDays = STALE_NEW_DAYS,
} = {}) {
  const cutoffIso = new Date(now - maxAgeDays * 24 * 60 * 60 * 1000).toISOString();
  const info = controlDb.prepare(`
    DELETE FROM praxis_access_requests
    WHERE status = 'new' AND datetime(created_at) < datetime(?)
  `).run(cutoffIso);
  return { removedCount: info.changes };
}
