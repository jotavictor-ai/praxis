/**
 * Domínios do dinheiro do negócio (Mission Control, fase 3A). Formato de cada item: veja
 * storage/domains/index.js.
 *
 * Os três usam a tabela genérica das finanças (`sqliteFinanceTable` / `firestoreFinanceTable`) sobre as
 * definições de `storage/sqlite/businessMoneyTables.js`, como a fase 1: mesma consulta, mesma ordem
 * (empate pela ordem de inserção), UNIQUE como documento-sentinela no Firestore e `reserve(n)` antes de
 * criar dentro de transação. A validação da linha é a da fase 1 (afinidade à risca).
 *
 * - `bizReceivables`: sem apagar. `patch(id, campos, externalRefAnterior)` também troca o `external_ref`
 *   (único): no Firestore o sentinela antigo sai e o novo entra no mesmo commit.
 * - `bizCosts`: sem apagar; `key` não muda.
 * - `bizCostAllocations`: o id é o par custo e negócio; `patch` só muda a fração; `remove` apaga (trocar
 *   o rateio de um custo).
 * - `bizMoneyEvents`: só `reserve` e `create`, sobre a MESMA tabela e a mesma coleção de `bizEvents`
 *   (mesma sequência de inserção). Existe porque o envio do Midas pode gerar até um evento por negócio
 *   do lote (200) numa transação, e a reserva de `bizEvents` (fase 1) vai até 50. Leitura continua por
 *   `bizEvents`. Não use os dois para criar na mesma transação: cada um reservaria a sua faixa.
 */
import { StorageError, recordId } from '../contract.js';
import { documentId } from '../schema.mjs';
import { sqliteStoredText } from '../sqliteSemantics.js';
import { BUSINESS_TABLES, businessRow, businessPatch, businessQuery } from '../sqlite/businessTables.js';
import { BUSINESS_MONEY_TABLES, checkAllocationRow, allocationPatch, receivablePatch } from '../sqlite/businessMoneyTables.js';
import { sqliteFinanceTable } from '../sqlite/financeTable.js';
import { firestoreFinanceTable } from '../firestore/financeTable.js';

/** Reserva até 1000 (o envio do Midas grava até 500 parcelas numa transação do SQLite). */
const MAX_RESERVATION = 1000;
function count(value = 1) {
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_RESERVATION) throw new StorageError('invalid_reservation');
  return [value];
}

function baseSpec(def) {
  const uniqueNames = (def.unique ?? []).map((rule) => rule.column);
  return {
    reserve: ['read', count],
    get: ['read', (key) => [recordId(key)]],
    findUnique: ['read', (column, value) => {
      if (!uniqueNames.includes(column) || typeof value !== 'string' || value === '') throw new StorageError('invalid_unique_column');
      return [column, value];
    }],
    list: ['read', (query = {}) => [businessQuery(def, query)]],
    create: ['write', (row) => [businessRow(def, row)]],
    patch: ['write', (key, fields) => [recordId(key), businessPatch(def, fields)]],
    remove: ['write', (key) => [recordId(key)]],
  };
}

/** Troca do `external_ref` no Firestore: sentinela antigo apagado, novo criado, documento alterado. */
function firestoreReceivables(name, def) {
  const make = firestoreFinanceTable(name, def);
  return (userDoc, transaction, client) => {
    const table = make(userDoc, transaction, client);
    const sentinel = (value) => userDoc.collection('uniqueKeys').doc(documentId(`${name}.external_ref:${sqliteStoredText(value)}`));
    const apply = (tx, target, key, fields, previous) => {
      if (Object.hasOwn(fields, 'external_ref') && fields.external_ref !== previous) {
        if (previous !== null) tx.delete(sentinel(previous));
        if (fields.external_ref !== null) {
          tx.create(sentinel(fields.external_ref), {
            domain: name, field: 'external_ref', value: sqliteStoredText(fields.external_ref), record_id: sqliteStoredText(key),
          });
        }
      }
      return target.patch(key, fields);
    };
    return {
      ...table,
      async patch(key, fields, previous) {
        if (transaction) return apply(transaction, table, key, fields, previous);
        return client.runTransaction(async (tx) => {
          const own = make(userDoc, tx, client);
          if (!(await own.get(key))) throw new StorageError('not_found');
          return apply(tx, own, key, fields, previous);
        }, { maxAttempts: 5 });
      },
    };
  };
}

function domain(name, { def, methods, spec = {}, sqlite = (table) => table, firestore = firestoreFinanceTable, collection = name }) {
  const all = { ...baseSpec(def), ...spec };
  const pick = (target) => Object.fromEntries(methods.map((method) => [method, target[method]]));
  const sqliteTable = sqliteFinanceTable(def), firestoreTable = firestore(collection, def);
  return {
    name,
    spec: () => pick(all),
    sqlite: (db) => pick(sqlite(sqliteTable(db))),
    firestore: (userDoc, transaction, client) => pick(firestoreTable(userDoc, transaction, client)),
  };
}

const { bizReceivables, bizCosts, bizCostAllocations } = BUSINESS_MONEY_TABLES;

export const DOMAINS = [
  domain('bizReceivables', {
    def: bizReceivables,
    methods: ['reserve', 'get', 'findUnique', 'list', 'create', 'patch'],
    spec: { patch: ['write', (key, fields, previous) => [recordId(key), ...receivablePatch(bizReceivables, fields, previous)]] },
    sqlite: (table) => ({ ...table, patch: (key, fields) => table.patch(key, fields) }),
    firestore: firestoreReceivables,
  }),
  domain('bizCosts', { def: bizCosts, methods: ['reserve', 'get', 'findUnique', 'list', 'create', 'patch'] }),
  domain('bizCostAllocations', {
    def: bizCostAllocations,
    methods: ['reserve', 'get', 'list', 'create', 'patch', 'remove'],
    spec: {
      create: ['write', (row) => [checkAllocationRow(businessRow(bizCostAllocations, row))]],
      patch: ['write', (key, fields) => [recordId(key), allocationPatch(bizCostAllocations, fields)]],
    },
  }),
  domain('bizMoneyEvents', { def: BUSINESS_TABLES.bizEvents, methods: ['reserve', 'create'], collection: 'bizEvents' }),
];
