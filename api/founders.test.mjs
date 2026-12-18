/**
 * Fase F · Unidade 4: Founders grátis por convite.
 *
 * Prova unitária e HTTP (sem rede, sem banco real, sem serviço real):
 * 1. Migração aditiva e idempotente de is_founder em praxis_invites e praxis_users.
 * 2. resolveAccess dá Business sem prazo para is_founder=1; ao revogar, cai para Free em read_only.
 * 3. Só o titular cria convite Founders, lista Founders e tira o selo (outra conta = 403 owner_only; chave = 403 needs_session).
 * 4. Aceite por senha e por Firebase ativam Founders (Business grátis sem prazo); convite comum segue normal.
 * 5. Cobrança recusa compra/troca/cancelamento de Founders com 409 founder_plan (0 chamadas ao Asaas) e /subscription
 *    devolve is_founder=true sem ações de pagamento.
 * 6. Titular tira o selo Founders e a conta cai para Free com os 9 módulos pagos em read_only (sem apagar dados).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import express from 'express';
import { initAuthSchema, serializeAuthUser } from './praxisAuth.js';
import { resolveAccess, summarizeAccess } from './lib/entitlements.js';
import { planEntitlements } from './lib/plans.js';
import {
  acceptInviteToken,
  acceptInviteWithFirebase,
  createInvite,
  findOpenInviteByToken,
  listInvites,
} from './lib/invites.js';
import { createAccessRouter } from './routes/access.js';
import { createBillingRouter } from './routes/billing.js';
import { createFakeAsaas, FAKE_KEY } from './test-support/fakeAsaas.mjs';
import { startTestServer } from './test-support/helpers.mjs';
import { TERMS_VERSION } from './lib/legal.js';

const P = Date.parse('2027-04-01T15:00:00.000Z');
const sorted = (list) => [...list].sort();
const BUSINESS = planEntitlements('business');
const ALL_PAID = BUSINESS.filter((id) => !planEntitlements('free').includes(id));

function seedControlDb() {
  const db = new Database(':memory:');
  initAuthSchema(db);
  db.prepare(`INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo)
    VALUES ('u-owner', 'jota', 'x', 'João', 1, 0),
           ('u-comum', 'caio', 'y', 'Caio', 0, 0)`).run();
  return db;
}

test('migração: tabela praxis_invites antiga e praxis_users ganham is_founder idempotentemente', () => {
  const db = new Database(':memory:');
  try {
    db.exec(`
      CREATE TABLE praxis_users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
        display_name TEXT DEFAULT '', created_date TEXT DEFAULT (datetime('now')));
      CREATE TABLE praxis_invites (id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, name_hint TEXT DEFAULT '',
        created_by TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT, used_by TEXT,
        revoked_at TEXT, request_id TEXT);
    `);
    initAuthSchema(db);
    initAuthSchema(db);
    const inviteCols = new Map(db.pragma('table_info(praxis_invites)').map((c) => [c.name, c]));
    const userCols = new Map(db.pragma('table_info(praxis_users)').map((c) => [c.name, c]));
    assert.ok(inviteCols.has('is_founder'), 'praxis_invites precisa ter is_founder');
    assert.equal(inviteCols.get('is_founder').dflt_value, '0');
    assert.ok(userCols.has('is_founder'), 'praxis_users precisa ter is_founder');
    assert.equal(userCols.get('is_founder').dflt_value, '0');
  } finally {
    db.close();
  }
});

test('resolveAccess: Founders tem Business completo sem prazo; revogado cai para Free em read_only', () => {
  const founder = {
    id: 'u-f1', legacy_owner: 0, is_demo: 0, is_founder: 1,
    plan: 'business', plan_status: 'active', paid_until: null, had_paid_plan: 1, highest_paid_plan: 'business',
  };
  const access = resolveAccess(founder, { now: P, enforcement: true });
  assert.equal(access.plan, 'business');
  assert.equal(access.effective_plan, 'business');
  assert.equal(access.status, 'active');
  assert.equal(access.paid_until, null);
  assert.equal(access.reason, 'founder');
  assert.deepEqual(sorted(access.entitlements), sorted(BUSINESS));
  assert.deepEqual(access.read_only, []);
  // Contrato da 4.1 preservado (6 campos exatos no summarizeAccess).
  assert.deepEqual(Object.keys(summarizeAccess(access)).sort(), ['effective_plan', 'enforced', 'entitlements', 'plan', 'read_only', 'status']);

  // Mesmo se alguém gravou paid_until no passado ou plan='free' com is_founder=1, Founders segue ativo sem prazo.
  const semPrazo = resolveAccess({ ...founder, plan: 'free', paid_until: '2020-01-01T00:00:00.000Z' }, { now: P, enforcement: true });
  assert.equal(semPrazo.effective_plan, 'business');
  assert.equal(semPrazo.reason, 'founder');

  // Após revogar o selo Founders: cai para Free preservando todos os módulos pagos em read_only.
  const revogado = resolveAccess(
    { ...founder, is_founder: 0, plan: 'free', plan_status: 'active', paid_until: null, had_paid_plan: 1, highest_paid_plan: 'business' },
    { now: P, enforcement: true },
  );
  assert.equal(revogado.effective_plan, 'free');
  assert.deepEqual(sorted(revogado.read_only), sorted(ALL_PAID));
});

test('convites Founders: aceite por senha e por Firebase cria conta Business grátis; convite comum cria conta normal', async () => {
  const db = seedControlDb();
  try {
    // Convite Founders aceito por senha
    const createdPwd = createInvite(db, { createdBy: 'u-owner', nameHint: 'Ana Founder', isFounder: true, now: P });
    assert.equal(createdPwd.invite.is_founder, true);
    const openFound = findOpenInviteByToken(db, createdPwd.token, { now: P });
    assert.equal(Boolean(openFound?.is_founder), true);

    const acceptedPwd = await acceptInviteToken(
      db,
      createdPwd.token,
      { display_name: 'Ana', username: 'ana.founder', password: 'senha-segura-1234', accept_terms: { version: TERMS_VERSION } },
      { now: () => P + 1000 },
    );
    assert.equal(Boolean(acceptedPwd.user.is_founder), true);
    assert.equal(serializeAuthUser(acceptedPwd.user).is_founder, true);
    const rowPwd = db.prepare('SELECT is_founder, plan, plan_status, paid_until, had_paid_plan, highest_paid_plan FROM praxis_users WHERE id = ?')
      .get(acceptedPwd.user.id);
    assert.deepEqual(rowPwd, {
      is_founder: 1,
      plan: 'business',
      plan_status: 'active',
      paid_until: null,
      had_paid_plan: 1,
      highest_paid_plan: 'business',
    });

    // Convite Founders aceito via Firebase
    const createdFb = createInvite(db, { createdBy: 'u-owner', nameHint: 'Lia Firebase', isFounder: true, now: P });
    const acceptedFb = await acceptInviteWithFirebase(
      db,
      createdFb.token,
      { sub: 'fb-founder-1', email: 'lia@example.test', emailVerified: true, signInProvider: 'google.com', name: 'Lia' },
      { display_name: 'Lia', accept_terms: { version: TERMS_VERSION } },
      { now: () => P + 2000 },
    );
    assert.equal(Boolean(acceptedFb.user.is_founder), true);
    const rowFb = db.prepare('SELECT is_founder, plan, plan_status, paid_until, had_paid_plan, highest_paid_plan FROM praxis_users WHERE id = ?')
      .get(acceptedFb.user.id);
    assert.equal(rowFb.is_founder, 1);
    assert.equal(rowFb.plan, 'business');
    assert.equal(rowFb.paid_until, null);

    // Convite comum continua criando conta não-founder
    const normal = createInvite(db, { createdBy: 'u-owner', nameHint: 'Comum', now: P });
    assert.equal(normal.invite.is_founder, false);
    const acceptedNormal = await acceptInviteToken(
      db,
      normal.token,
      { display_name: 'Comum', username: 'conta.comum', password: 'senha-segura-1234', accept_terms: { version: TERMS_VERSION } },
      { now: () => P + 3000 },
    );
    assert.equal(Boolean(acceptedNormal.user.is_founder), false);
    assert.equal(listInvites(db, { now: P }).filter((i) => i.is_founder).length, 2);
  } finally {
    db.close();
  }
});

test('rotas /api/access e /api/billing: só titular cria/revoga Founders; Founders nunca passa por cobrança', async (t) => {
  const db = seedControlDb();
  t.after(() => db.close());
  const fake = createFakeAsaas();
  let currentAuth = null;

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.praxisAuth = currentAuth;
    next();
  });
  app.use('/api/access', createAccessRouter({ controlDb: db, now: () => P }));
  app.use('/api/billing', createBillingRouter({
    controlDb: db,
    fetch: fake.fetch,
    config: () => ({
      enabled: true, asaasEnv: 'sandbox', baseUrl: 'https://api-sandbox.asaas.com/v3',
      apiKey: FAKE_KEY, webhookToken: 'wh', graceDays: 7, pricesConfirmed: true,
    }),
    enforcement: () => true,
    now: () => P,
    log: { warn() {}, error() {}, log() {} },
  }));

  const server = await startTestServer(app);
  t.after(() => server.close());

  async function call(method, url, body) {
    const res = await fetch(server.base + url, {
      method,
      headers: body !== undefined ? { 'content-type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: await res.json() };
  }

  // Conta comum e chave de agente NÃO podem criar convite Founders nem listar/revogar Founders.
  currentAuth = { type: 'session', user: { id: 'u-comum', legacy_owner: false, is_demo: false } };
  assert.equal((await call('POST', '/api/access/invites', { name_hint: 'Tentativa', is_founder: true })).status, 403);
  assert.equal((await call('GET', '/api/access/founders')).status, 403);
  assert.equal((await call('DELETE', '/api/access/founders/u-comum')).status, 403);

  currentAuth = { type: 'api_key', user: { id: 'u-owner', legacy_owner: true, is_demo: false } };
  assert.equal((await call('GET', '/api/access/founders')).status, 403);
  assert.equal((await call('POST', '/api/access/invites', { is_founder: true })).status, 403);

  // Titular cria convite Founders; is_founder inválido dá 400.
  currentAuth = { type: 'session', user: { id: 'u-owner', legacy_owner: true, is_demo: false } };
  assert.equal((await call('POST', '/api/access/invites', { is_founder: 'sim' })).status, 400);
  const inv = await call('POST', '/api/access/invites', { name_hint: 'Marina', is_founder: true });
  assert.equal(inv.status, 201);
  assert.equal(inv.json.invite.is_founder, true);

  // Marina aceita o convite e vira Founders.
  const accepted = await acceptInviteToken(
    db,
    inv.json.token,
    { display_name: 'Marina', username: 'marina.founder', password: 'senha-segura-1234', accept_terms: { version: TERMS_VERSION } },
    { now: () => P + 1000 },
  );
  const marinaId = accepted.user.id;

  // Titular enxerga Marina na lista de Founders.
  const listFounders = await call('GET', '/api/access/founders');
  assert.equal(listFounders.status, 200);
  assert.equal(listFounders.json.founders.length, 1);
  assert.equal(listFounders.json.founders[0].id, marinaId);
  assert.equal(listFounders.json.founders[0].username, 'marina.founder');

  // Como Marina (Founders): /subscription traz is_founder=true e sem botões; checkout/change/cancel dão 409 sem chamar Asaas.
  currentAuth = { type: 'session', user: { id: marinaId, legacy_owner: false, is_demo: false, is_founder: true } };
  const sub = await call('GET', '/api/billing/subscription');
  assert.equal(sub.status, 200);
  assert.equal(sub.json.is_founder, true);
  assert.equal(sub.json.access.effective_plan, 'business');
  assert.equal(sub.json.access.reason, 'founder');
  assert.equal(sub.json.can_cancel, false);
  assert.equal(sub.json.can_change, false);
  assert.equal(sub.json.invoice_url, null);
  assert.equal(sub.json.pending_payment, null);

  const payments = await call('GET', '/api/billing/payments');
  assert.equal(payments.status, 200);
  assert.deepEqual(payments.json.payments, []);

  for (const [url, body] of [
    ['/api/billing/checkout', { plan: 'pro', cycle: 'monthly', billing_type: 'PIX', cpf_cnpj: '52998224725' }],
    ['/api/billing/change', { plan: 'pro', cycle: 'monthly' }],
    ['/api/billing/cancel', {}],
  ]) {
    const blocked = await call('POST', url, body);
    assert.equal(blocked.status, 409, `${url} deve recusar Founders`);
    assert.equal(blocked.json.code, 'founder_plan');
  }
  assert.equal(fake.calls.length, 0, 'Founders nunca chama o Asaas');

  // Titular tira o selo Founders de Marina → ela cai para Free em read_only (com todos os 9 módulos pagos guardados).
  currentAuth = { type: 'session', user: { id: 'u-owner', legacy_owner: true, is_demo: false } };
  assert.equal((await call('DELETE', '/api/access/founders/u-owner')).status, 404, 'nunca mexe no titular');
  const revoked = await call('DELETE', `/api/access/founders/${marinaId}`);
  assert.equal(revoked.status, 200);
  assert.equal(revoked.json.ok, true);

  const listAfter = await call('GET', '/api/access/founders');
  assert.equal(listAfter.json.founders.length, 0);

  // Marina agora vê Free + read_only no /subscription.
  currentAuth = { type: 'session', user: { id: marinaId, legacy_owner: false, is_demo: false, is_founder: false } };
  const subAfter = await call('GET', '/api/billing/subscription');
  assert.equal(subAfter.status, 200);
  assert.equal(subAfter.json.is_founder, false);
  assert.equal(subAfter.json.access.effective_plan, 'free');
  assert.deepEqual(sorted(subAfter.json.access.read_only), sorted(ALL_PAID));
});
