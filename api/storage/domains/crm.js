import { createHash } from 'node:crypto';
import { CRM_TABLES } from '../../lib/crmSchema.js';
import { recordId, StorageError } from '../contract.js';
import { documentId } from '../schema.mjs';
import { businessRow, businessPatch, businessQuery } from '../sqlite/businessTables.js';
import { sqliteFinanceTable } from '../sqlite/financeTable.js';
import { firestoreFinanceTable } from '../firestore/financeTable.js';

// Uma sentinela por chave natural. NULL em qualquer parte não participa do UNIQUE do SQLite.
function uniqueIds(def, row) {
  if (!row) return [];
  return def.keys.filter(cols => cols.every(col => row[col] !== null)).map(cols => {
    const digest = createHash('sha256').update(JSON.stringify(cols.map(col => row[col]))).digest('hex');
    return [def.table, ...cols, digest].join('.');
  });
}

// Dentro da transação, atualizar/apagar exige ter lido a linha. Isso permite liberar uma chave
// antiga e reservar a nova no mesmo commit, mesmo quando há várias mudanças no lote.
function cached(reader, writer, inTransaction) {
  const rows = new Map();
  const remember = row => { if (inTransaction() && row) rows.set(row.id, row); return row; };
  async function previous(id) {
    if (inTransaction() && !rows.has(id)) throw new StorageError('crm_read_required');
    const row = inTransaction() ? rows.get(id) : await reader.get(id);
    if (!row) throw new StorageError('not_found');
    return row;
  }
  return {
    get: async id => {
      const row = await reader.get(id);
      if (inTransaction()) rows.set(id, row);
      return row;
    },
    list: async query => (await reader.list(query)).map(remember),
    create: async row => { await writer.create(row); return remember(row); },
    patch: async (id, fields) => {
      const before = await previous(id);
      const after = { ...before, ...fields };
      await writer.change(before, after, fields);
      return remember(after);
    },
    remove: async id => { const before = await previous(id); await writer.change(before, null); rows.delete(id); },
  };
}

export function makeCrmDomain(name, def) {
  const methods = {
    get: ['read', id => [recordId(id)]],
    list: ['read', (query = {}) => [businessQuery(def, query)]],
    create: ['write', row => [businessRow(def, row)]],
  };
  if (name !== 'crmEvents') methods.patch = ['write', (id, fields) => [recordId(id), businessPatch(def, fields)]];
  if (name === 'crmContacts') methods.remove = ['write', id => [recordId(id)]];
  const sqlite = sqliteFinanceTable(def);
  const firestore = firestoreFinanceTable(name, def);
  const cols = def.columns.map(([col]) => col);
  return {
    name, spec: () => methods,
    sqlite(db) {
      const reader = sqlite(db);
      return cached(reader, {
        create: row => db.prepare('INSERT INTO ' + def.table + ' (' + cols.join(',') + ') VALUES (' + cols.map(() => '?').join(',') + ')').run(...cols.map(c => row[c])),
        change: (before, after, fields) => after ? reader.patch(before.id, fields) : reader.remove(before.id),
      }, () => db.inTransaction);
    },
    firestore(user, tx, client) {
      const reader = firestore(user, tx, client);
      const ref = id => user.collection(name).doc(documentId(id));
      const key = id => user.collection('uniqueKeys').doc(id);
      const write = (tr, before, after) => {
        const oldKeys = uniqueIds(def, before), newKeys = uniqueIds(def, after);
        for (const id of oldKeys) if (!newKeys.includes(id)) tr.delete(key(id));
        for (const id of newKeys) if (!oldKeys.includes(id)) tr.create(key(id), { record_id: after.id });
        if (!after) tr.delete(ref(before.id));
        else if (!before) tr.create(ref(after.id), after);
        else tr.update(ref(after.id), after);
      };
      const repo = cached(reader, {
        create: row => tx ? write(tx, null, row) : client.runTransaction(async tr => { write(tr, null, row); }),
        change: (before, after) => write(tx, before, after),
      }, () => Boolean(tx));
      if (!tx) {
        // A leitura e a troca das chaves precisam pertencer à mesma transação.
        for (const method of ['patch','remove']) repo[method] = (id, ...args) => client.runTransaction(async tr => {
          const inner = this.firestore(user, tr, client);
          if (!await inner.get(id)) throw new StorageError('not_found');
          return inner[method](id, ...args);
        });
      }
      return repo;
    },
  };
}

export const DOMAINS = Object.entries(CRM_TABLES).map(([name, def]) => makeCrmDomain(name, def));
