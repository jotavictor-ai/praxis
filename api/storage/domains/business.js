/**
 * Domínios do Mission Control (negócios). Formato de cada item: veja storage/domains/index.js.
 *
 * Os três usam a tabela genérica das finanças (`sqliteFinanceTable` / `firestoreFinanceTable`) sobre
 * as definições de `storage/sqlite/businessTables.js`: mesma consulta, mesma ordem (empate pela ordem
 * de inserção), UNIQUE do slug como documento-sentinela no Firestore e `reserve(n)` antes de criar
 * dentro de transação. Só a validação da linha é própria (afinidade à risca, códigos `business`).
 *
 * - `bizClients` e `bizDeals`: sem apagar nesta fase; `id` e `slug` não mudam depois de gravados.
 * - `bizEvents`: só inserção (sem alterar nem apagar).
 */
import { StorageError, recordId } from '../contract.js';
import { BUSINESS_TABLES, businessRow, businessPatch, businessQuery } from '../sqlite/businessTables.js';
import { sqliteFinanceTable } from '../sqlite/financeTable.js';
import { firestoreFinanceTable } from '../firestore/financeTable.js';

function count(value = 1) {
  if (!Number.isSafeInteger(value) || value < 1 || value > 50) throw new StorageError('invalid_reservation');
  return [value];
}

function tableDomain(name, methods) {
  const def = BUSINESS_TABLES[name];
  const uniqueNames = (def.unique ?? []).map((rule) => rule.column);
  const all = {
    reserve: ['read', count],
    get: ['read', (key) => [recordId(key)]],
    findUnique: ['read', (column, value) => {
      if (!uniqueNames.includes(column) || typeof value !== 'string' || value === '') throw new StorageError('invalid_unique_column');
      return [column, value];
    }],
    list: ['read', (query = {}) => [businessQuery(def, query)]],
    create: ['write', (row) => [businessRow(def, row)]],
    patch: ['write', (key, fields) => [recordId(key), businessPatch(def, fields)]],
  };
  const pick = (target) => Object.fromEntries(methods.map((method) => [method, target[method]]));
  const sqlite = sqliteFinanceTable(def), firestore = firestoreFinanceTable(name, def);
  return {
    name,
    spec: () => pick(all),
    sqlite: (db) => pick(sqlite(db)),
    firestore: (userDoc, transaction, client) => pick(firestore(userDoc, transaction, client)),
  };
}

export const DOMAINS = [
  tableDomain('bizClients', ['reserve', 'get', 'findUnique', 'list', 'create', 'patch']),
  tableDomain('bizDeals', ['reserve', 'get', 'findUnique', 'list', 'create', 'patch']),
  tableDomain('bizEvents', ['reserve', 'get', 'list', 'create']),
];
