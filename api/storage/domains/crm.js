import { createHash } from 'node:crypto';
import { CRM_TABLES } from '../../lib/crmSchema.js';
import { recordId, StorageError } from '../contract.js';
import { documentId } from '../schema.mjs';
import { businessRow, businessPatch, businessQuery } from '../sqlite/businessTables.js';
import { sqliteFinanceTable } from '../sqlite/financeTable.js';
import { firestoreFinanceTable } from '../firestore/financeTable.js';
import { firestoreRecent, recentLimit, sqliteRecent } from '../recentEvents.js';

const ITEM_STATUSES = ['pendente', 'enviando', 'simulado', 'enviado', 'incerto', 'falhou', 'pulado'];
function campaignSummary(rows) {
  return rows.map(({ campaign_id, total, next_attempt_at, ...counts }) => ({ campaign_id, total, next_attempt_at, counts }));
}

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
    ...(reader.summaries ? { summaries: ids => reader.summaries(ids) } : {}),
    ...(reader.page ? { page: (limit, offset) => reader.page(limit, offset) } : {}),
    ...(reader.recent ? { recent: limit => reader.recent(limit) } : {}),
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
  if (name === 'crmCampaignItems') methods.summaries = ['read', (ids) => {
    if (ids === undefined) return [null];
    if (!Array.isArray(ids) || ids.length > 100) throw new StorageError('invalid_campaign_ids');
    return [ids.map(recordId)];
  }];
  if (name === 'crmCampaigns') methods.page = ['read', (limit, offset) => {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0) throw new StorageError('invalid_page');
    return [limit, offset];
  }];
  if (name === 'crmEvents') methods.recent = ['read', recentLimit];
  if (name !== 'crmEvents') methods.patch = ['write', (id, fields) => [recordId(id), businessPatch(def, fields)]];
  if (name === 'crmContacts') methods.remove = ['write', id => [recordId(id)]];
  const sqlite = sqliteFinanceTable(def);
  const firestore = firestoreFinanceTable(name, def);
  const cols = def.columns.map(([col]) => col);
  return {
    name, spec: () => methods,
    sqlite(db) {
      const reader = sqlite(db);
      if (name === 'crmCampaignItems') reader.summaries = async (ids) => {
        if (ids?.length === 0) return [];
        return campaignSummary(db.prepare(`
        SELECT campaign_id, COUNT(*) AS total,
          ${ITEM_STATUSES.map(status => `SUM(CASE WHEN status = '${status}' THEN 1 ELSE 0 END) AS ${status}`).join(', ')},
          MIN(CASE WHEN status = 'pendente' THEN next_attempt_at END) AS next_attempt_at
        FROM crm_campaign_items ${ids ? `WHERE campaign_id IN (${ids.map(() => '?').join(',')})` : ''}
        GROUP BY campaign_id`).all(...(ids ?? [])));
      };
      if (name === 'crmEvents') reader.recent = sqliteRecent(def, db);
      if (name === 'crmCampaigns') reader.page = async (limit, offset) => ({
        rows: db.prepare('SELECT * FROM crm_campaigns ORDER BY updated_date DESC, id DESC LIMIT ? OFFSET ?').all(limit, offset),
        total: db.prepare('SELECT COUNT(*) AS n FROM crm_campaigns').get().n,
      });
      return cached(reader, {
        create: row => db.prepare('INSERT INTO ' + def.table + ' (' + cols.join(',') + ') VALUES (' + cols.map(() => '?').join(',') + ')').run(...cols.map(c => row[c])),
        change: (before, after, fields) => after ? reader.patch(before.id, fields) : reader.remove(before.id),
      }, () => db.inTransaction);
    },
    firestore(user, tx, client) {
      const reader = firestore(user, tx, client);
      if (name === 'crmEvents') reader.recent = firestoreRecent(name, user, tx, reader.project);
      if (name === 'crmCampaignItems') reader.summaries = async (ids) => {
        const counts = new Map();
        for (const item of await reader.list({ account_id: null, campaign_id: null, phone: null, status: null })) {
          if (ids && !ids.includes(item.campaign_id)) continue;
          const row = counts.get(item.campaign_id) ?? { campaign_id: item.campaign_id, total: 0, next_attempt_at: null,
            counts: Object.fromEntries(ITEM_STATUSES.map(status => [status, 0])) };
          row.total++;
          row.counts[item.status]++;
          if (item.status === 'pendente' && item.next_attempt_at && (!row.next_attempt_at || item.next_attempt_at < row.next_attempt_at)) row.next_attempt_at = item.next_attempt_at;
          counts.set(item.campaign_id, row);
        }
        return [...counts.values()];
      };
      if (name === 'crmCampaigns') reader.page = async (limit, offset) => {
        const rows = await reader.list({ status: null });
        rows.sort((a, b) => b.updated_date.localeCompare(a.updated_date) || b.id.localeCompare(a.id));
        return { rows: rows.slice(offset, offset + limit), total: rows.length };
      };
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
