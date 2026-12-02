/**
 * Domínios do Mission Control (negócios). Formato de cada item: veja storage/domains/index.js.
 *
 * Os três usam a tabela genérica das finanças (`sqliteFinanceTable` / `firestoreFinanceTable`) sobre
 * as definições de `storage/sqlite/businessTables.js`: mesma consulta, mesma ordem (empate pela ordem
 * de inserção), UNIQUE do slug como documento-sentinela no Firestore e `reserve(n)` antes de criar
 * dentro de transação. Só a validação da linha é própria (afinidade à risca, códigos `business`).
 *
 * - `bizClients` e `bizDeals`: sem apagar nesta fase; `id` e `slug` não mudam depois de gravados.
 * - `bizEvents`: só inserção (sem alterar nem apagar), com reserva de até 1000 numa transação: desde a
 *   fase 5A o lote do dinheiro também grava por aqui (o antigo `bizMoneyEvents` saiu).
 * - `bizEvents.activity(query)` é a leitura da Atividade (fase 5A): de todos os registros, `created_at` decrescente e, no empate, a inserção mais nova primeiro; filtros
 *   por igualdade (`actor`, `entity_type`, `kind`), `before` exclusivo (cursor = `created_at` do último
 *   item da página anterior) e `limit` de 1 a 100. A página nunca corta um grupo de mesmo `created_at`
 *   (um lote grava vários eventos no mesmo instante): se o item de número `limit` tem irmãos de mesmo
 *   instante, eles vêm junto. Assim o cursor por `created_at` não pula nem repete item.
 */
import { StorageError, recordId } from '../contract.js';
import { compareSqlite } from '../sqliteOrder.js';
import { BUSINESS_TABLES, businessRow, businessPatch, businessQuery } from '../sqlite/businessTables.js';
import { sqliteFinanceTable } from '../sqlite/financeTable.js';
import { firestoreFinanceTable } from '../firestore/financeTable.js';

/** Teto de `reserve(n)` numa transação. Eventos vão até 1000: o lote do Midas grava um por negócio (200) e as propostas retidas. */
const RESERVATION_MAX = { bizClients: 50, bizDeals: 50, bizEvents: 1000 };
const counter = (max) => (value = 1) => {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new StorageError('invalid_reservation');
  return [value];
};

const ACTIVITY_FILTERS = ['actor', 'entity_type', 'kind'];
export const ACTIVITY_MAX_LIMIT = 100;

/** Consulta da atividade: só chaves conhecidas, texto ou ausente nos filtros, `limit` inteiro de 1 a 100. */
function activityQuery(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new StorageError('invalid_business_query');
  for (const key of Object.keys(input)) if (![...ACTIVITY_FILTERS, 'before', 'limit'].includes(key)) throw new StorageError('invalid_business_query');
  const text = (value) => {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string' || value === '') throw new StorageError('invalid_business_query');
    return value;
  };
  const { limit } = input;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > ACTIVITY_MAX_LIMIT) throw new StorageError('invalid_business_query');
  return { ...Object.fromEntries(ACTIVITY_FILTERS.map((key) => [key, text(input[key])])), before: text(input.before), limit };
}

/** Corta a lista já ordenada em `limit`, completando o grupo de mesmo `created_at` do último item. */
function cutPage(rows, limit) {
  if (rows.length <= limit) return rows;
  const edge = rows[limit - 1].created_at;
  let end = limit;
  while (end < rows.length && rows[end].created_at === edge) end += 1;
  return rows.slice(0, end);
}

function sqliteActivity(def, db) {
  return async (query) => {
    const where = [], params = [];
    for (const column of ACTIVITY_FILTERS) if (query[column] !== null) { where.push(`${column} = ?`); params.push(query[column]); }
    if (query.before !== null) { where.push('created_at < ?'); params.push(query.before); }
    const cond = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const order = 'ORDER BY created_at DESC, rowid DESC';
    // created_at do item de número `limit`: a página vai até ele e leva os irmãos de mesmo instante.
    const edge = db.prepare(`SELECT created_at FROM ${def.table} ${cond} ${order} LIMIT 1 OFFSET ?`).pluck().get(...params, query.limit - 1);
    if (edge === undefined) return db.prepare(`SELECT * FROM ${def.table} ${cond} ${order}`).all(...params);
    const bounded = `${cond ? `${cond} AND` : 'WHERE'} created_at >= ?`;
    return db.prepare(`SELECT * FROM ${def.table} ${bounded} ${order}`).all(...params, edge);
  };
}

/** ceiling: lê o recorte dos filtros de igualdade e ordena em memória (sem índice composto no Firestore). */
function firestoreActivity(name, userDoc, transaction, project) {
  return async (query) => {
    let ref = userDoc.collection(name);
    for (const column of ACTIVITY_FILTERS) if (query[column] !== null) ref = ref.where(column, '==', query[column]);
    const snap = await (transaction ? transaction.get(ref) : ref.get());
    const rows = snap.docs.map((doc) => ({ row: project(doc), seq: doc.data()._row ?? 0 }))
      .filter(({ row }) => query.before === null || compareSqlite(row.created_at, query.before) < 0)
      .sort((a, b) => compareSqlite(b.row.created_at, a.row.created_at) || b.seq - a.seq)
      .map(({ row }) => row);
    return cutPage(rows, query.limit);
  };
}

function tableDomain(name, methods) {
  const def = BUSINESS_TABLES[name];
  const uniqueNames = (def.unique ?? []).map((rule) => rule.column);
  const all = {
    reserve: ['read', counter(RESERVATION_MAX[name])],
    get: ['read', (key) => [recordId(key)]],
    findUnique: ['read', (column, value) => {
      if (!uniqueNames.includes(column) || typeof value !== 'string' || value === '') throw new StorageError('invalid_unique_column');
      return [column, value];
    }],
    list: ['read', (query = {}) => [businessQuery(def, query)]],
    create: ['write', (row) => [businessRow(def, row)]],
    patch: ['write', (key, fields) => [recordId(key), businessPatch(def, fields)]],
    activity: ['read', (query) => [activityQuery(query)]],
  };
  const pick = (target) => Object.fromEntries(methods.map((method) => [method, target[method]]));
  const sqlite = sqliteFinanceTable(def), firestore = firestoreFinanceTable(name, def);
  return {
    name,
    spec: () => pick(all),
    sqlite: (db) => pick({ ...sqlite(db), activity: sqliteActivity(def, db) }),
    firestore: (userDoc, transaction, client) => {
      const table = firestore(userDoc, transaction, client);
      return pick({ ...table, activity: firestoreActivity(name, userDoc, transaction, table.project) });
    },
  };
}

export const DOMAINS = [
  tableDomain('bizClients', ['reserve', 'get', 'findUnique', 'list', 'create', 'patch']),
  tableDomain('bizDeals', ['reserve', 'get', 'findUnique', 'list', 'create', 'patch']),
  tableDomain('bizEvents', ['reserve', 'get', 'list', 'create', 'activity']),
];
