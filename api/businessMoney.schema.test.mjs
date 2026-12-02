/**
 * Mission Control, fase 3A: subida em banco já existente. Monta o esquema atual (com o da fase 1) num
 * arquivo temporário, guarda colunas e contagens de todas as tabelas, sobe o esquema do dinheiro duas
 * vezes e confere que nada antigo mudou e que as três tabelas novas existem vazias, com as colunas,
 * os NOT NULL e os UNIQUE do contrato.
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
import { initBusinessMoneySchema } from './lib/businessMoneySchema.js';
import { BUSINESS_MONEY_TABLES } from './storage/sqlite/businessMoneyTables.js';

const NEW_TABLES = ['biz_cost_allocations', 'biz_costs', 'biz_receivables'];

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

test('subida em banco existente: tabelas antigas intactas, três tabelas do dinheiro vazias, idempotente', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-biz-money-schema-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'conta.db');
  const first = new Database(file);
  currentSchema(first);
  first.prepare("INSERT INTO tasks (id, title) VALUES ('t1', 'Tarefa que já existia')").run();
  first.prepare("INSERT INTO biz_deals (id, slug, title, type, category, stage, money_confirmed, revision, created_date, updated_date) VALUES ('d1', 'd1', 'Negócio', 'projeto', 'site', 'operacao', 1, 3, 'x', 'x')").run();
  const before = snapshot(first);
  first.close();
  for (const name of NEW_TABLES) assert.equal(before[name], undefined, `${name} não existe antes`);
  assert.ok(before.projects.rows > 0 && before.tasks.rows === 1 && before.biz_deals.rows === 1, 'banco de partida tem dados');

  const db = new Database(file);
  t.after(() => db.close());
  initBusinessMoneySchema(db);
  initBusinessMoneySchema(db);
  const after = snapshot(db);

  for (const [name, info] of Object.entries(before)) assert.deepEqual(after[name], info, `${name} não mudou`);
  assert.deepEqual(Object.keys(after).filter((name) => !before[name]).sort(), NEW_TABLES);
  for (const def of Object.values(BUSINESS_MONEY_TABLES)) {
    const columns = after[def.table].columns;
    assert.equal(after[def.table].rows, 0, `${def.table} nasce vazia`);
    assert.deepEqual(columns.map((c) => [c.name, c.type]), def.columns, `${def.table}: colunas e tipos do contrato`);
    assert.deepEqual(columns.filter((c) => c.notnull || c.pk).map((c) => c.name).sort(), [...def.notNull].sort(), `${def.table}: NOT NULL do contrato`);
  }
  const uniques = (table) => db.prepare(`PRAGMA index_list("${table}")`).all().filter((i) => i.unique && i.origin !== 'pk')
    .map((i) => db.prepare(`PRAGMA index_info("${i.name}")`).all().map((c) => c.name).join(',')).filter((cols) => cols !== 'id').sort();
  assert.deepEqual(uniques('biz_receivables'), ['external_ref']);
  assert.deepEqual(uniques('biz_costs'), ['key']);
  assert.deepEqual(uniques('biz_cost_allocations'), ['cost_id,deal_id']);

  // external_ref: único quando preenchido, vários NULL convivem.
  const receivable = db.prepare(`INSERT INTO biz_receivables (id, deal_id, kind, amount_cents, due_on, status, external_ref, source, created_at, updated_at)
    VALUES (?, 'd1', 'mensalidade', 100, '2026-12-10', 'prevista', ?, 'midas', 'x', 'x')`);
  receivable.run('r1', null);
  receivable.run('r2', null);
  receivable.run('r3', 'pay_1');
  assert.throws(() => receivable.run('r4', 'pay_1'), /UNIQUE/);
  const allocation = db.prepare("INSERT INTO biz_cost_allocations (id, cost_id, deal_id, share_bps, created_at) VALUES (?, 'c1', ?, 100, 'x')");
  allocation.run('a1', 'd1');
  allocation.run('a2', 'd2');
  assert.throws(() => allocation.run('a3', 'd1'), /UNIQUE/, 'um par custo e negócio aparece uma vez só');
});
