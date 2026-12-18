/**
 * Mission Control, fase 4A: subida em banco já existente. Monta o esquema atual num arquivo temporário
 * (mesma sequência do `prepareUserData` do servidor, com as sementes do dono e as tabelas de negócios),
 * guarda as colunas e as contagens de todas as tabelas, sobe o esquema da infra duas vezes e confere que
 * nada antigo mudou e que as três tabelas novas existem vazias, com as colunas e a unicidade do contrato.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { initializeDatabase } from './lib/dbInit.js';
import { initCaptureQueueSchema } from './captureQueue.js';
import { initPurchaseSchema } from './purchaseList.js';
import { initFinanceSchema, seedFinanceIfEmpty } from './finance.js';
import { initProjectsSchema, seedProjectsIfEmpty } from './projects.js';
import { initContinuityGuidanceSchema } from './continuityGuidance.js';
import { initTaskCalendarQueueSchema } from './lib/taskCalendarQueue.js';
import { initDayRolloverSchema } from './lib/dayRollover.js';
import { initAuthSchema } from './praxisAuth.js';
import { initBusinessSchema } from './lib/businessSchema.js';
import { initInfraSchema } from './lib/infraSchema.js';
import { INFRA_TABLES } from './storage/sqlite/infraTables.js';

const manifest = () => JSON.parse(fs.readFileSync(new URL('../docs/migration/schema-manifest.json', import.meta.url), 'utf8'));

const NEW_TABLES = ['ops_monitor_links', 'ops_monitors', 'ops_readings'];

function currentSchema(db) {
  initializeDatabase(db);
  initCaptureQueueSchema(db);
  initPurchaseSchema(db);
  initFinanceSchema(db);
  seedFinanceIfEmpty(db);
  initProjectsSchema(db);
  initContinuityGuidanceSchema(db);
  initTaskCalendarQueueSchema(db);
  initDayRolloverSchema(db);
  initBusinessSchema(db);
  seedProjectsIfEmpty(db);
  initAuthSchema(db);
}

function snapshot(db) {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").pluck().all();
  return Object.fromEntries(tables.map((name) => [name, {
    columns: db.prepare(`PRAGMA table_info("${name}")`).all(),
    indexes: db.prepare(`PRAGMA index_list("${name}")`).all(),
    rows: db.prepare(`SELECT COUNT(*) FROM "${name}"`).pluck().get(),
  }]));
}

test('subida em banco existente: tabelas antigas intactas, três tabelas de infra novas e vazias, idempotente', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-infra-schema-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'conta.db');
  const first = new Database(file);
  currentSchema(first);
  first.prepare("INSERT INTO tasks (id, title) VALUES ('t1', 'Tarefa que já existia')").run();
  first.prepare("INSERT INTO biz_clients (id, slug, name, kind, status, revision, created_date, updated_date) VALUES ('c1', 'c1', 'Cliente', 'empresa', 'ativo', 0, 'x', 'x')").run();
  const before = snapshot(first);
  first.close();
  for (const name of NEW_TABLES) assert.equal(before[name], undefined, `${name} não existe antes`);
  assert.ok(before.projects.rows > 0 && before.tasks.rows === 1 && before.biz_clients.rows === 1, 'banco de partida tem dados');

  const db = new Database(file);
  t.after(() => db.close());
  initInfraSchema(db);
  initInfraSchema(db);
  const after = snapshot(db);

  for (const [name, info] of Object.entries(before)) assert.deepEqual(after[name], info, `${name} não mudou`);
  assert.deepEqual(Object.keys(after).filter((name) => !before[name]).sort(), NEW_TABLES);
  for (const def of Object.values(INFRA_TABLES)) {
    const columns = after[def.table].columns;
    assert.equal(after[def.table].rows, 0, `${def.table} nasce vazia`);
    assert.deepEqual(columns.map((c) => [c.name, c.type]), def.columns, `${def.table}: colunas e tipos do contrato`);
    assert.deepEqual(columns.filter((c) => c.notnull || c.pk).map((c) => c.name).sort(), [...def.notNull].sort(), `${def.table}: NOT NULL do contrato`);
  }
  const uniques = (table) => db.prepare(`PRAGMA index_list("${table}")`).all().filter((i) => i.unique && i.origin === 'u')
    .map((i) => db.prepare(`PRAGMA index_info("${i.name}")`).all().map((c) => c.name).join(','));
  assert.deepEqual(uniques('ops_monitors'), ['key']);
  assert.deepEqual(uniques('ops_monitor_links'), ['monitor_id,deal_id']);
  assert.deepEqual(uniques('ops_readings'), ['monitor_id,checked_at']);
  const insertReading = db.prepare("INSERT INTO ops_readings (id, monitor_id, status, summary, checked_at, received_at, source) VALUES (?, 'm', 'ok', 's', 't', 't', 'argos')");
  insertReading.run('r1');
  assert.throws(() => insertReading.run('r2'), /UNIQUE/, 'mesmo (monitor, checked_at) com outro id também é recusado pelo SQLite');
});

test('manifesto de esquema: tabelas da infra com colunas, NOT NULL, unicidade e caminho no Firestore do contrato', () => {
  const camel = (name) => name.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
  const uniques = { ops_monitors: ['key'], ops_monitor_links: ['monitor_id,deal_id'], ops_readings: ['monitor_id,checked_at'] };
  const rows = manifest().tables;
  for (const def of Object.values(INFRA_TABLES)) {
    const row = rows.find((r) => r.table === def.table);
    assert.ok(row, def.table);
    assert.equal(row.group, 'infra');
    assert.equal(row.presentAtCapture, false);
    assert.equal(row.optionalLazy, false);
    assert.equal(row.target, `users/{uid}/${camel(def.table)}/{stableId}`);
    assert.deepEqual(row.columns.map((c) => [c.name, c.sqlType]), def.columns);
    assert.deepEqual(row.columns.filter((c) => !c.nullable).map((c) => c.name).sort(), [...def.notNull].sort());
    assert.deepEqual(row.indexes.filter((i) => i.unique && !i.columns.includes('id')).map((i) => i.columns.join(',')), uniques[def.table]);
    assert.ok(row.cutoverPolicy && row.firestoreIndexDesign);
  }
  // As três da infra entraram juntas e em ordem; tabelas de fases depois delas vêm a seguir (não reordena).
  const order = rows.map((r) => r.table);
  const at = order.indexOf('ops_monitors');
  assert.deepEqual(order.slice(at, at + 3), ['ops_monitors', 'ops_monitor_links', 'ops_readings'], 'acrescentadas juntas e em ordem');
});
