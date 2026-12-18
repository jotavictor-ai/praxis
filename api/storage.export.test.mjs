import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { Firestore } from '@google-cloud/firestore';
import { createStorage } from './storage/index.js';
import { createSqliteDriver } from './storage/sqlite/driver.js';
import { createFirestoreDriver } from './storage/firestore/driver.js';

const manifesto = JSON.parse(fs.readFileSync(new URL('../docs/migration/schema-manifest.json', import.meta.url)));
const tabelas = manifesto.tables.map(t => t.table).filter(t => ![
  'praxis_users',
  'praxis_ranking_entries',
  'praxis_support_requests',
  'praxis_sessions',
  'praxis_invites',
  'praxis_access_requests',
  'praxis_oauth_clients',
  'praxis_oauth_requests',
  'praxis_oauth_codes',
  'praxis_oauth_tokens',
  'praxis_oauth_grants',
  'praxis_mcp_audit',
  'praxis_mcp_daily_writes',
  // Tabelas de controle da Fase 1 (FROZEN 2.1 e 2.4): ficam só no praxis.db, fora da exportação.
  'praxis_identities',
  'praxis_account_deletions',
  'praxis_pending_purges',
  'praxis_devices',
  // Fases 2 e 3 (FROZEN LF2/3 2.2): eventos de cobrança só no controle; a conta exporta só o resumo do plano.
  'praxis_billing_events',
  'praxis_pending_billing_cancels',
  // Fase 5: medidor da PraxIA só no controle; a conta exporta só as próprias linhas (ai_usage).
  'praxis_ai_usage',
  'push_subscriptions',
].includes(t)).sort();
const evento = '{"items":[{"nome":"visível","refreshToken":"restrito","authorization":"restrito"}]}';

function prepararSqlite(t) {
  const bancos = new Map();
  for (const dono of ['pessoa', 'vizinha']) {
    const db = new Database(':memory:');
    t.after(() => db.close());
    bancos.set(dono, db);
    db.exec('CREATE TABLE tasks(id TEXT, title TEXT, token_novo TEXT); CREATE TABLE focus_sessions(id TEXT);'
      + 'CREATE TABLE finance_transactions(id TEXT, amount REAL, intent_key TEXT); CREATE TABLE food_items(id TEXT);'
      + 'CREATE TABLE biz_events(id TEXT, payload_json TEXT); CREATE TABLE push_subscriptions(endpoint TEXT);');
    const inserir = db.prepare('INSERT INTO tasks VALUES (?, ?, ?)');
    for (let i = 0; i < 160; i++) inserir.run(String(i), dono, 'restrito');
    db.exec("INSERT INTO focus_sessions VALUES ('foco'); INSERT INTO finance_transactions VALUES ('p', 7.89, 'restrito');"
      + "INSERT INTO food_items VALUES ('legado'); INSERT INTO push_subscriptions VALUES ('restrito')");
    db.prepare('INSERT INTO biz_events VALUES (?, ?)').run('evento', evento);
  }
  return createSqliteDriver({ open: dono => bancos.get(dono) });
}

async function prepararFirestore(t) {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  assert.match(host, /^(127\.0\.0\.1|localhost):\d+$/);
  const client = new Firestore({ projectId: 'demo-praxis-storage', host, ssl: false });
  t.after(() => client.terminate());
  const root = client.collection('testesExportacao').doc(randomUUID());
  const lote = client.batch();
  for (const dono of ['pessoa', 'vizinha']) {
    const conta = root.collection('users').doc(dono);
    for (let i = 0; i < 160; i++) {
      lote.set(conta.collection('tasks').doc(String(i)), { id: String(i), title: dono, token_novo: 'restrito', _row: i });
    }
    lote.set(conta.collection('focusSessions').doc('foco'), { id: 'foco' });
    lote.set(conta.collection('financeTransactions').doc('p'), { id: 'p', amount: 789, intent_key: 'restrito' });
    lote.set(conta.collection('bizEvents').doc('evento'), { id: 'evento', payload_json: dono === 'pessoa' ? evento : JSON.parse(evento) });
    lote.set(conta.collection('pushSubscriptions').doc('x'), { endpoint: 'restrito' });
    lote.set(root.collection('privateArchive').doc(dono).collection('food_items').doc('legado'), { id: 'legado' });
  }
  await lote.commit();
  return createFirestoreDriver({ client, root });
}

for (const motor of ['sqlite', 'firestore']) {
  test(motor + ' exporta o manifesto completo de cada dono, sem limites da tela nem campos internos', {
    skip: motor === 'firestore' && !process.env.FIRESTORE_EMULATOR_HOST,
  }, async t => {
    const scope = new AsyncLocalStorage();
    const driver = motor === 'sqlite' ? prepararSqlite(t) : await prepararFirestore(t);
    const storage = createStorage({ driver, currentOwner: () => scope.getStore() });
    t.after(() => storage.close());
    for (const dono of ['pessoa', 'vizinha']) {
      const dados = await scope.run(dono, () => storage.dataExport.read());
      assert.deepEqual(Object.keys(dados).sort(), tabelas);
      assert.equal(dados.tasks.length, 160);
      assert.ok(dados.tasks.every(row => row.title === dono && row.description === null));
      assert.deepEqual(dados.finance_transactions.map(r => r.amount), [7.89]);
      assert.deepEqual(dados.focus_sessions.map(r => r.id), ['foco']);
      assert.deepEqual(dados.food_items.map(r => r.id), ['legado']);
      assert.deepEqual(dados.alfred_payment_receipts, []);
      const historico = dados.biz_events[0].payload_json;
      assert.deepEqual(typeof historico === 'string' ? JSON.parse(historico) : historico, { items: [{ nome: 'visível' }] });
      assert.doesNotMatch(JSON.stringify(dados), /restrito|token_novo|refreshToken|intent_key|"_row"/);
    }
  });
}
