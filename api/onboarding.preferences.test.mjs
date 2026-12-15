/**
 * FROZEN LF2/3 7.1 e 6.8, com a revisão do Argos (12.16): preferências do onboarding (save_preferences) e os campos
 * novos do GET /api/auth/me (user.access e user.onboarding.preferences).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import Database from 'better-sqlite3';
import express from 'express';
import { createSession, initAuthSchema, registerAuthRoutes } from './praxisAuth.js';
import { TERMS_VERSION } from './lib/legal.js';
import { GOAL_IDS, ONBOARDING_MODULES, buildPreferences } from './lib/onboardingPreferences.js';
import { startTestServer } from './test-support/helpers.mjs';

// Lista fixa (seção 7.2), escrita à mão.
const OBJETIVOS = ['rotina', 'tarefas', 'estudos', 'metas', 'dinheiro', 'ideias', 'trabalho', 'conteudo'];

async function montar(t, env = {}) {
  const anteriores = {};
  for (const [k, v] of Object.entries(env)) { anteriores[k] = process.env[k]; process.env[k] = v; }
  t.after(() => { for (const [k, v] of Object.entries(anteriores)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  const db = new Database(':memory:');
  initAuthSchema(db);
  const insert = db.prepare(`INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo,
    onboarding_status, demo_expires_at, terms_version, terms_accepted_at) VALUES (?, ?, 'x', ?, ?, ?, ?, ?, ?, ?)`);
  const aceite = [TERMS_VERSION, new Date().toISOString()];
  insert.run('u-owner', 'jota', 'Jota', 1, 0, 'legacy', null, null, null);
  insert.run('u-nova', 'nova', 'Nova', 0, 0, 'pending', null, ...aceite);
  insert.run('u-feita', 'feita', 'Feita', 0, 0, 'done', null, ...aceite);
  insert.run('u-demo', 'visita-1', 'Visita', 0, 1, 'demo', '2099-01-01T00:00:00.000Z', null, null);
  const app = express();
  app.use(express.json());
  registerAuthRoutes(app, db, { secureCookie: false });
  const server = await startTestServer(app);
  t.after(async () => { await server.close(); db.close(); });
  const cookies = {};
  const cookie = (id) => {
    if (!cookies[id]) createSession(db, id, { setHeader: (_k, v) => { cookies[id] = v.split(';')[0]; } }, { secureCookie: false });
    return cookies[id];
  };
  async function call(who, method, url, body) {
    const res = await fetch(server.base + url, {
      method,
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), cookie: cookie(who) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  }
  const salvar = (who, prefs) => call(who, 'POST', '/api/auth/onboarding', { action: 'save_preferences', ...prefs });
  return { db, call, salvar };
}

const valido = { modules: { foco: true, financas: false, crm: true }, ai_mode: 'praxia', goals: ['rotina', 'dinheiro'] };

test('catálogo de módulos da API é o mesmo do front (src/lib/modules.js) e os objetivos são os da 7.2', () => {
  const fonte = fs.readFileSync(new URL('../src/lib/modules.js', import.meta.url), 'utf8');
  const doFront = [...fonte.matchAll(/\{ id: '([a-z-]+)'[^}]*core: (true|false)/g)].map(([, id, core]) => [id, core === 'true']);
  assert.ok(doFront.length >= 10);
  assert.deepEqual(ONBOARDING_MODULES.map((m) => [m.id, m.core]), doFront);
  assert.deepEqual([...GOAL_IDS], OBJETIVOS);
});

test('I4 (7.2) Frentes e Jota Fit nunca entram pelo onboarding: ignorados na gravação e na leitura', async (t) => {
  const { db, salvar, call } = await montar(t);
  const res = await salvar('u-nova', { modules: { 'jota-fit': true, frentes: true, foco: true }, ai_mode: 'own', goals: [] });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.deepEqual(res.json.onboarding.preferences.modules, { hoje: true, 'habitos-tarefas': true, foco: true, configuracoes: true });
  // Valor que não é booleano nesses dois também é só ignorado.
  assert.equal((await salvar('u-nova', { modules: { 'jota-fit': 'sim', frentes: 1 }, ai_mode: 'own', goals: [] })).status, 200);
  const gravado = JSON.parse(db.prepare('SELECT onboarding_modules_json FROM praxis_users WHERE id = ?').pluck().get('u-nova'));
  assert.equal(Object.hasOwn(gravado, 'jota-fit'), false);
  assert.equal(Object.hasOwn(gravado, 'frentes'), false);
  // Coluna antiga com os dois: o /me não devolve.
  db.prepare(`UPDATE praxis_users SET onboarding_modules_json = '{"hoje":true,"jota-fit":true,"frentes":true,"foco":true}' WHERE id = 'u-nova'`).run();
  const me = await call('u-nova', 'GET', '/api/auth/me');
  assert.deepEqual(me.json.user.onboarding.preferences.modules, { hoje: true, foco: true });
});

test('save_preferences grava as 3 colunas, core sempre ligado, desconhecido ignorado, objetivo sem repetição', async (t) => {
  const { db, salvar, call } = await montar(t);
  const res = await salvar('u-nova', {
    modules: { foco: true, financas: false, crm: true, hoje: false, configuracoes: false, inventado: true },
    ai_mode: 'own',
    goals: ['rotina', 'dinheiro', 'rotina'],
  });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.deepEqual(res.json.onboarding.preferences, {
    modules: { hoje: true, 'habitos-tarefas': true, foco: true, financas: false, crm: true, configuracoes: true },
    ai_mode: 'own',
    goals: ['rotina', 'dinheiro'],
  });
  const row = db.prepare('SELECT * FROM praxis_users WHERE id = ?').get('u-nova');
  assert.equal(row.onboarding_status, 'pending', 'salvar preferências não conclui o onboarding');
  assert.equal(row.onboarding_ai_mode, 'own');
  assert.deepEqual(JSON.parse(row.onboarding_goals_json), ['rotina', 'dinheiro']);
  assert.equal(JSON.parse(row.onboarding_modules_json).inventado, undefined);
  // Conta done refaz em Configurações.
  assert.equal((await salvar('u-feita', valido)).status, 200);
  const me = await call('u-feita', 'GET', '/api/auth/me');
  assert.deepEqual(me.json.user.onboarding.preferences, {
    modules: { hoje: true, 'habitos-tarefas': true, foco: true, financas: false, crm: true, configuracoes: true },
    ai_mode: 'praxia',
    goals: ['rotina', 'dinheiro'],
  });
});

test('inválido dá 400 invalid_preferences e não grava nada', async (t) => {
  const { db, salvar } = await montar(t);
  const ruins = [
    { ...valido, ai_mode: 'chatgpt' },
    { ...valido, ai_mode: undefined },
    { ...valido, modules: ['foco'] },
    { ...valido, modules: null },
    { ...valido, modules: { foco: 'sim' } },
    { ...valido, goals: ['rotina', 'viajar'] },
    { ...valido, goals: 'rotina' },
    { ...valido, goals: [...OBJETIVOS, 'rotina'] },
    { ...valido, modules: Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`m${i}`, true])) },
  ];
  for (const prefs of ruins) {
    const res = await salvar('u-nova', prefs);
    assert.equal(res.status, 400, JSON.stringify(prefs).slice(0, 80));
    assert.equal(res.json.code, 'invalid_preferences');
  }
  const row = db.prepare('SELECT onboarding_modules_json, onboarding_ai_mode, onboarding_goals_json FROM praxis_users WHERE id = ?').get('u-nova');
  assert.deepEqual(row, { onboarding_modules_json: null, onboarding_ai_mode: null, onboarding_goals_json: null });
});

test('12.16 (F23-16) corpo com plan, legacy_owner e colunas de cobrança não muda nada além das preferências', async (t) => {
  const { db, salvar, call } = await montar(t, { PRAXIS_PLAN_ENFORCEMENT: '1' });
  const antes = db.prepare('SELECT * FROM praxis_users WHERE id = ?').get('u-nova');
  const res = await salvar('u-nova', {
    ...valido,
    plan: 'business', legacy_owner: 1, is_demo: 1, plan_status: 'active', paid_until: '2099-01-01T00:00:00.000Z',
    had_paid_plan: 1, onboarding_status: 'done', username: 'outra', id: 'u-owner',
    onboarding_modules_json: '{"x":1}', onboarding_ai_mode: 'manual',
  });
  assert.equal(res.status, 200);
  const depois = db.prepare('SELECT * FROM praxis_users WHERE id = ?').get('u-nova');
  const mudou = Object.keys(depois).filter((k) => depois[k] !== antes[k]).sort();
  assert.deepEqual(mudou, ['onboarding_ai_mode', 'onboarding_goals_json', 'onboarding_modules_json']);
  assert.equal(depois.onboarding_ai_mode, 'praxia');
  const titular = db.prepare('SELECT * FROM praxis_users WHERE id = ?').get('u-owner');
  assert.equal(titular.onboarding_modules_json, null);
  // Preferência nunca altera direitos: ligar CRM no menu não dá o direito crm.
  const me = await call('u-nova', 'GET', '/api/auth/me');
  assert.equal(me.json.user.access.effective_plan, 'free');
  assert.equal(me.json.user.access.entitlements.includes('crm'), false);
  assert.equal(me.json.user.legacy_owner, false);
});

test('preferências: titular e demo dão 409 not_applicable', async (t) => {
  const { salvar } = await montar(t);
  for (const who of ['u-owner', 'u-demo']) {
    const res = await salvar(who, valido);
    assert.equal(res.status, 409, who);
    assert.equal(res.json.code, 'not_applicable');
  }
});

test('/api/auth/me: user.access resumido e preferences nulo antes de salvar; titular interno', async (t) => {
  const { call } = await montar(t);
  const nova = await call('u-nova', 'GET', '/api/auth/me');
  assert.equal(nova.status, 200);
  assert.deepEqual(Object.keys(nova.json.user.access).sort(), ['effective_plan', 'enforced', 'entitlements', 'plan', 'read_only', 'status']);
  assert.equal(nova.json.user.access.enforced, false);
  assert.equal(nova.json.user.access.plan, 'free');
  assert.equal(nova.json.user.access.entitlements.length, 11, 'sem enforcement, o acesso de hoje (tudo)');
  assert.deepEqual(nova.json.user.onboarding.preferences, { modules: null, ai_mode: null, goals: [] });
  const titular = await call('u-owner', 'GET', '/api/auth/me');
  assert.equal(titular.json.user.access.plan, 'interno');
  assert.equal(titular.json.user.access.effective_plan, 'interno');
});

test('buildPreferences é pura e monta o objeto do zero (nunca espalha o corpo)', () => {
  const corpo = { modules: { foco: true, __proto__: { crm: true } }, ai_mode: 'manual', goals: ['metas'], plan: 'business' };
  const result = buildPreferences(corpo);
  assert.equal(result.ok, true);
  assert.deepEqual(Object.keys(result.preferences).sort(), ['ai_mode', 'goals', 'modules']);
  assert.equal(result.preferences.modules.crm, undefined, 'só chaves próprias do objeto');
  assert.equal(buildPreferences({ ...corpo, goals: ['metas', 'metas'] }).preferences.goals.length, 1);
});
