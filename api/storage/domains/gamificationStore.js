import { GAMIFICATION_PROFILE_ID, GAMIFICATION_STORE_TABLES } from '../../lib/gamificationSchema.js';
import { StorageError } from '../contract.js';
import { businessRow } from '../sqlite/businessTables.js';
import { sqliteFinanceTable } from '../sqlite/financeTable.js';
import { firestoreFinanceTable } from '../firestore/financeTable.js';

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

export const DOMAINS = [
  singletonDomain('gamificationProfile', GAMIFICATION_STORE_TABLES.gamificationProfile, GAMIFICATION_PROFILE_ID),
];
