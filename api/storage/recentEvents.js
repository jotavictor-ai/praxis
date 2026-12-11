/**
 * Leitura limitada dos eventos mais novos (`recent(limit)`), usada pela Central de Governança.
 * Ordem: `created_at` decrescente e, no empate, a inserção mais nova primeiro (rowid no SQLite,
 * `_row` no Firestore). `limit` inteiro de 1 a 100.
 */
import { StorageError } from './contract.js';
import { compareSqlite } from './sqliteOrder.js';

export const RECENT_MAX_LIMIT = 100;

export function recentLimit(limit) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > RECENT_MAX_LIMIT) throw new StorageError('invalid_recent_limit');
  return [limit];
}

export const sqliteRecent = (def, db) => async (limit) =>
  db.prepare(`SELECT * FROM ${def.table} ORDER BY created_at DESC, rowid DESC LIMIT ?`).all(limit);

/** Firestore: índice simples em created_at; o empate pelo `_row` é resolvido em memória dentro do recorte. */
export const firestoreRecent = (name, userDoc, transaction, project) => async (limit) => {
  const query = userDoc.collection(name).orderBy('created_at', 'desc').limit(limit);
  const snap = await (transaction ? transaction.get(query) : query.get());
  return snap.docs.map((doc) => ({ row: project(doc), seq: doc.data()._row ?? 0 }))
    .sort((a, b) => compareSqlite(b.row.created_at, a.row.created_at) || b.seq - a.seq)
    .map(({ row }) => row);
};
