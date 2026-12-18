import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CRM_TABLES, DISPATCH_TABLES } from '../lib/crmSchema.js';
import { BUSINESS_TABLES } from '../storage/sqlite/businessTables.js';
import { BUSINESS_MONEY_TABLES } from '../storage/sqlite/businessMoneyTables.js';
const manifest=()=>JSON.parse(fs.readFileSync(new URL('../../docs/migration/schema-manifest.json',import.meta.url),'utf8'));
test('all captured tables, three lazy tables and the Mission Control tables have explicit destination',()=>{
 const rows=manifest().tables;
 assert.equal(rows.length,104);assert.equal(new Set(rows.map(r=>r.table)).size,104);
 assert.equal(rows.filter(r=>r.presentAtCapture).length,56);
 assert.deepEqual(rows.filter(r=>r.optionalLazy).map(r=>r.table).sort(),['alfred_payment_receipts','finance_obligation_confirmations','finance_obligation_requests']);
 assert.deepEqual(rows.filter(r=>!r.presentAtCapture&&!r.optionalLazy).map(r=>r.table).sort(),['biz_clients','biz_cost_allocations','biz_costs','biz_deals','biz_events','biz_receivables','coin_events','content_cards','content_events','crm_accounts','crm_campaign_items','crm_campaigns','crm_contacts','crm_events','crm_goals','crm_imports','crm_inbound','crm_purchases','crm_send_days','gamification_profile','ops_monitor_links','ops_monitors','ops_readings','praxis_access_requests','praxis_account_deletions','praxis_ai_usage','praxis_billing_events','praxis_devices','praxis_identities','praxis_invites','praxis_mcp_audit','praxis_mcp_daily_writes','praxis_oauth_clients','praxis_oauth_codes','praxis_oauth_grants','praxis_oauth_requests','praxis_oauth_tokens','praxis_pending_billing_cancels','praxis_pending_purges','praxis_ranking_entries','praxis_support_requests','push_deliveries','push_preferences','push_subscriptions','shop_inventory']);
 for(const r of rows){assert.ok(r.target);assert.ok(r.columns.length);assert.ok(r.cutoverPolicy);}
});
test('conteúdo tem os campos, índices e destinos dos dois motores', async t => {
 const { createTestDb } = await import('../test-support/helpers.mjs');
 const db = createTestDb();
 t.after(() => db.close());
 for (const [table, collection] of [['content_cards', 'contentCards'], ['content_events', 'contentEvents']]) {
  const row = manifest().tables.find(item => item.table === table);
  assert.equal(row?.group, 'content');
  assert.equal(row.target, 'users/{uid}/' + collection + '/{stableId}');
  assert.deepEqual(row.columns.map(c => [c.name, c.sqlType, c.nullable, c.defaultSql, c.pkPosition]),
   db.pragma('table_info(' + table + ')').map(c => [c.name, c.type, !c.notnull, c.dflt_value, c.pk]));
  assert.deepEqual(row.indexes.map(i => [i.name, i.unique, i.columns]), db.pragma('index_list(' + table + ')')
   .map(i => [i.name, Boolean(i.unique), db.pragma('index_info(' + i.name + ')').map(c => c.name)]));
 }
});
test('as três tabelas de push preservam colunas, padrões e unicidade no manifesto', async () => {
 const { createTestDb } = await import('../test-support/helpers.mjs');
 const db = createTestDb();
 try {
  const rows = manifest().tables.filter(row => row.group === 'push');
  assert.equal(rows.length, 3);
  for (const row of rows) {
   assert.equal(row.target, 'users/{uid}/' + row.table.replace(/_([a-z])/g, (_, c) => c.toUpperCase()) + '/{stableId}');
   assert.deepEqual(db.pragma('table_info(' + row.table + ')').map(c => [c.name, c.type, !c.notnull, c.dflt_value]),
    row.columns.map(c => [c.name, c.sqlType, c.nullable, c.defaultSql]));
   assert.deepEqual(db.pragma('index_list(' + row.table + ')').filter(i => i.unique)
    .map(i => db.pragma('index_info(' + i.name + ')').map(c => c.name)), row.indexes.filter(i => i.unique).map(i => i.columns));
  }
 } finally { db.close(); }
});
test('Mission Control tables match the storage contract: columns, integer cents and Firestore path',()=>{
 const camel=(name)=>name.replace(/_([a-z])/g,(_,c)=>c.toUpperCase());
 for(const def of [...Object.values(BUSINESS_TABLES),...Object.values(BUSINESS_MONEY_TABLES)]){
  const row=manifest().tables.find(r=>r.table===def.table);
  assert.ok(row,def.table);assert.equal(row.group,'business');
  assert.equal(row.target,`users/{uid}/${camel(def.table)}/{stableId}`);
  assert.deepEqual(row.columns.map(c=>[c.name,c.sqlType]),def.columns);
  assert.deepEqual(row.columns.filter(c=>!c.nullable).map(c=>c.name).sort(),[...def.notNull].sort());
  for(const c of row.columns.filter(c=>c.name.endsWith('_cents'))){assert.equal(c.sqlType,'INTEGER',c.name);assert.equal(c.targetEncoding,'preserve_value_and_null_semantics',c.name);}
  assert.deepEqual(row.indexes.filter(i=>i.unique&&!i.columns.includes('id')).map(i=>i.columns.join(',')).sort(),[...(def.unique??[]).map(u=>u.column),...(def.uniquePairs??[]).map(p=>p.join(','))].sort());
 }
});
test('financial decimal columns require exact cents conversion',()=>{
 for(const t of manifest().tables.filter(t=>t.group==='finance'))for(const c of t.columns.filter(c=>c.sqlType==='REAL'))assert.equal(c.targetEncoding,'integer_cents_exact_conversion',`${t.table}.${c.name}`);
});
test('authentication, legacy and receipts are not silently omitted',()=>{
 const rows=manifest().tables;
 assert.equal(rows.find(r=>r.table==='praxis_users').target,'authUsers/{stableUserId}');
 assert.equal(rows.find(r=>r.table==='praxis_sessions').target,'authSessions/{hashedSessionId}');
 assert.ok(rows.filter(r=>r.group==='legacy').every(r=>r.target.startsWith('privateArchive/')));
 assert.ok(rows.find(r=>r.table==='alfred_payment_receipts').columns.some(c=>c.name==='expected_paid_floor'));
 assert.equal(manifest().externalState.length,1);
});
test('manifest stores schema metadata, never table rows',()=>{
 for(const t of manifest().tables){assert.equal(Object.hasOwn(t,'rows'),false);assert.equal(Object.hasOwn(t,'data'),false);assert.equal(Object.hasOwn(t,'values'),false);}
});

test('a água opcional do check-in tem a mesma coluna nos dois motores e no manifesto', async () => {
  const { WELLNESS_FIELDS } = await import('../storage/domains/phase3.js');
  const { createTestDb } = await import('../test-support/helpers.mjs');
  const { initializeDatabase } = await import('../lib/dbInit.js');
  const row = manifest().tables.find(table => table.table === 'wellness_checks');
  const db = createTestDb();
  try {
    assert.deepEqual(row.columns.map(column => column.name), WELLNESS_FIELDS);
    assert.deepEqual(db.pragma('table_info(wellness_checks)').map(column => column.name), WELLNESS_FIELDS);
    const water = row.columns.find(column => column.name === 'water_ml');
    assert.equal(water.sqlType, 'INTEGER');
    assert.equal(water.nullable, true);
    db.exec("INSERT INTO wellness_checks (id, date, sleep_hours) VALUES ('anterior', '2026-01-01', 6.5)");
    db.exec('ALTER TABLE wellness_checks DROP COLUMN water_ml');
    initializeDatabase(db);
    initializeDatabase(db);
    assert.deepEqual(db.prepare("SELECT water_ml, sleep_hours FROM wellness_checks WHERE id = 'anterior'").get(), { water_ml: null, sleep_hours: 6.5 });
  } finally { db.close(); }
});

test('o histórico de decisões entra na tarefa existente e sobrevive a uma segunda inicialização', async () => {
  const { createTestDb } = await import('../test-support/helpers.mjs');
  const { initializeDatabase } = await import('../lib/dbInit.js');
  const { TASK_ROW_FIELDS } = await import('../storage/contract.js');
  const columns = manifest().tables.find(table => table.table === 'tasks').columns;
  assert.deepEqual(columns.map(column => column.name).sort(), [...TASK_ROW_FIELDS].sort());
  const db = createTestDb();
  try {
    db.exec("INSERT INTO tasks (id, title, day_outcome_date) VALUES ('anterior', 'Leitura', '2026-12-01')");
    db.exec('ALTER TABLE tasks DROP COLUMN previous_decision_dates');
    initializeDatabase(db);
    assert.equal(db.prepare('SELECT previous_decision_dates FROM tasks').pluck().get(), null);
    db.exec("UPDATE tasks SET previous_decision_dates = '2026-12-01'");
    initializeDatabase(db);
    assert.deepEqual(db.prepare('SELECT previous_decision_dates, day_outcome_date FROM tasks').get(),
      { previous_decision_dates: '2026-12-01', day_outcome_date: '2026-12-01' });
  } finally { db.close(); }
});

test('as dez tabelas do CRM preservam colunas, centavos, índices únicos e destino', () => {
  for (const [name,def] of Object.entries({...CRM_TABLES,...DISPATCH_TABLES})) {
    const row = manifest().tables.find(t => t.table === def.table);
    assert.equal(row.group,'crm');
    assert.equal(row.target,'users/{uid}/'+name+'/{stableId}');
    assert.deepEqual(row.columns.map(c => [c.name,c.sqlType]),def.columns);
    assert.deepEqual(row.columns.filter(c => !c.nullable).map(c => c.name).sort(),[...def.notNull].sort());
    assert.deepEqual(row.indexes.filter(i => i.unique && !i.columns.includes('id')).map(i => i.columns.join(',')).sort(),
      def.keys.map(cols => cols.join(',')).sort());
    for (const col of row.columns.filter(c => c.name.endsWith('_cents'))) assert.equal(col.sqlType,'INTEGER');
  }
});

test('tabelas de identidade (usuários, sessões, convites, pedidos, identidades Firebase, recibos de exclusão e eventos de cobrança) batem com o SQLite', async () => {
  const { createTestDb } = await import('../test-support/helpers.mjs');
  const { initAuthSchema } = await import('../praxisAuth.js');
  const { initAiUsageSchema } = await import('../lib/aiUsage.js');
  const { initRankingSchema } = await import('../lib/seasonRanking.js');
  const { initSupportSchema } = await import('../lib/support.js');
  const db = createTestDb();
  try {
    initAuthSchema(db);
    initAiUsageSchema(db);
    initRankingSchema(db);
    initSupportSchema(db);
    const expectedTargets = [
      ['praxis_users', 'authUsers/{stableUserId}', true],
      ['praxis_invites', 'authInvites/{inviteId}', false],
      ['praxis_access_requests', 'accessRequests/{requestId}', false],
      ['praxis_sessions', 'authSessions/{hashedSessionId}', true],
      ['praxis_identities', 'authIdentities/{identityId}', false],
      ['praxis_account_deletions', 'accountDeletions/{receiptId}', false],
      ['praxis_pending_purges', 'pendingPurges/{accountId}', false],
      ['praxis_devices', 'authDevices/{hashedDeviceId}', false],
      // Fases 2 e 3: eventos de cobrança, só de controle (SQLite).
      ['praxis_billing_events', 'billingEvents/{eventId}', false],
      ['praxis_pending_billing_cancels', 'pendingBillingCancels/{cancelId}', false],
      // Fase 5: medidor da PraxIA, só de controle (SQLite).
      ['praxis_ai_usage', 'aiUsage/{ownerDayRouteModel}', false],
      // Fase E: ranking mensal opt-in, só de controle (SQLite).
      ['praxis_ranking_entries', 'rankingEntries/{ownerRef}', false],
      // Fase G: pedidos de suporte, tabela de controle nos dois motores.
      ['praxis_support_requests', 'supportRequests/{requestId}', false],
    ];
    for (const [table, target, presentAtCapture] of expectedTargets) {
      const row = manifest().tables.find((t) => t.table === table);
      assert.ok(row, table);
      assert.equal(row.group, 'identity', table);
      assert.equal(row.target, target, table);
      assert.equal(row.presentAtCapture, presentAtCapture, table);
      assert.deepEqual(
        row.columns.map((c) => [c.name, c.sqlType, c.nullable, c.defaultSql, c.pkPosition]),
        db.pragma(`table_info(${table})`).map((c) => [c.name, c.type, !c.notnull, c.dflt_value, c.pk]),
        table,
      );
      assert.deepEqual(
        row.indexes.map((i) => [i.name, i.unique, i.columns]),
        db.pragma(`index_list(${table})`).map((i) => [i.name, Boolean(i.unique), db.pragma(`index_info(${i.name})`).map((c) => c.name)]),
        table,
      );
    }
  } finally {
    db.close();
  }
});
