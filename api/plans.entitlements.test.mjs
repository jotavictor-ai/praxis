/**
 * FROZEN LF2/3 seções 2.1, 2.2 e 4: catálogo de planos (função pura), resolveAccess com relógio congelado
 * em cada borda, migração aditiva e idempotente e as travas de tabela só de controle.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import express from 'express';
import { ENTITLEMENTS, PLAN_CATALOG, planEntitlements, planRank, priceFor, praxiaDailyLimit } from './lib/plans.js';
import { planExportSummary, resolveAccess, summarizeAccess } from './lib/entitlements.js';
import { initAuthSchema } from './praxisAuth.js';
import { initializeDatabase } from './lib/dbInit.js';
import { alignSchema } from './lib/userDbs.js';
import { exportableName } from './lib/exportPolicy.js';
import { registerOpsRoutes } from './routes/ops.js';
import { startTestServer } from './test-support/helpers.mjs';

const SEC = 1000;
const DAY = 24 * 60 * 60 * SEC;
const P = Date.parse('2027-01-15T12:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();

// Lista fixa, escrita à mão (não recalculada pelo código).
const TODOS = ['core', 'praxia_basic', 'praxia_plus', 'voice', 'mcp', 'finance_full', 'reviews_smart', 'crm', 'content', 'business', 'governance'];
const FREE = ['core', 'praxia_basic'];
const PRO = ['core', 'praxia_basic', 'praxia_plus', 'voice', 'mcp', 'finance_full', 'reviews_smart'];
const BUSINESS = TODOS;
const sorted = (list) => [...list].sort();

function conta(campos = {}) {
  return { id: 'u-bia', legacy_owner: 0, is_demo: 0, ...campos };
}
const ligado = (account, now, extra = {}) => resolveAccess(account, { now, enforcement: true, ...extra });

test('catálogo: ids de direito estáveis e direitos de cada plano', () => {
  assert.deepEqual([...ENTITLEMENTS], TODOS);
  assert.deepEqual(sorted(planEntitlements('free')), sorted(FREE));
  assert.deepEqual(sorted(planEntitlements('pro')), sorted(PRO));
  assert.deepEqual(sorted(planEntitlements('business')), sorted(BUSINESS));
  assert.deepEqual(sorted(planEntitlements('interno')), sorted(TODOS));
  assert.deepEqual(sorted(planEntitlements('demo')), sorted(TODOS));
  assert.deepEqual(sorted(planEntitlements('desconhecido')), sorted(FREE));
  assert.deepEqual(sorted(planEntitlements(null)), sorted(FREE));
});

test('catálogo: ordem free < pro < business, preços da hipótese do PRD e cota da praxIA', () => {
  assert.ok(planRank('free') < planRank('pro'));
  assert.ok(planRank('pro') < planRank('business'));
  assert.equal(priceFor('free', 'monthly'), 0);
  assert.equal(priceFor('pro', 'monthly'), 2990);
  assert.equal(priceFor('pro', 'yearly'), 29900);
  assert.equal(priceFor('business', 'monthly'), 4990);
  assert.equal(priceFor('business', 'yearly'), 49900);
  assert.equal(priceFor('pro', 'semanal'), null);
  assert.equal(priceFor('interno', 'monthly'), null);
  assert.equal(priceFor('ouro', 'monthly'), null);
  assert.equal(praxiaDailyLimit('free'), 10);
  assert.equal(praxiaDailyLimit('pro'), 60);
  assert.equal(praxiaDailyLimit('business'), 150);
  assert.equal(praxiaDailyLimit('interno'), null);
  assert.equal(praxiaDailyLimit('demo'), null);
  for (const id of ['free', 'pro', 'business']) {
    assert.equal(PLAN_CATALOG[id].confirmed, false, id);
    assert.ok(PLAN_CATALOG[id].name && PLAN_CATALOG[id].tagline, id);
    assert.ok(PLAN_CATALOG[id].highlights.length > 0, id);
  }
  assert.throws(() => { PLAN_CATALOG.pro.prices.monthly_cents = 1; });
});

test('catálogo: textos para a tela sem termo técnico (princípio 7)', () => {
  const proibido = /\b(mcp|api|token|endpoint|webhook|preset|firebase|asaas|json|entitlement|402|oauth)\b/i;
  for (const plan of Object.values(PLAN_CATALOG)) {
    for (const texto of [plan.name, plan.tagline, ...plan.highlights]) assert.doesNotMatch(texto, proibido, texto);
  }
});

test('regra 1: titular é interno com todos os direitos, ligado ou não, e nunca muda por cobrança', () => {
  const titular = conta({ legacy_owner: 1, plan: 'free', plan_status: 'canceled', paid_until: iso(P - 30 * DAY), had_paid_plan: 1 });
  for (const enforcement of [true, false]) {
    const access = resolveAccess(titular, { now: P, enforcement });
    assert.equal(access.plan, 'interno');
    assert.equal(access.effective_plan, 'interno');
    assert.equal(access.enforced, enforcement);
    assert.deepEqual(sorted(access.entitlements), sorted(TODOS));
    assert.deepEqual(access.read_only, []);
  }
  assert.equal(resolveAccess(conta({ legacy_owner: true }), { now: P, enforcement: true }).plan, 'interno');
});

test('regra 2: demonstração tem todos os direitos', () => {
  const access = ligado(conta({ is_demo: 1, plan: null }), P);
  assert.equal(access.plan, 'demo');
  assert.equal(access.effective_plan, 'demo');
  assert.deepEqual(sorted(access.entitlements), sorted(TODOS));
  assert.deepEqual(access.read_only, []);
});

test('regra 3: sem enforcement toda conta mantém o acesso de hoje e os campos descrevem o plano gravado', () => {
  const vencida = conta({ plan: 'pro', paid_until: iso(P - 30 * DAY), had_paid_plan: 1 });
  const access = resolveAccess(vencida, { now: P, enforcement: false });
  assert.equal(access.enforced, false);
  assert.deepEqual(sorted(access.entitlements), sorted(TODOS));
  assert.deepEqual(access.read_only, []);
  assert.equal(access.plan, 'pro');
  assert.equal(access.effective_plan, 'free');
  assert.equal(access.paid_until, iso(P - 30 * DAY));
  const nova = resolveAccess(conta(), { now: P });
  assert.equal(nova.enforced, false, 'padrão desligado');
  assert.equal(nova.plan, 'free');
  assert.equal(nova.status, 'active');
  assert.deepEqual(sorted(nova.entitlements), sorted(TODOS));
});

test('regra 4: período de teste vale até trial_ends_at (um segundo antes e um depois)', () => {
  const teste = conta({ plan: 'pro', plan_status: 'trialing', trial_ends_at: iso(P) });
  const antes = ligado(teste, P - SEC);
  assert.equal(antes.effective_plan, 'pro');
  assert.equal(antes.status, 'trialing');
  assert.deepEqual(sorted(antes.entitlements), sorted(PRO));
  const depois = ligado(teste, P + SEC);
  assert.equal(depois.effective_plan, 'free');
  assert.deepEqual(sorted(depois.entitlements), sorted(FREE));
  assert.deepEqual(depois.read_only, [], 'teste nunca pago não vira só leitura');
});

test('regra 5: plano pago com paid_until no futuro, inclusive cancelado (mantém até o fim do período)', () => {
  const pago = conta({ plan: 'business', plan_status: 'active', paid_until: iso(P), billing_cycle: 'monthly', had_paid_plan: 1 });
  const antes = ligado(pago, P - SEC);
  assert.equal(antes.effective_plan, 'business');
  assert.equal(antes.status, 'active');
  assert.equal(antes.cancel_at_period_end, false);
  assert.deepEqual(sorted(antes.entitlements), sorted(BUSINESS));
  const cancelado = ligado({ ...pago, plan_status: 'canceled' }, P - SEC);
  assert.equal(cancelado.effective_plan, 'business');
  assert.equal(cancelado.status, 'canceled');
  assert.equal(cancelado.cancel_at_period_end, true);
});

test('regra 6: vencido entra na carência como past_due e cai para Free depois dela, com só leitura', () => {
  const pago = conta({ plan: 'pro', plan_status: 'active', paid_until: iso(P), had_paid_plan: 1 });
  const logoDepois = ligado(pago, P + SEC);
  assert.equal(logoDepois.effective_plan, 'pro');
  assert.equal(logoDepois.status, 'past_due');
  assert.equal(logoDepois.grace_ends_at, iso(P + 7 * DAY));
  assert.deepEqual(sorted(logoDepois.entitlements), sorted(PRO));
  assert.deepEqual(logoDepois.read_only, []);

  const fimDaCarenciaMenos1 = ligado(pago, P + 7 * DAY - SEC);
  assert.equal(fimDaCarenciaMenos1.effective_plan, 'pro');
  assert.equal(fimDaCarenciaMenos1.status, 'past_due');

  const passou = ligado(pago, P + 7 * DAY + SEC);
  assert.equal(passou.plan, 'pro');
  assert.equal(passou.effective_plan, 'free');
  assert.deepEqual(sorted(passou.entitlements), sorted(FREE));
  assert.deepEqual(sorted(passou.read_only), sorted(['praxia_plus', 'voice', 'mcp', 'finance_full', 'reviews_smart']));

  const nuncaPagou = ligado({ ...pago, had_paid_plan: 0 }, P + 7 * DAY + SEC);
  assert.equal(nuncaPagou.effective_plan, 'free');
  assert.deepEqual(nuncaPagou.read_only, []);
});

test('regra 6: PRAXIS_BILLING_GRACE_DAYS muda a carência (graceDays injetado)', () => {
  const pago = conta({ plan: 'pro', paid_until: iso(P), had_paid_plan: 1 });
  assert.equal(ligado(pago, P + 3 * DAY - SEC, { graceDays: 3 }).effective_plan, 'pro');
  assert.equal(ligado(pago, P + 3 * DAY + SEC, { graceDays: 3 }).effective_plan, 'free');
});

test('regra 7: downgrade agendado vale a partir de paid_until', () => {
  const agendada = conta({ plan: 'business', pending_plan: 'pro', pending_plan_cycle: 'monthly', paid_until: iso(P), had_paid_plan: 1 });
  const antes = ligado(agendada, P - SEC);
  assert.equal(antes.effective_plan, 'business');
  assert.equal(antes.pending_plan, 'pro');
  const depois = ligado(agendada, P + SEC);
  assert.equal(depois.effective_plan, 'pro');
  assert.deepEqual(sorted(depois.entitlements), sorted(PRO));
  const semPagar = ligado(agendada, P + 7 * DAY + SEC);
  assert.equal(semPagar.effective_plan, 'free');
  assert.deepEqual(sorted(semPagar.read_only), sorted(['praxia_plus', 'voice', 'mcp', 'finance_full', 'reviews_smart', 'crm', 'content', 'business', 'governance']));
});

test('regra 8: resto é Free (plano nulo, free gravado, pago sem paid_until, aguardando pagamento)', () => {
  for (const campos of [{}, { plan: 'free' }, { plan: 'pro' }, { plan: 'free', pending_plan: 'pro', pending_plan_cycle: 'yearly' }]) {
    const access = ligado(conta(campos), P);
    assert.equal(access.effective_plan, 'free', JSON.stringify(campos));
    assert.deepEqual(sorted(access.entitlements), sorted(FREE));
    assert.equal(access.status, 'active');
  }
  const aguardando = ligado(conta({ plan: 'free', pending_plan: 'pro' }), P);
  assert.equal(aguardando.pending_plan, 'pro');
});

test('cancelado depois do fim do período não ganha carência', () => {
  const cancelado = conta({ plan: 'pro', plan_status: 'canceled', paid_until: iso(P), had_paid_plan: 1 });
  const depois = ligado(cancelado, P + SEC);
  assert.equal(depois.effective_plan, 'free');
  assert.equal(depois.status, 'canceled');
  assert.equal(depois.cancel_at_period_end, false);
  assert.deepEqual(sorted(depois.read_only), sorted(['praxia_plus', 'voice', 'mcp', 'finance_full', 'reviews_smart']));
});

test('12.5 (F23-5): estorno não ganha carência: Free na hora depois de paid_until, sem grace_ends_at', () => {
  const estornado = conta({ plan: 'pro', plan_status: 'refunded', paid_until: iso(P), had_paid_plan: 1 });
  const antes = ligado(estornado, P - SEC);
  assert.equal(antes.effective_plan, 'pro', 'paid_until anterior ainda no futuro: segue o plano (regra 5)');
  assert.equal(antes.status, 'refunded');
  assert.equal(antes.cancel_at_period_end, false);
  const depois = ligado(estornado, P + SEC);
  assert.equal(depois.effective_plan, 'free');
  assert.equal(depois.status, 'refunded');
  assert.equal(depois.grace_ends_at, null);
  assert.deepEqual(sorted(depois.entitlements), sorted(FREE));
  assert.deepEqual(sorted(depois.read_only), sorted(['praxia_plus', 'voice', 'mcp', 'finance_full', 'reviews_smart']));
  // Estorno do único pagamento: paid_until recuou para o passado e não sobra nenhum dia de carência.
  const unico = ligado(conta({ plan: 'pro', plan_status: 'refunded', paid_until: iso(P - DAY), had_paid_plan: 1 }), P);
  assert.equal(unico.effective_plan, 'free');
  // Upgrade estornado: volta ao plano e ao paid_until de antes (gravados pelo webhook) e segue nele.
  const voltou = ligado(conta({ plan: 'pro', plan_status: 'refunded', paid_until: iso(P + 10 * DAY), had_paid_plan: 1 }), P);
  assert.equal(voltou.effective_plan, 'pro');
});

test('12.3 (F23-3): interno ou demo gravado em conta comum vale Free', () => {
  for (const plan of ['interno', 'demo']) {
    const access = ligado(conta({ plan, plan_status: 'active', paid_until: iso(P + 30 * DAY), had_paid_plan: 1 }), P);
    assert.equal(access.plan, 'free', plan);
    assert.equal(access.effective_plan, 'free', plan);
    assert.deepEqual(sorted(access.entitlements), sorted(FREE), plan);
  }
  // O titular e a demo continuam pelas regras 1 e 2, não pela coluna.
  assert.equal(ligado(conta({ legacy_owner: 1, plan: 'free' }), P).effective_plan, 'interno');
  assert.equal(ligado(conta({ is_demo: 1, plan: 'free' }), P).effective_plan, 'demo');
});

test('12.12 (F23-12): troca agendada para plano menor vence a carência do plano maior, nas bordas', () => {
  const agendada = conta({ plan: 'business', plan_status: 'active', pending_plan: 'pro', pending_plan_cycle: 'monthly',
    paid_until: iso(P), had_paid_plan: 1 });
  const umAntes = ligado(agendada, P - SEC);
  assert.equal(umAntes.effective_plan, 'business');
  assert.equal(umAntes.reason, 'paid');
  const naBorda = ligado(agendada, P);
  assert.equal(naBorda.effective_plan, 'pro', 'now >= paid_until: o Business não recebe carência, vira Pro');
  assert.deepEqual(sorted(naBorda.entitlements), sorted(PRO));
  const umDepois = ligado(agendada, P + SEC);
  assert.equal(umDepois.effective_plan, 'pro');
  assert.equal(umDepois.entitlements.includes('crm'), false);
  assert.equal(umDepois.status, 'past_due');
  assert.equal(umDepois.grace_ends_at, iso(P + 7 * DAY));
  assert.equal(ligado(agendada, P + 7 * DAY - SEC).effective_plan, 'pro');
  assert.equal(ligado(agendada, P + 7 * DAY).effective_plan, 'free');
  // Cancelado com troca agendada: no fim do período vai para Free, sem carência e sem o Pro.
  const cancelada = ligado({ ...agendada, plan_status: 'canceled' }, P + SEC);
  assert.equal(cancelada.effective_plan, 'free');
  // Troca para plano MAIOR agendada não é a regra 7: carência sobre o plano atual.
  const subida = ligado(conta({ plan: 'pro', pending_plan: 'business', paid_until: iso(P), had_paid_plan: 1 }), P + SEC);
  assert.equal(subida.effective_plan, 'pro');
});

test('saída tem o formato da 4.1 e o resumo do /me tem só os seis campos', () => {
  const access = ligado(conta({ plan: 'pro', paid_until: iso(P) }), P - SEC);
  assert.deepEqual(Object.keys(access).sort(), ['cancel_at_period_end', 'effective_plan', 'enforced', 'entitlements', 'grace_ends_at',
    'overdue_since', 'paid_until', 'pending_plan', 'plan', 'read_only', 'reason', 'status', 'trial_ends_at'].sort());
  assert.deepEqual(Object.keys(summarizeAccess(access)).sort(), ['effective_plan', 'enforced', 'entitlements', 'plan', 'read_only', 'status']);
  assert.equal(JSON.stringify(access).includes('asaas'), false);
});

test('datas inválidas não liberam plano pago', () => {
  const lixo = conta({ plan: 'business', paid_until: 'amanhã', had_paid_plan: 1 });
  assert.equal(ligado(lixo, P).effective_plan, 'free');
});

// --- Migração (2.1 e 2.2) ---

const COLUNAS_NOVAS = ['plan', 'plan_status', 'billing_cycle', 'trial_ends_at', 'paid_until', 'overdue_since', 'price_cents',
  'asaas_customer_id', 'asaas_subscription_id', 'pending_plan', 'pending_plan_cycle', 'had_paid_plan', 'plan_changed_at',
  'onboarding_modules_json', 'onboarding_ai_mode', 'onboarding_goals_json'];

function bancoAntigo() {
  const db = new Database(':memory:');
  // Forma de praxis_users antes desta fase (sem as colunas novas), com o titular e uma conta comum.
  db.exec(`
    CREATE TABLE praxis_users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
      display_name TEXT DEFAULT '', created_date TEXT DEFAULT (datetime('now')));
    INSERT INTO praxis_users (id, username, password_hash) VALUES ('u-owner', 'jota', 'x'), ('u-bia', 'bia', 'y');
  `);
  return db;
}

test('migração: colunas novas, tabela de eventos e índices; roda duas vezes sem erro', () => {
  const db = bancoAntigo();
  try {
    initAuthSchema(db);
    initAuthSchema(db);
    const colunas = new Map(db.pragma('table_info(praxis_users)').map((c) => [c.name, c]));
    for (const nome of COLUNAS_NOVAS) assert.ok(colunas.has(nome), nome);
    assert.equal(colunas.get('price_cents').type, 'INTEGER');
    assert.equal(colunas.get('had_paid_plan').dflt_value, '0');
    const eventos = db.pragma('table_info(praxis_billing_events)').map((c) => c.name);
    for (const nome of ['event_id', 'provider', 'event_type', 'payment_id', 'subscription_id', 'customer_id', 'user_id',
      'value_cents', 'status', 'reason', 'received_at', 'processed_at']) assert.ok(eventos.includes(nome), nome);
    const indices = db.pragma('index_list(praxis_billing_events)').map((i) => db.pragma(`index_info(${i.name})`).map((c) => c.name).join(','));
    assert.ok(indices.includes('user_id,received_at'));
    assert.ok(indices.includes('payment_id'));
    assert.ok(indices.includes('event_id'), 'event_id é a chave');
    for (const nome of ['paid_until_before', 'plan_before']) assert.ok(eventos.includes(nome), nome);
    const fila = db.pragma('table_info(praxis_pending_billing_cancels)').map((c) => c.name);
    for (const nome of ['subscription_id', 'customer_id', 'created_at', 'attempts', 'last_error_code']) assert.ok(fila.includes(nome), nome);
  } finally { db.close(); }
});

test('migração: tabela de eventos criada antes da revisão do Argos ganha paid_until_before e plan_before', () => {
  const db = bancoAntigo();
  try {
    db.exec(`CREATE TABLE praxis_billing_events (event_id TEXT PRIMARY KEY, provider TEXT NOT NULL DEFAULT 'asaas',
      event_type TEXT NOT NULL, payment_id TEXT, subscription_id TEXT, customer_id TEXT, user_id TEXT, value_cents INTEGER,
      status TEXT NOT NULL, reason TEXT, received_at TEXT NOT NULL, processed_at TEXT, payment_status TEXT, due_date TEXT,
      extended_until TEXT, claimed_at TEXT)`);
    db.prepare("INSERT INTO praxis_billing_events (event_id, event_type, status, received_at) VALUES ('evt_1', 'PAYMENT_CONFIRMED', 'processed', '2027-01-01')").run();
    initAuthSchema(db);
    initAuthSchema(db);
    const eventos = db.pragma('table_info(praxis_billing_events)').map((c) => c.name);
    for (const nome of ['paid_until_before', 'plan_before']) assert.ok(eventos.includes(nome), nome);
    assert.equal(db.prepare('SELECT COUNT(*) FROM praxis_billing_events').pluck().get(), 1);
  } finally { db.close(); }
});

test('migração: só o titular com plano nulo vira interno; nenhuma outra conta muda', () => {
  const db = bancoAntigo();
  try {
    initAuthSchema(db);
    const linhas = Object.fromEntries(db.prepare('SELECT id, plan, plan_status, had_paid_plan FROM praxis_users').all().map((r) => [r.id, r]));
    assert.equal(linhas['u-owner'].plan, 'interno');
    assert.equal(linhas['u-bia'].plan, null);
    assert.equal(linhas['u-bia'].plan_status, null);
    assert.equal(linhas['u-bia'].had_paid_plan, 0);
    // Plano já gravado no titular não é sobrescrito numa segunda subida.
    db.prepare("UPDATE praxis_users SET plan = 'interno', plan_changed_at = 'x' WHERE id = 'u-owner'").run();
    initAuthSchema(db);
    assert.equal(db.prepare("SELECT plan_changed_at FROM praxis_users WHERE id = 'u-owner'").pluck().get(), 'x');
  } finally { db.close(); }
});

test('eventos de cobrança ficam só no controle: não vão para o banco da conta nem para a exportação', () => {
  const control = new Database(':memory:');
  const conta = new Database(':memory:');
  try {
    initializeDatabase(control);
    initAuthSchema(control);
    initializeDatabase(conta);
    alignSchema(control, conta, { log: { warn() {}, log() {} } });
    for (const tabela of ['praxis_billing_events', 'praxis_pending_billing_cancels']) {
      assert.equal(conta.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(tabela), undefined, tabela);
      assert.equal(exportableName(tabela), false, tabela);
    }
  } finally { control.close(); conta.close(); }
});

test('exportação da conta leva só o resumo do próprio plano, sem ids do Asaas', async (t) => {
  const app = express();
  app.use((req, _res, next) => { req.praxisAuth = { type: 'session', user: { id: 'u-bia' } }; req.praxisOwner = 'u-bia'; next(); });
  registerOpsRoutes(app, {
    apiDir: fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-ops-')),
    storage: { dataExport: { read: async () => ({ tasks: [] }) } },
    planSummary: () => ({ plan: 'pro', plan_status: 'active', billing_cycle: 'monthly', paid_until: iso(P), trial_ends_at: null }),
  });
  const server = await startTestServer(app);
  t.after(() => server.close());
  const res = await fetch(server.base + '/api/export');
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.deepEqual(body.plan, { plan: 'pro', plan_status: 'active', billing_cycle: 'monthly', paid_until: iso(P), trial_ends_at: null });
  assert.deepEqual(body.tables, { tasks: [] });
});

test('resumo de plano da exportação: plano resolvido e datas, nunca ids do Asaas nem preço', () => {
  const linha = conta({ plan: 'pro', plan_status: 'active', billing_cycle: 'yearly', paid_until: iso(P), trial_ends_at: null,
    asaas_customer_id: 'cus_1', asaas_subscription_id: 'sub_1', price_cents: 100 });
  assert.deepEqual(planExportSummary(linha), { plan: 'pro', plan_status: 'active', billing_cycle: 'yearly', paid_until: iso(P), trial_ends_at: null });
  assert.equal(planExportSummary(conta({ legacy_owner: 1 })).plan, 'interno');
  assert.equal(planExportSummary(null), null);
});
