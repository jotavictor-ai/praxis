import { createHash } from 'node:crypto';
import { StorageError, recordId } from '../contract.js';
import { businessRow } from '../sqlite/businessTables.js';
import { sqliteFinanceTable } from '../sqlite/financeTable.js';
import { firestoreFinanceTable } from '../firestore/financeTable.js';

// O documento tem a mesma identidade que o UNIQUE no banco de cada conta.
// O hash deixa a URL da inscrição e os nomes dos itens fora dos caminhos.
const digest = value => createHash('sha256').update(value).digest('base64url');
export const subscriptionId = endpoint => digest(endpoint);
export const deliveryId = ({ kind, item_id, local_date, item_time }) =>
  digest(JSON.stringify([kind, item_id, local_date, kind === 'closing' ? '' : item_time]));

export const DEFAULT_PUSH_ROW = Object.freeze({
  id: 'default', tasks_enabled: 1, lead_minutes: 10, habits_enabled: 1, closing_enabled: 0,
  closing_time: '20:30', quiet_start: '22:00', quiet_end: '07:00', last_test_at: null,
});

function domain(name, fields, { integers = [], nullable = [], identity, list = false, singleton = false }) {
  const def = {
    table: name.replace(/[A-Z]/g, c => '_' + c.toLowerCase()),
    columns: fields.map(key => [key, integers.includes(key) ? 'INTEGER' : 'TEXT']),
    notNull: fields.filter(key => !nullable.includes(key)), money: [], filters: [], order: [{ col: 'id' }],
  };
  const methods = {
    get: ['read', singleton ? () => ['default'] : id => [recordId(id)]],
    save: ['write', input => {
      const row = businessRow(def, input);
      if (row.id !== identity(row)) throw new StorageError('invalid_push_identity');
      return [row];
    }],
  };
  if (list) {
    methods.list = ['read', () => [{}]];
    methods.remove = ['write', id => [recordId(id)]];
  }
  const expose = table => ({
    get: table.get, save: table.upsert, ...(list ? { list: table.list, remove: table.remove } : {}),
  });
  const sql = sqliteFinanceTable(def);
  const firestore = firestoreFinanceTable(name, def);
  return { name, spec: () => methods, sqlite: db => expose(sql(db)), firestore: (...args) => expose(firestore(...args)) };
}

export const DOMAINS = [
  domain('pushSubscriptions', ['id', 'endpoint', 'p256dh', 'auth', 'device_label', 'generation', 'created_at',
    'last_success_at', 'failure_count', 'disabled_at'], {
    identity: row => subscriptionId(row.endpoint), list: true, integers: ['failure_count'], nullable: ['last_success_at', 'disabled_at'],
  }),
  domain('pushDeliveries', ['id', 'kind', 'item_id', 'local_date', 'item_time', 'sent_at', 'result', 'devices_json'], {
    identity: deliveryId,
  }),
  domain('pushPreferences', Object.keys(DEFAULT_PUSH_ROW), {
    identity: () => 'default', singleton: true, integers: ['tasks_enabled', 'lead_minutes', 'habits_enabled', 'closing_enabled'], nullable: ['last_test_at'],
  }),
];
