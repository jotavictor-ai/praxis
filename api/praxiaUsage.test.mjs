/**
 * Fase 5 · unidade 1 (FROZEN 3, 8.5 e 8.11): medidor e franquia persistentes da praxIA.
 * - praxis_ai_usage no banco de controle: contador do dia lido do banco (sobrevive a reinício), tokens e custo.
 * - Um contador só para chat, ask, confront e parse-voice; titular e chave dos agentes com teto de segurança
 *   PRAXIS_OWNER_AI_DAILY_CAP (500) e aviso no log a 80%.
 * - GET /api/praxia/usage (própria conta) e /usage/owners (só titular, account_ref = hash curto da Fase 3).
 * - Exportação só das próprias linhas; exclusão de conta apaga as linhas da conta.
 * Modelo sempre falso (fetch injetado). O server.js real sobe só com PRAXIS_ENV_ONLY=1 e GEMINI_API_KEY vazio.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import express from 'express';
import { AI_PRICES, estimateCostMicros } from './lib/aiPricing.js';
import {
  createAiUsage, dailyLimitFor, initAiUsageSchema, ownerAiDailyCap, usageDay, usageResetsAt,
} from './lib/aiUsage.js';
import { exportableName } from './lib/exportPolicy.js';
import { deleteAccountRecords } from './lib/accountDeletion.js';
import { initAuthSchema } from './praxisAuth.js';
import { initializeDatabase } from './lib/dbInit.js';
import { accountRef } from './routes/billing.js';
import { registerOpsRoutes } from './routes/ops.js';
import { resolveAccess } from './lib/entitlements.js';
import { buildAccountApp, API_KEY } from './test-support/accountApp.mjs';
import { bootServer, copyApi, httpCall } from './test-support/praxiaServer.mjs';
import { startTestServer } from './test-support/helpers.mjs';

function withEnv(t, values) {
  const previous = {};
  for (const [key, value] of Object.entries(values)) {
    previous[key] = process.env[key];
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  t.after(() => { for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });
}

const NOON = Date.parse('2026-12-15T12:00:00-03:00');
const memoryUsage = (now = () => NOON, log = { warn() {} }) => {
  const db = new Database(':memory:');
  initAiUsageSchema(db);
  return { db, usage: createAiUsage({ db, now, log }) };
};

test('preço por modelo: custo em micro-dólares por tabela fixa; modelo desconhecido usa o preço mais caro', () => {
  const lite = AI_PRICES['gemini-3.5-flash-lite'];
  const flash = AI_PRICES['gemini-3.5-flash'];
  assert.ok(lite && flash, 'os dois modelos da praxIA têm preço');
  for (const entry of [lite, flash]) {
    assert.ok(entry.input_usd_per_million > 0 && entry.output_usd_per_million > 0);
    assert.match(entry.as_of, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(entry.source.startsWith('https://'));
  }
  // 1 milhão de tokens de entrada custa exatamente o preço de entrada (em micro-dólares: × 1 000 000 / 1 000 000).
  assert.equal(estimateCostMicros('gemini-3.5-flash-lite', { input_tokens: 1_000_000, output_tokens: 0 }), Math.round(lite.input_usd_per_million * 1_000_000));
  assert.equal(estimateCostMicros('gemini-3.5-flash', { input_tokens: 0, output_tokens: 2000 }), Math.round(flash.output_usd_per_million * 2000));
  assert.equal(estimateCostMicros('gemini-3.5-flash-lite', { input_tokens: 0, output_tokens: 0 }), 0);
  const maxOut = Math.max(...Object.values(AI_PRICES).map((p) => p.output_usd_per_million));
  assert.equal(estimateCostMicros('modelo-que-nao-existe', { input_tokens: 0, output_tokens: 1000 }), Math.round(maxOut * 1000));
  assert.equal(estimateCostMicros('gemini-3.5-flash', { input_tokens: -5, output_tokens: 'x' }), 0, 'contagem inválida não vira custo');
});

test('dia da franquia em Fortaleza (UTC-3) e hora em que zera', () => {
  assert.equal(usageDay(Date.parse('2026-12-15T02:59:00Z')), '2026-12-14');
  assert.equal(usageDay(Date.parse('2026-12-15T03:00:00Z')), '2026-12-15');
  assert.equal(usageResetsAt(Date.parse('2026-12-15T12:00:00-03:00')), '2026-12-16T03:00:00.000Z');
});

test('teto do dia: titular e chave pelo PRAXIS_OWNER_AI_DAILY_CAP (500); plano só com enforcement; senão a cota de env', (t) => {
  withEnv(t, { PRAXIS_OWNER_AI_DAILY_CAP: undefined, PRAXIS_MODEL_DAILY_QUOTA: undefined });
  assert.equal(ownerAiDailyCap(), 500);
  assert.deepEqual(dailyLimitFor({ praxisOwner: 'legacy', praxisAuth: { type: 'api_key' } }), { limit: 500, kind: 'owner' });
  assert.deepEqual(dailyLimitFor({ praxisOwner: 'legacy', praxisAuth: { type: 'session', user: { legacy_owner: true } } }), { limit: 500, kind: 'owner' });
  const free = resolveAccess({ id: 'u-free', plan: 'free' }, { now: NOON, enforcement: true });
  assert.deepEqual(dailyLimitFor({ praxisOwner: 'u-free', praxisAccess: free }), { limit: 10, kind: 'plan' });
  const off = resolveAccess({ id: 'u-free', plan: 'free' }, { now: NOON, enforcement: false });
  assert.deepEqual(dailyLimitFor({ praxisOwner: 'u-free', praxisAccess: off }), { limit: 60, kind: 'env' });
  assert.deepEqual(dailyLimitFor({ praxisOwner: 'u-x' }), { limit: 60, kind: 'env' });
  withEnv(t, { PRAXIS_OWNER_AI_DAILY_CAP: '7', PRAXIS_MODEL_DAILY_QUOTA: '0' });
  assert.deepEqual(dailyLimitFor({ praxisOwner: 'legacy' }), { limit: 7, kind: 'owner' });
  assert.deepEqual(dailyLimitFor({ praxisOwner: 'u-x' }), { limit: 0, kind: 'env' }, '0 fecha (QA r1 Q6)');
  withEnv(t, { PRAXIS_OWNER_AI_DAILY_CAP: 'lixo' });
  assert.equal(ownerAiDailyCap(), 500, 'valor inválido volta ao padrão');
});

test('reserva: uma unidade por pedido, todas as rotas no mesmo contador, nega no teto com a hora que zera', () => {
  const { usage } = memoryUsage();
  assert.equal(usage.reserve('u-a', { route: 'chat', model: 'gemini-3.5-flash-lite', limit: 3 }).allowed, true);
  assert.equal(usage.reserve('u-a', { route: 'ask', model: 'gemini-3.5-flash', limit: 3 }).allowed, true);
  assert.equal(usage.reserve('u-a', { route: 'parse-voice', model: 'gemini-3.5-flash', limit: 3 }).allowed, true);
  const denied = usage.reserve('u-a', { route: 'confront', model: 'gemini-3.5-flash', limit: 3 });
  assert.equal(denied.allowed, false);
  assert.equal(denied.used, 3);
  assert.equal(denied.resets_at, '2026-12-16T03:00:00.000Z');
  assert.ok(denied.retryAfterSeconds > 0 && denied.retryAfterSeconds <= 15 * 3600);
  assert.equal(usage.usedToday('u-a'), 3);
  assert.deepEqual(usage.byRoute('u-a'), { chat: 1, ask: 1, 'parse-voice': 1 });
  assert.equal(usage.usedToday('u-b'), 0, 'conta vizinha não divide o contador');
  assert.equal(usage.reserve('u-b', { route: 'chat', model: 'm', limit: 0 }).allowed, false, 'teto 0 fecha');
});

test('medidor: tokens e custo somam na linha do modelo sem gastar outra unidade da franquia', () => {
  const { db, usage } = memoryUsage();
  usage.reserve('u-a', { route: 'chat', model: 'gemini-3.5-flash-lite', limit: 10 });
  usage.record('u-a', { route: 'chat', model: 'gemini-3.5-flash-lite', input_tokens: 1200, output_tokens: 300 });
  usage.record('u-a', { route: 'chat', model: 'gemini-3.5-flash-lite', input_tokens: 800, output_tokens: 100 });
  const row = db.prepare('SELECT * FROM praxis_ai_usage').get();
  assert.deepEqual({ ...row }, {
    owner_ref: 'u-a', day: '2026-12-15', route: 'chat', model: 'gemini-3.5-flash-lite', calls: 1,
    input_tokens: 2000, output_tokens: 400,
    est_cost_micros: estimateCostMicros('gemini-3.5-flash-lite', { input_tokens: 1200, output_tokens: 300 })
      + estimateCostMicros('gemini-3.5-flash-lite', { input_tokens: 800, output_tokens: 100 }),
  });
  assert.equal(usage.usedToday('u-a'), 1);
});

test('franquia sobrevive a reinício: o contador vem do banco, não da memória', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-ai-usage-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'praxis.db');
  let db = new Database(file);
  initAiUsageSchema(db);
  let usage = createAiUsage({ db, now: () => NOON, log: { warn() {} } });
  assert.equal(usage.reserve('u-a', { route: 'chat', model: 'm', limit: 2 }).allowed, true);
  assert.equal(usage.reserve('u-a', { route: 'ask', model: 'm', limit: 2 }).allowed, true);
  db.close();
  // "Reinício": processo novo = banco reaberto e medidor novo, sem nada em memória.
  db = new Database(file);
  initAiUsageSchema(db);
  usage = createAiUsage({ db, now: () => NOON, log: { warn() {} } });
  t.after(() => db.close());
  assert.equal(usage.usedToday('u-a'), 2);
  assert.equal(usage.reserve('u-a', { route: 'chat', model: 'm', limit: 2 }).allowed, false, 'a cota gasta antes do reinício continua gasta');
  // No dia seguinte (Fortaleza), zera.
  const tomorrow = createAiUsage({ db, now: () => NOON + 24 * 3600 * 1000, log: { warn() {} } });
  assert.equal(tomorrow.reserve('u-a', { route: 'chat', model: 'm', limit: 2 }).allowed, true);
});

test('titular: aviso no log ao passar de 80% do teto de segurança, uma vez por dia, sem dado pessoal', () => {
  const warnings = [];
  const { usage } = memoryUsage(() => NOON, { warn: (...args) => warnings.push(args.join(' ')) });
  for (let i = 0; i < 7; i += 1) usage.reserve('legacy', { route: 'ask', model: 'm', limit: 10 });
  assert.equal(warnings.length, 0, 'abaixo de 80% não avisa');
  usage.reserve('legacy', { route: 'ask', model: 'm', limit: 10 });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /80%/);
  assert.match(warnings[0], /8\/10/);
  usage.reserve('legacy', { route: 'ask', model: 'm', limit: 10 });
  usage.reserve('legacy', { route: 'ask', model: 'm', limit: 10 });
  assert.equal(usage.reserve('legacy', { route: 'ask', model: 'm', limit: 10 }).allowed, false, 'no teto, nega');
  assert.equal(warnings.length, 1, 'um aviso por dia');
  const other = memoryUsage(() => NOON, { warn: (...args) => warnings.push(args.join(' ')) });
  for (let i = 0; i < 9; i += 1) other.usage.reserve('u-conta', { route: 'ask', model: 'm', limit: 10 });
  assert.equal(warnings.length, 1, 'o aviso de 80% é do teto de segurança do titular e da chave');
});

test('ask, confront e parse-voice dividem o contador do banco; titular e chave param no PRAXIS_OWNER_AI_DAILY_CAP', async (t) => {
  withEnv(t, { PRAXIS_MODEL_DAILY_QUOTA: '3', PRAXIS_OWNER_AI_DAILY_CAP: '4' });
  t.mock.method(console, 'warn', () => {});
  let modelCalls = 0;
  const requestModel = async () => {
    modelCalls += 1;
    return new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ lines: ['a'], items: [] }) } }],
      usage: { prompt_tokens: 100, completion_tokens: 20 },
    }), { status: 200 });
  };
  const insights = {
    ask: async () => ({ facts: [], phrasings: [['a', 'b']] }),
    avoidance: async () => ({ headline: 'Nada pesado.', bullets: [], items: [] }),
  };
  const app = await buildAccountApp(t, { models: { insights, requestModel } });
  const A = await app.newPasswordAccount('ana.cota');
  assert.equal((await app.call('POST', '/api/praxia/ask', { cookie: A.cookie, body: { question_id: 'semana' } })).status, 200);
  assert.equal((await app.call('POST', '/api/praxia/confront', { cookie: A.cookie, body: {} })).status, 200);
  assert.equal((await app.call('POST', '/api/parse-voice', { cookie: A.cookie, body: { text: 'comprar pão' } })).status, 200);
  const over = await app.call('POST', '/api/praxia/ask', { cookie: A.cookie, body: { question_id: 'semana' } });
  assert.deepEqual([over.status, over.json.code], [429, 'model_rate_limited'], 'a quarta chamada passa do teto 3, qualquer rota');
  assert.equal(modelCalls, 3);

  const mine = await app.call('GET', '/api/praxia/usage', { cookie: A.cookie });
  assert.equal(mine.status, 200);
  assert.equal(mine.headers.get('cache-control'), 'private, no-store');
  assert.equal(mine.json.used_today, 3);
  assert.equal(mine.json.limit_today, 3);
  assert.match(mine.json.resets_at, /T03:00:00\.000Z$/);
  assert.deepEqual(mine.json.by_route, { ask: 1, confront: 1, 'parse-voice': 1 });

  // Titular (sessão) e chave dos agentes: mesmo contador 'legacy', teto de segurança 4.
  const owner = app.cookieFor('u-owner');
  for (let i = 0; i < 2; i += 1) assert.equal((await app.call('POST', '/api/praxia/ask', { cookie: owner, body: { question_id: 'semana' } })).status, 200);
  for (let i = 0; i < 2; i += 1) assert.equal((await app.call('POST', '/api/praxia/ask', { key: API_KEY, body: { question_id: 'semana' } })).status, 200);
  const ownerOver = await app.call('POST', '/api/praxia/ask', { key: API_KEY, body: { question_id: 'semana' } });
  assert.deepEqual([ownerOver.status, ownerOver.json.code], [429, 'model_rate_limited'], 'a chave passa do teto de segurança');
  const ownerUsage = await app.call('GET', '/api/praxia/usage', { cookie: owner });
  assert.equal(ownerUsage.json.used_today, 4);
  assert.equal(ownerUsage.json.limit_today, null, 'titular: sem teto de plano para mostrar');
});

test('usage/owners: só titular (sessão ou chave), por conta com o hash curto da Fase 3, sem nome, e-mail nem texto', async (t) => {
  const requestModel = async () => new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({ lines: ['a'] }) } }],
    usage: { prompt_tokens: 1000, completion_tokens: 50 },
  }), { status: 200 });
  const insights = { ask: async () => ({ facts: [], phrasings: [['a', 'b']] }), avoidance: async () => ({ headline: 'x', bullets: [], items: [] }) };
  const app = await buildAccountApp(t, { models: { insights, requestModel } });
  const A = await app.newPasswordAccount('ana.relatorio', 'senha-da-conta-teste', 'Ana Relatório');
  await app.call('POST', '/api/praxia/ask', { cookie: A.cookie, body: { question_id: 'semana' } });
  await app.call('POST', '/api/praxia/ask', { cookie: app.cookieFor('u-owner'), body: { question_id: 'semana' } });

  const denied = await app.call('GET', '/api/praxia/usage/owners', { cookie: A.cookie });
  assert.deepEqual([denied.status, denied.json.code], [403, 'owner_only']);
  const demo = await app.call('GET', '/api/praxia/usage/owners', { cookie: app.cookieFor('u-demo') });
  assert.equal(demo.status, 403);
  assert.equal((await app.call('GET', '/api/praxia/usage/owners')).status, 401);

  for (const auth of [{ cookie: app.cookieFor('u-owner') }, { key: API_KEY }]) {
    const res = await app.call('GET', '/api/praxia/usage/owners', auth);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
    const rows = res.json.rows;
    const ana = rows.find((r) => r.account_ref === accountRef(A.id));
    assert.ok(ana, 'a conta aparece pelo hash curto da conciliação');
    assert.equal(ana.account_ref.length, 12);
    assert.deepEqual(Object.keys(ana).sort(), ['account_ref', 'calls', 'day', 'est_cost_micros', 'input_tokens', 'model', 'output_tokens']);
    assert.equal(ana.input_tokens, 1000);
    assert.ok(rows.some((r) => r.account_ref === accountRef('legacy')));
    const text = JSON.stringify(res.json);
    for (const leak of [A.id, 'Ana Relatório', 'ana.relatorio', '@', 'u-owner', 'João']) assert.ok(!text.includes(leak), `sem ${leak}`);
  }
  const range = await app.call('GET', '/api/praxia/usage/owners?from=2026-01-01&to=2026-01-31', { key: API_KEY });
  assert.deepEqual(range.json.rows, [], 'fora do período não traz linha');
  assert.equal((await app.call('GET', '/api/praxia/usage/owners?from=lixo', { key: API_KEY })).status, 400);
  assert.equal((await app.call('GET', '/api/praxia/usage/owners?from=2026-02-01&to=2026-01-01', { key: API_KEY })).status, 400);
});

test('exportação: praxis_ai_usage fica fora da exportação genérica e a conta leva só as próprias linhas', async (t) => {
  assert.equal(exportableName('praxis_ai_usage'), false);
  const { usage } = memoryUsage();
  usage.reserve('u-a', { route: 'chat', model: 'm', limit: 9 });
  usage.reserve('legacy', { route: 'ask', model: 'm', limit: 9 });
  const app = express();
  app.use((req, _res, next) => {
    req.praxisAuth = { type: 'session', user: { id: 'u-a' } };
    req.praxisOwner = 'u-a';
    next();
  });
  registerOpsRoutes(app, {
    apiDir: os.tmpdir(),
    storage: { dataExport: { read: async () => ({}) } },
    aiUsage: (req) => usage.exportRows(req.praxisOwner),
  });
  const server = await startTestServer(app);
  t.after(server.close);
  const body = await (await fetch(server.base + '/api/export')).json();
  assert.deepEqual(body.ai_usage.map((r) => [r.owner_ref, r.route]), [['u-a', 'chat']]);
});

test('exclusão de conta apaga as linhas do medidor da conta (e só dela)', () => {
  const db = new Database(':memory:');
  initializeDatabase(db);
  initAuthSchema(db);
  initAiUsageSchema(db);
  db.prepare("INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES ('0123456789abcdef0123456789abcdef', 'bia', 'x', 'Bia', 0, 0)").run();
  const usage = createAiUsage({ db, now: () => NOON, log: { warn() {} } });
  usage.reserve('0123456789abcdef0123456789abcdef', { route: 'chat', model: 'm', limit: 9 });
  usage.reserve('legacy', { route: 'chat', model: 'm', limit: 9 });
  assert.ok(deleteAccountRecords(db, '0123456789abcdef0123456789abcdef', { now: NOON }));
  assert.deepEqual(db.prepare('SELECT owner_ref FROM praxis_ai_usage').pluck().all(), ['legacy']);
  db.close();
});

test('server.js real: tabela criada na subida, /api/praxia/usage lê o banco e o uso do dia continua depois de reiniciar', async (t) => {
  const copy = copyApi('praxis-f5-uso-');
  t.after(copy.remove);
  const password = `s-${Math.random().toString(36).slice(2)}`;
  const apiKey = `k-${Math.random().toString(36).slice(2)}`;
  let server = await bootServer(copy.apiDir, { password, apiKey });
  try {
    const login = await httpCall(server.base, 'POST', '/api/auth/login', { body: { password } });
    assert.equal(login.status, 200, login.text);
    const before = await httpCall(server.base, 'GET', '/api/praxia/usage', { cookie: login.cookie });
    assert.equal(before.status, 200, before.text);
    assert.equal(before.json.used_today, 0);
    // Uso gravado no banco por "outro processo" (como um pedido de antes do reinício).
    const db = new Database(path.join(copy.apiDir, 'praxis.db'));
    db.prepare('INSERT INTO praxis_ai_usage (owner_ref, day, route, model, calls, input_tokens, output_tokens, est_cost_micros) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run('legacy', usageDay(Date.now()), 'chat', 'gemini-3.5-flash-lite', 7, 10, 10, 1);
    db.close();
    await server.stop();
    server = await bootServer(copy.apiDir, { password, apiKey });
    const after = await httpCall(server.base, 'GET', '/api/praxia/usage', { key: apiKey });
    assert.equal(after.status, 200, after.text);
    assert.equal(after.json.used_today, 7);
    const owners = await httpCall(server.base, 'GET', '/api/praxia/usage/owners', { key: apiKey });
    assert.equal(owners.status, 200);
    assert.equal(owners.json.rows[0].account_ref, accountRef('legacy'));
  } finally {
    await server.stop();
  }
});
