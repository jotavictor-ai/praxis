/**
 * Identidades Firebase ligadas a contas Praxis (tabela praxis_identities, FROZEN 2.1).
 * O e-mail nunca acha conta e nunca é gravado inteiro: só a dica mascarada para exibição.
 */
import { randomBytes } from 'node:crypto';

export const FIREBASE_PROVIDER = 'firebase';

/** maria.teste@example.com → m***@example.com. Sem e-mail utilizável: null. */
export function maskEmailHint(email) {
  if (typeof email !== 'string') return null;
  const at = email.lastIndexOf('@');
  if (at < 1 || at === email.length - 1) return null;
  const domain = email.slice(at + 1).trim().toLowerCase().slice(0, 120);
  const first = email.trim()[0].toLowerCase();
  return domain ? `${first}***@${domain}` : null;
}

export function findIdentityBySubject(db, subject) {
  return db.prepare('SELECT * FROM praxis_identities WHERE provider = ? AND subject = ?').get(FIREBASE_PROVIDER, subject) || null;
}

export function findIdentityOfUser(db, userId) {
  return db.prepare('SELECT * FROM praxis_identities WHERE provider = ? AND user_id = ?').get(FIREBASE_PROVIDER, userId) || null;
}

/** Grava a identidade a partir dos claims já verificados. Chamar dentro de transação. */
export function insertFirebaseIdentity(db, { userId, claims, nowIso, lastLoginAt = null }) {
  const id = randomBytes(16).toString('hex');
  db.prepare(`
    INSERT INTO praxis_identities (id, provider, subject, user_id, email_hint, email_verified, sign_in_provider, created_at, last_login_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, FIREBASE_PROVIDER, claims.sub, userId, maskEmailHint(claims.email), claims.emailVerified ? 1 : 0,
    claims.signInProvider || null, nowIso, lastLoginAt);
  return id;
}

/** Forma pública de uma identidade (5.3): sem id interno, sem uid, sem e-mail inteiro. */
export function serializeIdentity(row) {
  return {
    provider: row.provider,
    sign_in_provider: row.sign_in_provider ?? null,
    email_hint: row.email_hint ?? null,
    created_at: row.created_at,
    last_login_at: row.last_login_at ?? null,
  };
}
