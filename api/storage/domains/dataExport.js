import fs from 'node:fs';
import { exportableName, isSensitiveName } from '../../lib/exportPolicy.js';
import { centsToMoney } from '../schema.mjs';
import { compareSqlite } from '../sqliteOrder.js';

const manifestUrl = new URL('../../../docs/migration/schema-manifest.json', import.meta.url);
let definitions;

function exportTables() {
  if (!definitions) {
    const manifest = JSON.parse(fs.readFileSync(manifestUrl, 'utf8'));
    definitions = manifest.tables.filter(t => t.group !== 'identity' && exportableName(t.table)).map(t => {
      const columns = t.columns.filter(c => exportableName(t.table, c.name));
      const keys = columns.filter(c => c.pkPosition).sort((a, b) => a.pkPosition - b.pkPosition);
      return { table: t.table, target: t.target, columns, keys };
    });
  }
  return definitions;
}

// Os históricos podem guardar objetos JSON dentro de texto SQLite. Conserva a
// representação original quando a leitura não encontra uma propriedade privada.
function publicValue(name, value) {
  const text = typeof value === 'string';
  if (text && ((!name.endsWith('_json') && name !== 'snapshot') || !value.includes('{'))) return value;
  if (!text && (value === null || typeof value !== 'object')) return value;
  let changed = false;
  const clean = JSON.parse(text ? value : JSON.stringify(value), (key, item) => {
    if (!isSensitiveName(key)) return item;
    changed = true;
    return undefined;
  });
  if (!changed) return value;
  return text ? JSON.stringify(clean) : clean;
}

function project(def, rows, firestore = false) {
  const result = rows.map(row => Object.fromEntries(def.columns.map(column => {
    const value = row[column.name] ?? null;
    const money = firestore && value !== null && column.targetEncoding === 'integer_cents_exact_conversion';
    return [column.name, money ? centsToMoney(value) : publicValue(column.name, value)];
  })));
  // Ordem das chaves originais, mesmo para IDs codificados no caminho do Firestore.
  return result.sort((a, b) => {
    for (const key of def.keys) {
      const order = compareSqlite(a[key.name], b[key.name]);
      if (order) return order;
    }
    return 0;
  });
}

const quote = name => '"' + name.replaceAll('"', '""') + '"';

function sqlite(db) {
  const snapshot = () => Object.fromEntries(exportTables().map(def => {
    const table = quote(def.table);
    const existing = new Set(db.pragma('table_info(' + table + ')').map(c => c.name));
    // Bancos antigos e de contas novas podem não ter tabelas históricas ou criadas sob demanda.
    if (existing.size === 0) return [def.table, []];
    const columns = def.columns.filter(c => existing.has(c.name)).map(c => quote(c.name));
    const rows = db.prepare('SELECT ' + (columns.join(', ') || '1') + ' FROM ' + table).all();
    return [def.table, project(def, rows)];
  }));
  return { read: () => db.inTransaction ? snapshot() : db.transaction(snapshot).deferred() };
}

function firestore(user, transaction, client) {
  async function snapshot(tx) {
    const root = user.parent.parent ?? client;
    const result = {};
    for (const def of exportTables()) {
      const [namespace, , collection] = def.target.split(/[ /]/);
      const owner = namespace === 'privateArchive' ? root.collection(namespace).doc(user.id) : user;
      const query = owner.collection(collection).select(...def.columns.map(c => c.name));
      const rows = (await tx.get(query)).docs.map(doc => doc.data());
      result[def.table] = project(def, rows, true);
    }
    return result;
  }
  return { read: () => transaction ? snapshot(transaction) : client.runTransaction(snapshot, { readOnly: true }) };
}

export const dataExportDomain = {
  name: 'dataExport', spec: () => ({ read: ['read', () => []] }), sqlite, firestore,
};
