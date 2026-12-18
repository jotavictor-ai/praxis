import { GAMIFICATION_PROFILE_ID, GAMIFICATION_STORE_TABLES } from '../../lib/gamificationSchema.js';
import { StorageError, recordId } from '../contract.js';
import { documentId, originalId } from '../schema.mjs';
import { compareSqlite } from '../sqliteOrder.js';
import { businessRow } from '../sqlite/businessTables.js';
import { sqliteFinanceTable } from '../sqlite/financeTable.js';
import { firestoreFinanceTable } from '../firestore/financeTable.js';

const COIN_FIELDS = GAMIFICATION_STORE_TABLES.coinEvents.columns.map(([name]) => name);

function singletonDomain(name, def, fixedId) {
  const sql = sqliteFinanceTable(def);
  const firestore = firestoreFinanceTable(name, def);
  const expose = (table) => ({ get: table.get, save: table.upsert });
  return {
    name,
    spec: () => ({
      get: ['read', () => [fixedId]],
      save: ['write', (input) => {
        const row = businessRow(def, input);
        if (row.id !== fixedId) throw new StorageError('invalid_gamification_identity');
        return [row];
      }],
    }),
    sqlite: (db) => expose(sql(db)),
    firestore: (...args) => expose(firestore(...args)),
  };
}

function sqliteCoinEvents(db) {
  const cols = COIN_FIELDS.join(', ');
  return {
    async list() {
      return db.prepare(`SELECT ${cols} FROM coin_events ORDER BY created_date, id`).all();
    },
    async create(row) {
      db.prepare(`INSERT INTO coin_events (${cols}) VALUES (${COIN_FIELDS.map(() => '?').join(', ')})`)
        .run(...COIN_FIELDS.map((field) => row[field]));
      return structuredClone(row);
    },
    async reverseActive(id, _type, _sourceId, stamp) {
      const res = db.prepare('UPDATE coin_events SET reversed_date = ? WHERE id = ?').run(stamp, id);
      if (!res.changes) throw new StorageError('not_found');
    },
  };
}

function firestoreCoinEvents(userDoc, transaction, client) {
  const col = userDoc.collection('coinEvents');
  const keys = userDoc.collection('uniqueKeys');
  const read = (target) => (transaction ? transaction.get(target) : target.get());
  const keyRef = (type, id) => keys.doc(documentId(`coinEvents.active:${JSON.stringify([type, id])}`));
  const created = new Set();
  const released = new Set();
  const rowOf = (doc) => {
    const row = doc.data();
    originalId(doc.id, row.id);
    return Object.fromEntries(COIN_FIELDS.map((field) => [field, row[field] ?? null]));
  };
  return {
    async list() {
      const docs = (await read(col)).docs.map(rowOf);
      return docs.sort((a, b) => compareSqlite(a.created_date, b.created_date) || compareSqlite(a.id, b.id));
    },
    async create(row) {
      const ref = col.doc(documentId(row.id));
      const sentinel = row.reversed_date === null ? keyRef(row.source_type, row.source_id) : null;
      const marker = { domain: 'coinEvents', field: 'source_type,source_id', value: [row.source_type, row.source_id].join('\u0000'), record_id: row.id };
      if (transaction) {
        for (const target of [ref, sentinel].filter(Boolean)) {
          if (created.has(target.path)) throw new StorageError('already_exists');
          created.add(target.path);
        }
        if (sentinel) {
          if (released.delete(sentinel.path)) transaction.set(sentinel, marker);
          else transaction.create(sentinel, marker);
        }
        transaction.create(ref, row);
      } else {
        const batch = client.batch();
        if (sentinel) batch.create(sentinel, marker);
        await batch.create(ref, row).commit();
      }
      return structuredClone(row);
    },
    async reverseActive(id, type, sourceId, stamp) {
      const ref = col.doc(documentId(id));
      const sentinel = keyRef(type, sourceId);
      if (transaction) {
        transaction.update(ref, { reversed_date: stamp });
        transaction.delete(sentinel);
        released.add(sentinel.path);
      } else {
        const batch = client.batch();
        batch.update(ref, { reversed_date: stamp });
        batch.delete(sentinel);
        await batch.commit();
      }
    },
  };
}

const SHOP_FIELDS = GAMIFICATION_STORE_TABLES.shopInventory.columns.map(([name]) => name);

function sqliteShopInventory(db) {
  const cols = SHOP_FIELDS.join(', ');
  return {
    async get(id) {
      return db.prepare(`SELECT ${cols} FROM shop_inventory WHERE id = ?`).get(id) ?? null;
    },
    async list() {
      return db.prepare(`SELECT ${cols} FROM shop_inventory ORDER BY acquired_at, id`).all();
    },
    async create(row) {
      db.prepare(`INSERT INTO shop_inventory (${cols}) VALUES (${SHOP_FIELDS.map(() => '?').join(', ')})`)
        .run(...SHOP_FIELDS.map((field) => row[field]));
      return structuredClone(row);
    },
  };
}

function firestoreShopInventory(userDoc, transaction) {
  const col = userDoc.collection('shopInventory');
  const read = (target) => (transaction ? transaction.get(target) : target.get());
  const rowOf = (doc) => {
    const row = doc.data();
    originalId(doc.id, row.id);
    return Object.fromEntries(SHOP_FIELDS.map((field) => [field, row[field] ?? null]));
  };
  return {
    async get(id) {
      const snap = await read(col.doc(documentId(id)));
      return snap.exists ? rowOf(snap) : null;
    },
    async list() {
      const docs = (await read(col)).docs.map(rowOf);
      return docs.sort((a, b) => compareSqlite(a.acquired_at, b.acquired_at) || compareSqlite(a.id, b.id));
    },
    async create(row) {
      const ref = col.doc(documentId(row.id));
      if (transaction) transaction.create(ref, row);
      else await ref.create(row);
      return structuredClone(row);
    },
  };
}

function shopInventoryDomain() {
  const def = GAMIFICATION_STORE_TABLES.shopInventory;
  return {
    name: 'shopInventory',
    spec: () => ({
      get: ['read', (id) => [recordId(id)]],
      list: ['read', () => []],
      create: ['write', (input) => [businessRow(def, input)]],
    }),
    sqlite: sqliteShopInventory,
    firestore: firestoreShopInventory,
  };
}

function coinEventsDomain() {
  const def = GAMIFICATION_STORE_TABLES.coinEvents;
  const textKey = (v) => {
    if (typeof v !== 'string' || !v.length) throw new StorageError('invalid_value');
    return v;
  };
  return {
    name: 'coinEvents',
    spec: () => ({
      list: ['read', () => []],
      create: ['write', (input) => [businessRow(def, input)]],
      reverseActive: ['write', (id, type, sourceId, stamp) => [recordId(id), textKey(type), textKey(sourceId), textKey(stamp)]],
    }),
    sqlite: sqliteCoinEvents,
    firestore: firestoreCoinEvents,
  };
}

export const DOMAINS = [
  singletonDomain('gamificationProfile', GAMIFICATION_STORE_TABLES.gamificationProfile, GAMIFICATION_PROFILE_ID),
  coinEventsDomain(),
  shopInventoryDomain(),
];
