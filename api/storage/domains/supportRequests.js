/**
 * Domínio `supportRequests` nos dois motores da camada api/storage (SQLite e Firestore).
 *
 * Tabela de controle `praxis_support_requests` / coleção de controle `supportRequests/{requestId}`.
 */
import { SUPPORT_REQUEST_FIELDS } from '../../lib/support.js';
import { StorageError, recordId } from '../contract.js';
import { documentId, originalId } from '../schema.mjs';
import { compareSqlite } from '../sqliteOrder.js';

const FIELDS = SUPPORT_REQUEST_FIELDS;
const COLS = FIELDS.join(', ');
const PLACEHOLDERS = FIELDS.map(() => '?').join(', ');

function requireText(value, field) {
  if (typeof value !== 'string' || !value.length) throw new StorageError(`invalid_${field}`);
  return value;
}

function optionalText(value) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string') throw new StorageError('invalid_text');
  return value;
}

function normalizeRow(input) {
  if (!input || typeof input !== 'object') throw new StorageError('invalid_support_request');
  const status = input.status === 'resolved' ? 'resolved' : 'open';
  return {
    id: recordId(input.id),
    user_id: requireText(input.user_id, 'user_id'),
    owner_ref: requireText(input.owner_ref, 'owner_ref'),
    account_username: optionalText(input.account_username),
    account_name: optionalText(input.account_name),
    account_email: optionalText(input.account_email),
    subject: requireText(input.subject, 'subject'),
    message: requireText(input.message, 'message'),
    status,
    created_day: requireText(input.created_day, 'created_day'),
    created_at: requireText(input.created_at, 'created_at'),
    resolved_at: input.resolved_at == null ? null : requireText(input.resolved_at, 'resolved_at'),
  };
}

function sortOwnerQueue(rows) {
  return rows.sort((a, b) => {
    const aOpen = a.status === 'open' ? 0 : 1;
    const bOpen = b.status === 'open' ? 0 : 1;
    if (aOpen !== bOpen) return aOpen - bOpen;
    return compareSqlite(b.created_at, a.created_at) || compareSqlite(b.id, a.id);
  });
}

function sqliteSupportRequests(db) {
  return {
    async get(id) {
      return db.prepare(`SELECT ${COLS} FROM praxis_support_requests WHERE id = ?`).get(id) ?? null;
    },
    async countByOwnerOnDay(ownerRef, day) {
      const row = db.prepare(
        'SELECT COUNT(*) AS total FROM praxis_support_requests WHERE owner_ref = ? AND created_day = ?',
      ).get(ownerRef, day);
      return Number(row?.total || 0);
    },
    async listByOwner(ownerRef) {
      return db.prepare(
        `SELECT ${COLS} FROM praxis_support_requests WHERE owner_ref = ? ORDER BY created_at DESC, id DESC`,
      ).all(ownerRef);
    },
    async listAll() {
      return db.prepare(`
        SELECT ${COLS}
        FROM praxis_support_requests
        ORDER BY CASE WHEN status = 'open' THEN 0 ELSE 1 END, created_at DESC, id DESC
      `).all();
    },
    async create(row) {
      db.prepare(`INSERT INTO praxis_support_requests (${COLS}) VALUES (${PLACEHOLDERS})`)
        .run(...FIELDS.map((field) => row[field]));
      return structuredClone(row);
    },
    async resolve(id, resolvedAt) {
      const current = db.prepare(`SELECT ${COLS} FROM praxis_support_requests WHERE id = ?`).get(id);
      if (!current) return null;
      const stamp = current.status === 'resolved' && current.resolved_at ? current.resolved_at : resolvedAt;
      db.prepare("UPDATE praxis_support_requests SET status = 'resolved', resolved_at = ? WHERE id = ?")
        .run(stamp, id);
      return db.prepare(`SELECT ${COLS} FROM praxis_support_requests WHERE id = ?`).get(id);
    },
    async deleteByOwner(userId, ownerRef) {
      const res = db.prepare('DELETE FROM praxis_support_requests WHERE user_id = ? OR owner_ref = ?')
        .run(userId, ownerRef);
      return res.changes;
    },
  };
}

function firestoreSupportRequests(userDoc, transaction, client) {
  // Coleção de controle no root da instância (preserva isolamento de namespace nos testes do emulador).
  const controlRoot = userDoc.parent?.parent || client;
  const col = controlRoot.collection('supportRequests');
  const read = (target) => (transaction ? transaction.get(target) : target.get());
  const rowOf = (doc) => {
    const data = doc.data();
    originalId(doc.id, data.id);
    return Object.fromEntries(FIELDS.map((field) => [field, data[field] ?? null]));
  };

  return {
    async get(id) {
      const snap = await read(col.doc(documentId(id)));
      return snap.exists ? rowOf(snap) : null;
    },
    async countByOwnerOnDay(ownerRef, day) {
      const snap = await read(col.where('owner_ref', '==', ownerRef).where('created_day', '==', day));
      return snap.docs.length;
    },
    async listByOwner(ownerRef) {
      const snap = await read(col.where('owner_ref', '==', ownerRef));
      return snap.docs
        .map(rowOf)
        .sort((a, b) => compareSqlite(b.created_at, a.created_at) || compareSqlite(b.id, a.id));
    },
    async listAll() {
      const snap = await read(col);
      return sortOwnerQueue(snap.docs.map(rowOf));
    },
    async create(row) {
      const ref = col.doc(documentId(row.id));
      if (transaction) transaction.create(ref, row);
      else await ref.create(row);
      return structuredClone(row);
    },
    async resolve(id, resolvedAt) {
      const ref = col.doc(documentId(id));
      const snap = await read(ref);
      if (!snap.exists) return null;
      const current = rowOf(snap);
      const stamp = current.status === 'resolved' && current.resolved_at ? current.resolved_at : resolvedAt;
      const next = { ...current, status: 'resolved', resolved_at: stamp };
      if (transaction) transaction.update(ref, { status: 'resolved', resolved_at: stamp });
      else await ref.update({ status: 'resolved', resolved_at: stamp });
      return next;
    },
    async deleteByOwner(userId, ownerRef) {
      const [byUser, byOwner] = await Promise.all([
        read(col.where('user_id', '==', userId)),
        read(col.where('owner_ref', '==', ownerRef)),
      ]);
      const refs = new Map();
      for (const doc of [...byUser.docs, ...byOwner.docs]) refs.set(doc.ref.path, doc.ref);
      if (refs.size === 0) return 0;
      if (transaction) {
        for (const ref of refs.values()) transaction.delete(ref);
      } else {
        const batch = client.batch();
        for (const ref of refs.values()) batch.delete(ref);
        await batch.commit();
      }
      return refs.size;
    },
  };
}

export const supportRequestsDomain = {
  name: 'supportRequests',
  spec: () => ({
    get: ['read', (id) => [recordId(id)]],
    countByOwnerOnDay: ['read', (ownerRef, day) => [requireText(ownerRef, 'owner_ref'), requireText(day, 'created_day')]],
    listByOwner: ['read', (ownerRef) => [requireText(ownerRef, 'owner_ref')]],
    listAll: ['read', () => []],
    create: ['write', (input) => [normalizeRow(input)]],
    resolve: ['readwrite', (id, resolvedAt) => [recordId(id), requireText(resolvedAt, 'resolved_at')]],
    deleteByOwner: ['readwrite', (userId, ownerRef) => [requireText(userId, 'user_id'), requireText(ownerRef, 'owner_ref')]],
  }),
  sqlite: sqliteSupportRequests,
  firestore: firestoreSupportRequests,
};

export const DOMAINS = [supportRequestsDomain];
