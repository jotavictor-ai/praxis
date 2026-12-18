import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { spawnSync } from 'node:child_process';
import { initializeDatabase } from './lib/dbInit.js';
import { startSandboxApi } from './test-support/sandboxApi.mjs';
import { acceptTermsOver } from './test-support/terms.mjs';

const PASS_A = `a-${Math.random().toString(36).slice(2)}-senha`;
const PASS_B = `b-${Math.random().toString(36).slice(2)}-senha`;
const API_KEY = `chave-${Math.random().toString(36).slice(2)}`;

let api;
let apiDir;
let base;

async function call(method, url, { cookie, key, actor, body } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
      ...(key ? { authorization: `Bearer ${key}` } : {}),
      ...(actor !== undefined ? { 'x-praxis-actor': actor } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* corpo não é JSON */ }
  return { status: res.status, json, text, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}

test('migração idempotente adiciona business_monthly_goal_cents em user_settings sem perder dados', () => {
  const db = new Database(':memory:');
  try {
    initializeDatabase(db);
    db.exec("UPDATE user_settings SET full_name = 'Maria' WHERE id = 'default'");
    const colsBefore = db.pragma('table_info(user_settings)').map(c => c.name);
    assert.ok(colsBefore.includes('business_monthly_goal_cents'));
    db.exec('ALTER TABLE user_settings DROP COLUMN business_monthly_goal_cents');
    initializeDatabase(db);
    initializeDatabase(db);
    const row = db.prepare("SELECT full_name, business_monthly_goal_cents FROM user_settings WHERE id = 'default'").get();
    assert.deepEqual(row, { full_name: 'Maria', business_monthly_goal_cents: null });
  } finally {
    db.close();
  }
});

test.before(async () => {
  api = await startSandboxApi({ apiKey: API_KEY, password: PASS_A, prefix: 'praxis-biz-simple-' });
  ({ apiDir, base } = api);
});
test.after(() => api?.stop());

test('cliente define meta do mês em centavos inteiros, lança recebimento e marca recebido com isolamento entre contas', async () => {
  const made = spawnSync(process.execPath, ['scripts/create-user.mjs', 'cliente.biz', 'Clara'], {
    cwd: apiDir, env: { ...process.env, PRAXIS_NEW_USER_PASSWORD: PASS_B }, encoding: 'utf8',
  });
  assert.equal(made.status, 0, made.stderr);

  const ownerCookie = (await call('POST', '/api/auth/login', { body: { password: PASS_A } })).cookie;
  const clientCookie = (await call('POST', '/api/auth/login', { body: { username: 'cliente.biz', password: PASS_B } })).cookie;
  await acceptTermsOver(base, clientCookie);

  // Meta inicial é null (nunca 0 inventado).
  const initialSummary = await call('GET', '/api/business/money/summary', { cookie: clientCookie });
  assert.equal(initialSummary.status, 200, initialSummary.text);
  const initialGoal = await call('GET', '/api/business/money/goal', { cookie: clientCookie });
  assert.equal(initialGoal.status, 200, initialGoal.text);
  assert.equal(initialGoal.json.monthly_goal_cents, null);

  // Validação rígida de centavos inteiros na meta.
  for (const bad of [0, -500, 120.5, '500000', true]) {
    const res = await call('PUT', '/api/business/money/goal', { cookie: clientCookie, body: { monthly_goal_cents: bad } });
    assert.equal(res.status, 400, `meta inválida ${JSON.stringify(bad)} deve dar 400`);
  }
  // Agente via API key não muda meta nem baixa recebimento manual.
  assert.equal((await call('PUT', '/api/business/money/goal', { key: API_KEY, actor: 'midas', body: { monthly_goal_cents: 500000 } })).status, 403);

  // Cliente define meta de R$ 10.000,00 (1000000 centavos).
  const goalSet = await call('PUT', '/api/business/money/goal', { cookie: clientCookie, body: { monthly_goal_cents: 1000000 } });
  assert.equal(goalSet.status, 200, goalSet.text);
  assert.equal(goalSet.json.monthly_goal_cents, 1000000);

  // Isolamento: dono continua com meta null.
  const ownerGoal = await call('GET', '/api/business/money/goal', { cookie: ownerCookie });
  assert.equal(ownerGoal.json.monthly_goal_cents, null);

  // Cliente cria cliente + proposta.
  const cli = await call('POST', '/api/business/clients', {
    cookie: clientCookie,
    body: { name: 'Padaria Sol', kind: 'empresa', status: 'ativo' },
  });
  assert.equal(cli.status, 201, cli.text);
  const deal = await call('POST', '/api/business/deals', {
    cookie: clientCookie,
    body: { title: 'Identidade visual', type: 'projeto', category: 'outro', stage: 'implantacao', client_id: cli.json.id, est_value_cents: 450000 },
  });
  assert.equal(deal.status, 201, deal.text);

  const today = initialSummary.json.today;
  const month = initialSummary.json.month;

  // Criar recebimento manual rejeita centavos inválidos e chave de agente.
  for (const bad of [0, -100, 99.9, '1000']) {
    const res = await call('POST', '/api/business/money/receivables', {
      cookie: clientCookie,
      body: { deal_id: deal.json.id, amount_cents: bad, due_on: today },
    });
    assert.equal(res.status, 400, `amount_cents=${bad}`);
  }
  assert.equal((await call('POST', '/api/business/money/receivables', {
    key: API_KEY, actor: 'midas', body: { deal_id: deal.json.id, amount_cents: 250000, due_on: today },
  })).status, 403);

  // Cria recebimento válido de R$ 2.500,00 (250000 centavos) para hoje (neste mês).
  const rec = await call('POST', '/api/business/money/receivables', {
    cookie: clientCookie,
    body: { deal_id: deal.json.id, amount_cents: 250000, due_on: today, description: 'Entrada 50%' },
  });
  assert.equal(rec.status, 201, rec.text);
  assert.equal(rec.json.status, 'prevista');
  assert.equal(rec.json.amount_cents, 250000);

  const beforeReceive = await call('GET', `/api/business/money/summary?month=${month}`, { cookie: clientCookie });
  assert.equal(beforeReceive.json.receivable_cents, 250000);
  assert.equal(beforeReceive.json.receivable_count, 1);
  assert.equal(beforeReceive.json.received_cents, 0);
  const goalRead = await call('GET', '/api/business/money/goal', { cookie: clientCookie });
  assert.equal(goalRead.json.monthly_goal_cents, 1000000);

  // Agente não pode marcar recebido na rota manual; outra conta recebe 404.
  assert.equal((await call('POST', `/api/business/money/receivables/${rec.json.id}/receive`, { key: API_KEY, actor: 'midas', body: {} })).status, 403);
  assert.equal((await call('POST', `/api/business/money/receivables/${rec.json.id}/receive`, { cookie: ownerCookie, body: {} })).status, 404);

  // Cliente marca recebido.
  const received = await call('POST', `/api/business/money/receivables/${rec.json.id}/receive`, {
    cookie: clientCookie,
    body: { method: 'pix' },
  });
  assert.equal(received.status, 200, received.text);
  assert.equal(received.json.status, 'recebida');
  assert.equal(received.json.received_on, today);
  assert.equal(received.json.method, 'pix');

  // Repetir marcação é idempotente.
  const again = await call('POST', `/api/business/money/receivables/${rec.json.id}/receive`, {
    cookie: clientCookie,
    body: {},
  });
  assert.equal(again.status, 200);
  assert.equal(again.json.status, 'recebida');
  assert.equal(again.json.received_on, today);

  // Resumo agora mostra R$ 2.500,00 recebidos e 0 a receber.
  const afterReceive = await call('GET', `/api/business/money/summary?month=${month}`, { cookie: clientCookie });
  assert.equal(afterReceive.json.received_cents, 250000);
  assert.equal(afterReceive.json.received_count, 1);
  assert.equal(afterReceive.json.receivable_cents, 0);

  // Limpar meta volta para null.
  const cleared = await call('PUT', '/api/business/money/goal', { cookie: clientCookie, body: { monthly_goal_cents: null } });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.json.monthly_goal_cents, null);
});
