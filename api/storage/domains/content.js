import { CONTENT_TABLES } from '../../lib/contentSchema.js';
import { recordId } from '../contract.js';
import { businessPatch, businessQuery, businessRow } from '../sqlite/businessTables.js';
import { sqliteFinanceTable } from '../sqlite/financeTable.js';
import { firestoreFinanceTable } from '../firestore/financeTable.js';
import { firestoreRecent, recentLimit, sqliteRecent } from '../recentEvents.js';

function contentDomain([name, def]) {
  const methods = {
    reserve: ['read', () => [1]],
    get: ['read', id => [recordId(id)]],
    list: ['read', (query = {}) => [businessQuery(def, query)]],
    create: ['write', row => [businessRow(def, row)]],
  };
  if (name === 'contentCards') {
    methods.patch = ['write', (id, fields) => [recordId(id), businessPatch(def, fields)]];
  }
  if (name !== 'contentEvents') {
    return { name, spec: () => methods, sqlite: sqliteFinanceTable(def), firestore: firestoreFinanceTable(name, def) };
  }
  // Histórico: leitura limitada dos mais novos para a governança (sem ler a tabela inteira).
  methods.recent = ['read', recentLimit];
  const sqlite = sqliteFinanceTable(def), firestore = firestoreFinanceTable(name, def);
  return {
    name, spec: () => methods,
    sqlite: (db) => ({ ...sqlite(db), recent: sqliteRecent(def, db) }),
    firestore: (userDoc, transaction, client) => {
      const table = firestore(userDoc, transaction, client);
      return { ...table, recent: firestoreRecent(name, userDoc, transaction, table.project) };
    },
  };
}

export const DOMAINS = Object.entries(CONTENT_TABLES).map(contentDomain);
