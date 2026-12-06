import { CONTENT_TABLES } from '../../lib/contentSchema.js';
import { recordId } from '../contract.js';
import { businessPatch, businessQuery, businessRow } from '../sqlite/businessTables.js';
import { sqliteFinanceTable } from '../sqlite/financeTable.js';
import { firestoreFinanceTable } from '../firestore/financeTable.js';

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
  return {
    name, spec: () => methods,
    sqlite: sqliteFinanceTable(def),
    firestore: firestoreFinanceTable(name, def),
  };
}

export const DOMAINS = Object.entries(CONTENT_TABLES).map(contentDomain);
