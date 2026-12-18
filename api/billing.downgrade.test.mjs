/**
 * Fase F · Unidade 3: descida de plano sem quebrar nada.
 *
 * Prova unitária (resolveAccess + webhook highest_paid_plan) e prova no server.js real (sandbox isolada,
 * PRAXIS_ENV_ONLY=1, PRAXIS_PLAN_ENFORCEMENT=1, sem segredo e sem serviço real):
 * 1. Conta sobe para Business, salva dados reais em Finanças, Negócios, CRM, Conteúdo e usa 15 conversas da praxIA.
 * 2. Desce Business → Pro: dados de Negócios, CRM e Conteúdo continuam legíveis (200) sem sumir; escrita dá 402
 *    com read_only: true; GET /api/content/cards devolve can_create: false e read_only: true; Pro segue ativo.
 * 3. Desce Pro → Free (ou carência expirada): Finanças manual segue 200 (leitura e escrita); ingest bancária dá 402
 *    com read_only: true; Negócios, CRM e Conteúdo continuam em só leitura (200 sem sumir); praxIA com 15 usadas hoje
 *    e limite Free 10 devolve usage 200 sem 500, chat no modelo devolve 200 route='limit' com link '/assinatura' e
 *    pergunta rápida local continua 200; Conexões de IA (MCP) bloqueia com 402 read_only: true.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import express from 'express';
import { resolveAccess } from './lib/entitlements.js';
import { initAuthSchema } from './praxisAuth.js';
import { createAsaasWebhook } from './lib/billing/webhook.js';
import { createAiUsage, initAiUsageSchema, setAiUsage } from './lib/aiUsage.js';
import { registerPraxiaChatRoutes } from './routes/praxiaChat.js';
import { registerPraxiaUsageRoutes } from './routes/praxiaUsage.js';
import { createFakeAsaas } from './test-support/fakeAsaas.mjs';
import { acceptTermsOver } from './test-support/terms.mjs';
import { issueTokenPair } from './lib/oauth/tokens.js';
import { startTestServer } from './test-support/helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SEC = 1000;
const DAY = 24 * 60 * 60 * SEC;
const P = Date.parse('2027-03-15T12:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();
const sorted = (list) => [...list].sort();

const BUSINESS_ONLY = ['crm', 'content', 'business', 'governance'];
const PRO_ONLY = ['praxia_plus', 'voice', 'mcp', 'finance_full', 'reviews_smart'];
const ALL_PAID = [...PRO_ONLY, ...BUSINESS_ONLY];

function conta(campos = {}) {
  return { id: 'u-bia', legacy_owner: 0, is_demo: 0, ...campos };
}

test('resolveAccess: descida Business → Pro mantém módulos Business em read_only (agendada e aplicada)', () => {
  // Caso A: troca agendada Business → Pro entrando em vigor após paid_until (carência no Pro).
  const agendada = conta({
    plan: 'business',
    plan_status: 'active',
    pending_plan: 'pro',
    pending_plan_cycle: 'monthly',
    paid_until: iso(P),
    had_paid_plan: 1,
    highest_paid_plan: 'business',
  });
  const naDescida = resolveAccess(agendada, { now: P + SEC, enforcement: true });
  assert.equal(naDescida.effective_plan, 'pro');
  assert.deepEqual(sorted(naDescida.read_only), sorted(BUSINESS_ONLY));

  // Caso B: webhook já aplicou plan='pro' ativo no ciclo seguinte, mas highest_paid_plan='business'.
  const jaNoPro = conta({
    plan: 'pro',
    plan_status: 'active',
    paid_until: iso(P + 30 * DAY),
    had_paid_plan: 1,
    highest_paid_plan: 'business',
  });
  const ativoNoPro = resolveAccess(jaNoPro, { now: P, enforcement: true });
  assert.equal(ativoNoPro.effective_plan, 'pro');
  assert.equal(ativoNoPro.status, 'active');
  assert.deepEqual(sorted(ativoNoPro.read_only), sorted(BUSINESS_ONLY));

  // Caso C: depois cancelou do Pro para o Free — continua com leitura de Pro E Business (não perde dados do Business!).
  const caiuParaFree = resolveAccess(
    { ...jaNoPro, plan_status: 'canceled', paid_until: iso(P) },
    { now: P + SEC, enforcement: true },
  );
  assert.equal(caiuParaFree.effective_plan, 'free');
  assert.deepEqual(sorted(caiuParaFree.read_only), sorted(ALL_PAID));

  // Caso D: conta Free que nunca pagou nunca ganha read_only.
  const nuncaPagou = resolveAccess(conta({ plan: 'free', had_paid_plan: 0 }), { now: P, enforcement: true });
  assert.deepEqual(nuncaPagou.read_only, []);
});

test('webhook: grava highest_paid_plan ao confirmar Business e preserva quando desce para Pro', async () => {
  const db = new Database(':memory:');
  try {
    initAuthSchema(db);
    db.prepare(`INSERT INTO praxis_users (id, username, password_hash, plan, pending_plan, pending_plan_cycle, asaas_customer_id, asaas_subscription_id)
      VALUES ('u-bia', 'bia', 'x', 'free', 'business', 'monthly', 'cus_1', 'sub_1')`).run();
    const fake = createFakeAsaas({ apiKey: 'k' });
    fake.subscriptions.set('sub_1', { id: 'sub_1', customer: 'cus_1', cycle: 'MONTHLY', value: 49.9, status: 'ACTIVE', externalReference: 'u-bia' });
    fake.payments.set('pay_biz', { id: 'pay_biz', customer: 'cus_1', subscription: 'sub_1', value: 49.9, dueDate: '2027-03-01', status: 'CONFIRMED', externalReference: 'u-bia' });

    const webhook = createAsaasWebhook({
      controlDb: db,
      fetch: fake.fetch,
      config: () => ({ enabled: true, asaasEnv: 'sandbox', baseUrl: 'https://api-sandbox.asaas.com/v3', apiKey: 'k', webhookToken: 't', graceDays: 7 }),
      now: () => Date.parse('2027-03-01T15:00:00Z'),
      log: { warn() {}, error() {}, log() {} },
    });

    await webhook.processEvent('evt_biz', 'PAYMENT_CONFIRMED', { payment: 'pay_biz', subscription: 'sub_1', customer: 'cus_1' });
    let row = db.prepare('SELECT plan, highest_paid_plan, had_paid_plan FROM praxis_users WHERE id = ?').get('u-bia');
    assert.equal(row.plan, 'business');
    assert.equal(row.highest_paid_plan, 'business');
    assert.equal(row.had_paid_plan, 1);

    // Agenda descida para Pro e confirma o pagamento do mês seguinte (R$ 29,90).
    db.prepare("UPDATE praxis_users SET pending_plan = 'pro', pending_plan_cycle = 'monthly', plan_changed_at = '2027-03-10T12:00:00Z' WHERE id = 'u-bia'").run();
    fake.payments.set('pay_pro', { id: 'pay_pro', customer: 'cus_1', subscription: 'sub_1', value: 29.9, dueDate: '2027-04-02', status: 'CONFIRMED', externalReference: 'u-bia' });
    await webhook.processEvent('evt_pro', 'PAYMENT_CONFIRMED', { payment: 'pay_pro', subscription: 'sub_1', customer: 'cus_1' });

    row = db.prepare('SELECT plan, highest_paid_plan, had_paid_plan FROM praxis_users WHERE id = ?').get('u-bia');
    assert.equal(row.plan, 'pro');
    assert.equal(row.highest_paid_plan, 'business', 'highest_paid_plan preserva o maior plano que a conta já pagou');
  } finally {
    db.close();
  }
});

test('server.js real com enforcement: descida Business → Pro → Free preserva dados em Finanças, Negócios, CRM, Conteúdo, praxIA e Conexões', async (t) => {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-downgrade-'));
  const apiDir = path.join(sandbox, 'api');
  fs.cpSync(here, apiDir, {
    recursive: true,
    filter: (src) => {
      const base = path.basename(src);
      return base !== 'node_modules' && base !== '.env' && base !== 'uploads' && base !== 'data' && !/\.db(-shm|-wal)?$/.test(base);
    },
  });
  fs.symlinkSync(fs.realpathSync(path.join(here, 'node_modules')), path.join(apiDir, 'node_modules'));

  const port = Number(process.env.PRAXIS_E2E_API_PORT || 19731);
  const base = `http://127.0.0.1:${port}`;
  const passOwner = `owner-${Math.random().toString(36).slice(2)}`;
  const passBia = `bia-${Math.random().toString(36).slice(2)}`;
  let log = '';
  const proc = spawn(process.execPath, ['server.js'], {
    cwd: apiDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      PORT: String(port),
      HOST: '127.0.0.1',
      PRAXIS_WEB_AUTH: '1',
      PRAXIS_APP_PASSWORD: passOwner,
      FORJA_APP_PASSWORD: passOwner,
      PRAXIS_COOKIE_SECURE: '0',
      FORJA_CALENDAR_SYNC_ENABLED: '0',
      FORJA_API_KEY: `chave-${Math.random().toString(36).slice(2)}`,
      PRAXIS_API_VERSION: 'teste-downgrade',
      FORJA_TRANSCRIBE_PYTHON: '/bin/false',
      PRAXIS_DATA_DIR: path.join(apiDir, 'data'),
      PRAXIS_MCP: '1',
      PRAXIS_MCP_ACCOUNTS: 'all',
      PRAXIS_PUBLIC_ORIGIN: 'https://onepraxis.app',
      PRAXIS_PLAN_ENFORCEMENT: '1',
      PRAXIS_ENV_ONLY: '1',
      GEMINI_API_KEY: '',
    },
  });
  proc.stdout.on('data', (chunk) => { log += chunk; });
  proc.stderr.on('data', (chunk) => { log += chunk; });
  t.after(() => {
    try { proc.kill('SIGTERM'); } catch { /* encerrado */ }
    try { fs.rmSync(sandbox, { recursive: true, force: true }); } catch { /* ok */ }
  });

  for (let i = 0; i < 100; i += 1) {
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* subindo */ }
    await new Promise((r) => setTimeout(r, 150));
    if (i === 99) throw new Error(`API não subiu na porta ${port}:\n${log.slice(-1500)}`);
  }

  const made = spawnSync(process.execPath, ['scripts/create-user.mjs', 'bia.downgrade', 'Bia Downgrade'], {
    cwd: apiDir,
    env: { PATH: process.env.PATH, PRAXIS_ENV_ONLY: '1', PRAXIS_DATA_DIR: path.join(apiDir, 'data'), PRAXIS_NEW_USER_PASSWORD: passBia },
    encoding: 'utf8',
  });
  assert.equal(made.status, 0, made.stderr);

  async function req(method, url, { cookie, bearer, body } = {}) {
    const res = await fetch(base + url, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
        ...(bearer ? { authorization: `Bearer ${bearer}`, accept: 'application/json, text/event-stream' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* texto */ }
    return { status: res.status, json, text, cookie: (res.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ') };
  }

  const login = await req('POST', '/api/auth/login', { body: { username: 'bia.downgrade', password: passBia } });
  assert.equal(login.status, 200, login.text);
  const cookie = login.cookie;
  const userId = login.json.user.id;
  await acceptTermsOver(base, cookie);

  const dbPath = path.join(apiDir, 'praxis.db');
  const setUserPlan = (sql, ...args) => {
    const db = new Database(dbPath);
    try { db.prepare(sql).run(...args); } finally { db.close(); }
  };

  // 1) Conta começa ativa no Business: cria dados reais em todos os módulos.
  const future = new Date(Date.now() + 20 * DAY).toISOString();
  setUserPlan(
    "UPDATE praxis_users SET plan = 'business', plan_status = 'active', billing_cycle = 'monthly', paid_until = ?, had_paid_plan = 1, highest_paid_plan = 'business' WHERE id = ?",
    future, userId,
  );

  // Finanças (manual)
  const finTx = await req('POST', '/api/finance/transactions', {
    cookie,
    body: { amount: 42.5, direction: 'out', category: 'alimentacao', description: 'Almoço teste', date: '2026-12-18' },
  });
  assert.equal(finTx.status, 201, finTx.text);

  // Negócios (cliente + negócio)
  const bizClient = await req('POST', '/api/business/clients', {
    cookie,
    body: { name: 'Cliente Guardado', kind: 'empresa', status: 'ativo' },
  });
  assert.equal(bizClient.status, 201, bizClient.text);
  const bizDeal = await req('POST', '/api/business/deals', {
    cookie,
    body: { title: 'Projeto Guardado', client_id: bizClient.json.id, stage: 'implantacao', type: 'projeto', category: 'software' },
  });
  assert.equal(bizDeal.status, 201, bizDeal.text);

  // CRM
  const crmAcc = await req('POST', '/api/crm/accounts', {
    cookie,
    body: { name: 'Farmácia Guardada', kind: 'lead', in_portfolio: true },
  });
  assert.equal(crmAcc.status, 201, crmAcc.text);

  // Conteúdo: semeia uma peça já salva na conta da Bia (o fluxo editorial de criação é restrito ao titular,
  // mas a leitura e o bloqueio de escrita por plano precisam preservar o conteúdo salvo na descida).
  const userDbPath = path.join(apiDir, 'data', 'users', `${userId}.db`);
  const cardId = 'card-guardada-1';
  {
    const userDb = new Database(userDbPath);
    const nowIso = new Date().toISOString();
    try {
      userDb.prepare(`INSERT INTO content_cards (id, title, profile, format, origin, stage, owner, revision, created_at, updated_at)
        VALUES (?, 'Peça Guardada', 'jotav.fit', 'reels', 'ideia', 'ideia', 'iris', 0, ?, ?)`).run(cardId, nowIso, nowIso);
    } finally {
      userDb.close();
    }
  }
  const contentListBiz = await req('GET', '/api/content/cards', { cookie });
  assert.equal(contentListBiz.status, 200, contentListBiz.text);
  assert.ok(contentListBiz.json.cards.some((c) => c.title === 'Peça Guardada'));

  // Emite token MCP válido enquanto está paga, para testar revogação de acesso na descida.
  const controlDb = new Database(dbPath);
  let mcpToken;
  try {
    mcpToken = issueTokenPair(controlDb, {
      userId,
      clientId: 'https://ia.exemplo/client.json',
      scope: 'routine:read routine:write business:read business:write crm:read governance:read finance:read',
      resource: 'https://onepraxis.app/api/mcp',
      now: Date.now(),
    }).access_token;

    // Simula 15 conversas da praxIA feitas hoje (dentro do limite Business 150, acima do Free 10).
    const todayFortaleza = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
    controlDb.prepare(`INSERT INTO praxis_ai_usage (owner_ref, day, route, model, calls, input_tokens, output_tokens, est_cost_micros)
      VALUES (?, ?, 'chat', 'gemini-3.5-flash-lite', 15, 1000, 500, 100)`).run(userId, todayFortaleza);
  } finally {
    controlDb.close();
  }

  // 2) Desce Business → Pro (ativo no Pro, highest_paid_plan='business').
  setUserPlan(
    "UPDATE praxis_users SET plan = 'pro', plan_status = 'active', paid_until = ?, had_paid_plan = 1, highest_paid_plan = 'business' WHERE id = ?",
    future, userId,
  );

  const mePro = await req('GET', '/api/auth/me', { cookie });
  assert.equal(mePro.status, 200);
  assert.equal(mePro.json.user.access.effective_plan, 'pro');
  assert.deepEqual(sorted(mePro.json.user.access.read_only), sorted(BUSINESS_ONLY));

  // Negócios continua 200 na leitura com dados guardados; escrita dá 402 com read_only.
  const bizOverviewPro = await req('GET', '/api/business/overview', { cookie });
  assert.equal(bizOverviewPro.status, 200, bizOverviewPro.text);
  const bizDealsPro = await req('GET', '/api/business/deals', { cookie });
  assert.equal(bizDealsPro.status, 200, bizDealsPro.text);
  assert.ok(bizDealsPro.json.some((d) => d.title === 'Projeto Guardado'), 'negócio guardado precisa continuar visível');
  const bizWritePro = await req('POST', '/api/business/clients', { cookie, body: { name: 'Novo bloqueado', kind: 'empresa' } });
  assert.equal(bizWritePro.status, 402);
  assert.equal(bizWritePro.json.code, 'plan_required');
  assert.equal(bizWritePro.json.required_plan, 'business');
  assert.equal(bizWritePro.json.read_only, true);

  // CRM continua 200 na leitura com conta guardada; escrita dá 402 com read_only.
  const crmListPro = await req('GET', '/api/crm/accounts', { cookie });
  assert.equal(crmListPro.status, 200, crmListPro.text);
  assert.ok(crmListPro.json.some((a) => a.name === 'Farmácia Guardada'), 'conta CRM guardada precisa continuar visível');
  const crmWritePro = await req('POST', '/api/crm/accounts', { cookie, body: { name: 'Lead bloqueado' } });
  assert.equal(crmWritePro.status, 402);
  assert.equal(crmWritePro.json.read_only, true);

  // Conteúdo continua 200 com peça guardada e can_create: false + read_only: true.
  const contentListPro = await req('GET', '/api/content/cards', { cookie });
  assert.equal(contentListPro.status, 200, contentListPro.text);
  assert.ok(contentListPro.json.cards.some((c) => c.title === 'Peça Guardada'), 'peça guardada precisa continuar visível');
  assert.equal(contentListPro.json.can_create, false, 'em só leitura can_create deve ser false');
  assert.equal(contentListPro.json.read_only, true);
  const contentDetailPro = await req('GET', `/api/content/cards/${cardId}`, { cookie });
  assert.equal(contentDetailPro.status, 200);
  assert.equal(contentDetailPro.json.read_only, true);
  const contentWritePro = await req('POST', '/api/content/cards', { cookie, body: { title: 'Bloqueada', profile: 'joao', format: 'reels' } });
  assert.equal(contentWritePro.status, 402);
  assert.equal(contentWritePro.json.read_only, true);

  // 3) Desce para Free (cancelado e período expirado; highest_paid_plan='business').
  const past = new Date(Date.now() - 2 * DAY).toISOString();
  setUserPlan(
    "UPDATE praxis_users SET plan = 'pro', plan_status = 'canceled', paid_until = ?, had_paid_plan = 1, highest_paid_plan = 'business' WHERE id = ?",
    past, userId,
  );

  const meFree = await req('GET', '/api/auth/me', { cookie });
  assert.equal(meFree.status, 200);
  assert.equal(meFree.json.user.access.effective_plan, 'free');
  assert.deepEqual(sorted(meFree.json.user.access.read_only), sorted(ALL_PAID));

  // Finanças manual continua 200 (leitura e escrita); ingestão automática dá 402 com read_only.
  const finOverviewFree = await req('GET', '/api/finance/overview', { cookie });
  assert.equal(finOverviewFree.status, 200, finOverviewFree.text);
  const finWriteFree = await req('POST', '/api/finance/transactions', {
    cookie,
    body: { amount: 18, direction: 'out', category: 'alimentacao', description: 'Café no Free', date: '2026-12-18' },
  });
  assert.equal(finWriteFree.status, 201, finWriteFree.text);
  const finIngestFree = await req('POST', '/api/finance/ingest/pluggy', { cookie, body: { transactions: [] } });
  assert.equal(finIngestFree.status, 402);
  assert.equal(finIngestFree.json.code, 'plan_required');
  assert.equal(finIngestFree.json.required_plan, 'pro');
  assert.equal(finIngestFree.json.read_only, true);

  // Negócios, CRM e Conteúdo continuam em 200 só leitura mesmo no Free!
  assert.equal((await req('GET', '/api/business/deals', { cookie })).status, 200);
  assert.equal((await req('GET', '/api/crm/accounts', { cookie })).status, 200);
  const contentFree = await req('GET', '/api/content/cards', { cookie });
  assert.equal(contentFree.status, 200);
  assert.equal(contentFree.json.can_create, false);
  assert.equal(contentFree.json.read_only, true);

  // praxIA com franquia (usou 15 hoje, Free tem 10): uso responde 200 sem 500; pergunta rápida local segue 200.
  const usageFree = await req('GET', '/api/praxia/usage', { cookie });
  assert.equal(usageFree.status, 200, usageFree.text);
  assert.equal(usageFree.json.used_today, 15);
  assert.equal(usageFree.json.limit_today, 10);

  const chatLocalFree = await req('POST', '/api/praxia/chat', {
    cookie,
    body: { message: 'o que tenho hoje?' },
  });
  assert.equal(chatLocalFree.status, 200, chatLocalFree.text);
  assert.equal(chatLocalFree.json.route, 'local');

  // Conexões de IA (MCP): token emitido antes do downgrade agora é barrado com 402 plan_required (read_only: true).
  const mcpFree = await req('POST', '/api/mcp', {
    bearer: mcpToken,
    body: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
  });
  assert.equal(mcpFree.status, 402, mcpFree.text);
  assert.equal(mcpFree.json.code, 'plan_required');
  assert.equal(mcpFree.json.required_plan, 'pro');
  assert.equal(mcpFree.json.read_only, true);
});

test('praxIA após descida acima da cota (15 usadas no Pro → limite 10 no Free): devolve route=limit com link /assinatura sem chamar modelo', async (t) => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  initAiUsageSchema(db);
  const fixedNow = Date.parse('2027-03-15T15:00:00.000Z');
  db.prepare(`INSERT INTO praxis_ai_usage (owner_ref, day, route, model, calls, input_tokens, output_tokens, est_cost_micros)
    VALUES ('u-bia', '2027-03-15', 'chat', 'gemini-3.5-flash-lite', 15, 1000, 500, 100)`).run();

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.praxisAuth = { type: 'session', user: { id: 'u-bia', legacy_owner: false } };
    req.praxisOwner = 'u-bia';
    req.praxisAccess = resolveAccess(
      conta({ plan: 'pro', plan_status: 'canceled', paid_until: iso(fixedNow - DAY), had_paid_plan: 1, highest_paid_plan: 'pro' }),
      { now: fixedNow, enforcement: true },
    );
    next();
  });
  setAiUsage(app, createAiUsage({ db, now: () => fixedNow }));
  registerPraxiaUsageRoutes(app, { now: () => fixedNow });
  let modelCalls = 0;
  registerPraxiaChatRoutes(app, {
    actions: { toolsFor: () => [], confirm: async () => null },
    services: {},
    insights: {},
    getLocalDateString: () => '2027-03-15',
    isDemoScope: () => false,
    geminiApiKey: 'chave-falsa-apenas-teste',
    requestModel: async () => { modelCalls += 1; throw new Error('não pode chamar o modelo acima da cota'); },
    now: () => fixedNow,
  });

  const server = await startTestServer(app);
  t.after(() => server.close());

  const usageRes = await fetch(`${server.base}/api/praxia/usage`);
  assert.equal(usageRes.status, 200);
  const usageJson = await usageRes.json();
  assert.equal(usageJson.used_today, 15);
  assert.equal(usageJson.limit_today, 10);

  const chatRes = await fetch(`${server.base}/api/praxia/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: 'Me ajuda a montar um plano de estudos para os próximos três meses?' }),
  });
  assert.equal(chatRes.status, 200);
  const chatJson = await chatRes.json();
  assert.equal(chatJson.route, 'limit');
  assert.equal(modelCalls, 0, 'nunca chama modelo quando já passou da franquia');
  assert.ok(chatJson.actions.some((a) => a.link === '/assinatura'), 'limite oferece link para /assinatura');
});
