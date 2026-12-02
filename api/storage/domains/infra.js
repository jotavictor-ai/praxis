/**
 * Domínios da infra do Mission Control (monitores e leituras do Argos). Formato de cada item: veja
 * storage/domains/index.js.
 *
 * Os três usam a tabela genérica das finanças (`sqliteFinanceTable` / `firestoreFinanceTable`) sobre as
 * definições de `storage/sqlite/infraTables.js`, como os negócios: mesma consulta, mesma ordem (empate
 * pela ordem de inserção) e `reserve(n)` antes de criar dentro de transação. A linha é validada como a
 * dos negócios (afinidade à risca) e o id determinístico é conferido (`checkOpsIdentity`): é ele que
 * garante a unicidade composta nos dois motores.
 *
 * - `opsMonitors`: sem apagar nesta fase; `id` e `key` não mudam depois de gravados.
 * - `opsMonitorLinks`: entra e sai (troca do conjunto de negócios); não muda.
 * - `opsReadings`: entra e sai (poda das mais antigas); não muda.
 */
import { StorageError, recordId } from '../contract.js';
import { businessRow, businessPatch, businessQuery } from '../sqlite/businessTables.js';
import { INFRA_TABLES, checkOpsIdentity } from '../sqlite/infraTables.js';
import { sqliteFinanceTable } from '../sqlite/financeTable.js';
import { firestoreFinanceTable } from '../firestore/financeTable.js';

function count(value = 1) {
  // Um envio no SQLite cria tudo numa transação: até 100 monitores, 300 leituras e 100 x 20 vínculos.
  if (!Number.isSafeInteger(value) || value < 1 || value > 5000) throw new StorageError('invalid_reservation');
  return [value];
}

function tableDomain(name, methods) {
  const def = INFRA_TABLES[name];
  const all = {
    reserve: ['read', count],
    get: ['read', (key) => [recordId(key)]],
    list: ['read', (query = {}) => [businessQuery(def, query)]],
    create: ['write', (row) => [checkOpsIdentity(name, businessRow(def, row))]],
    patch: ['write', (key, fields) => {
      if (fields && typeof fields === 'object' && Object.hasOwn(fields, 'key')) {
        throw new StorageError('immutable_unique_field', `immutable_unique_field: ${def.table}.key`);
      }
      return [recordId(key), businessPatch(def, fields)];
    }],
    remove: ['write', (key) => [recordId(key)]],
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
  tableDomain('opsMonitors', ['reserve', 'get', 'list', 'create', 'patch']),
  tableDomain('opsMonitorLinks', ['reserve', 'list', 'create', 'remove']),
  tableDomain('opsReadings', ['reserve', 'get', 'list', 'create', 'remove']),
];
