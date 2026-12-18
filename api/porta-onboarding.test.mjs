import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import express from 'express';
import {
  createSession,
  initAuthSchema,
  registerAuthRoutes,
} from './praxisAuth.js';
import { startTestServer } from './test-support/helpers.mjs';
import { TERMS_VERSION } from './lib/legal.js';

// FROZEN LF2/3 6.8: o /api/auth/me ganhou user.access (resumo do plano) e user.onboarding.preferences.
const TODOS_OS_DIREITOS = ['core', 'praxia_basic', 'praxia_plus', 'voice', 'mcp', 'finance_full', 'reviews_smart', 'crm', 'content', 'business', 'governance'];
const SEM_PREFERENCIAS = { modules: null, ai_mode: null, goals: [] };
const acessoDe = (plan) => ({ plan, effective_plan: plan, status: 'active', enforced: false, entitlements: TODOS_OS_DIREITOS, read_only: [] });
const comCamposDoMe = (json, plan) => ({
  ...json,
  user: { ...json.user, access: acessoDe(plan), onboarding: { ...json.user.onboarding, preferences: SEM_PREFERENCIAS } },
});
const onboardingDoMe = (onboarding) => ({ ...onboarding, preferences: SEM_PREFERENCIAS });

function makeCookie(db, userId) {
  let raw = '';
  createSession(db, userId, { setHeader: (_k, v) => { raw = v.split(';')[0]; } }, { secureCookie: false });
  return raw;
}

async function setupServer(t, db) {
  const app = express();
  app.use(express.json());
  registerAuthRoutes(app, db, { secureCookie: false });
  const server = await startTestServer(app);
  t.after(server.close);
  const call = async (method, url, { cookie, body } = {}) => {
    const res = await fetch(server.base + url, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return {
      status: res.status,
      headers: res.headers,
      json: await res.json().catch(() => null),
    };
  };
  return { call };
}

test('A1: migração de banco no esquema antigo preserva linhas com onboarding_status legacy', (t) => {
  const db = new Database(':memory:');
  t.after(() => db.close());

  // Esquema antigo antes da obra Porta de Entrada
  db.exec(`
    CREATE TABLE praxis_users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      display_name TEXT DEFAULT '',
      created_date TEXT DEFAULT (datetime('now')),
      legacy_owner INTEGER NOT NULL DEFAULT 0,
      is_demo INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE praxis_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      created_date TEXT DEFAULT (datetime('now'))
    );
  `);

  const hash = bcrypt.hashSync('senha-antiga-segura', 4);
  const ins = db.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, ?, ?)',
  );
  ins.run('u-owner', 'jota', hash, 'João Victor', 1, 0);
  ins.run('u-demo', 'demo', hash, 'Alex Mendes (Demo)', 0, 1);
  ins.run('u-beta', 'bia', hash, 'Bia Beta', 0, 0);

  // Roda duas vezes para garantir idempotência
  initAuthSchema(db);
  initAuthSchema(db);

  const cols = new Map(db.prepare('PRAGMA table_info(praxis_users)').all().map((c) => [c.name, c]));
  assert.equal(cols.get('onboarding_status')?.type, 'TEXT');
  assert.equal(cols.get('onboarding_status')?.notnull, 1);
  assert.equal(cols.get('onboarding_status')?.dflt_value, "'legacy'");
  assert.equal(cols.get('onboarding_completed_at')?.type, 'TEXT');
  assert.equal(cols.get('first_steps_dismissed_at')?.type, 'TEXT');
  assert.equal(cols.get('demo_expires_at')?.type, 'TEXT');

  const rows = db.prepare(
    'SELECT id, onboarding_status, onboarding_completed_at, first_steps_dismissed_at, demo_expires_at FROM praxis_users ORDER BY id',
  ).all();
  assert.deepEqual(rows, [
    { id: 'u-beta', onboarding_status: 'legacy', onboarding_completed_at: null, first_steps_dismissed_at: null, demo_expires_at: null },
    { id: 'u-demo', onboarding_status: 'legacy', onboarding_completed_at: null, first_steps_dismissed_at: null, demo_expires_at: null },
    { id: 'u-owner', onboarding_status: 'legacy', onboarding_completed_at: null, first_steps_dismissed_at: null, demo_expires_at: null },
  ]);
});

test('A1: /api/auth/me e login retornam onboarding e demo_expires_at conforme FROZEN 3.2', async (t) => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  initAuthSchema(db);
  const hash = bcrypt.hashSync('senha-de-teste-123', 4);

  db.prepare(`
    INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo, onboarding_status, demo_expires_at)
    VALUES
      ('u-owner', 'jota', ?, 'João Victor', 1, 0, 'legacy', NULL),
      ('u-demo-fixa', 'demo', ?, 'Alex Mendes (Demo)', 0, 1, 'legacy', NULL),
      ('u-visita', 'visita-1a2b3c4d', ?, 'Alex Mendes', 0, 1, 'demo', '2099-12-31T18:00:00.000Z')
  `).run(hash, hash, hash);

  const { call } = await setupServer(t, db);

  // Login e /me do titular
  const ownerLogin = await call('POST', '/api/auth/login', { body: { password: 'senha-de-teste-123' } });
  assert.equal(ownerLogin.status, 200);
  assert.deepEqual(ownerLogin.json, {
    user: {
      id: 'u-owner',
      username: 'jota',
      display_name: 'João Victor',
      legacy_owner: true,
      is_demo: false,
      is_founder: false,
      mcp_enabled: false,
      onboarding: { status: 'legacy', first_steps: 'hidden' },
    },
    auth: 'session',
    // terms no topo (FROZEN 5.6); o titular nunca precisa aceitar.
    terms: { required_version: TERMS_VERSION, accepted_version: null, accepted_at: null, needs_acceptance: false },
  });

  const ownerMe = await call('GET', '/api/auth/me', { cookie: makeCookie(db, 'u-owner') });
  assert.equal(ownerMe.status, 200);
  assert.deepEqual(ownerMe.json, comCamposDoMe(ownerLogin.json, 'interno'));

  // Login e /me da conta demo fixa: demo_expires_at é null e status legacy
  const fixedDemoLogin = await call('POST', '/api/auth/login', {
    body: { username: 'demo', password: 'senha-de-teste-123' },
  });
  assert.equal(fixedDemoLogin.status, 200);
  assert.deepEqual(fixedDemoLogin.json, {
    user: {
      id: 'u-demo-fixa',
      username: 'demo',
      display_name: 'Alex Mendes (Demo)',
      legacy_owner: false,
      is_demo: true,
      is_founder: false,
      mcp_enabled: false,
      demo_expires_at: null,
      onboarding: { status: 'legacy', first_steps: 'hidden' },
    },
    auth: 'session',
    terms: { required_version: TERMS_VERSION, accepted_version: null, accepted_at: null, needs_acceptance: false },
  });

  const fixedDemoMe = await call('GET', '/api/auth/me', { cookie: makeCookie(db, 'u-demo-fixa') });
  assert.equal(fixedDemoMe.status, 200);
  assert.deepEqual(fixedDemoMe.json, comCamposDoMe(fixedDemoLogin.json, 'demo'));

  // /me da demonstração por visitante traz demo_expires_at ISO e status demo
  const visitorMe = await call('GET', '/api/auth/me', { cookie: makeCookie(db, 'u-visita') });
  assert.equal(visitorMe.status, 200);
  assert.deepEqual(visitorMe.json, {
    user: {
      id: 'u-visita',
      username: 'visita-1a2b3c4d',
      display_name: 'Alex Mendes',
      legacy_owner: false,
      is_demo: true,
      is_founder: false,
      mcp_enabled: false,
      demo_expires_at: '2099-12-31T18:00:00.000Z',
      onboarding: { status: 'demo', first_steps: 'hidden', preferences: SEM_PREFERENCIAS },
      access: acessoDe('demo'),
    },
    auth: 'session',
    terms: { required_version: TERMS_VERSION, accepted_version: null, accepted_at: null, needs_acceptance: false },
  });
});

test('A1: first_steps fica show apenas com done, sem dismiss e completado há menos de 14 dias', async (t) => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  initAuthSchema(db);
  const hash = bcrypt.hashSync('senha-de-teste-123', 4);
  const now = Date.now();
  const recentIso = new Date(now - (13 * 86400_000 + 23 * 3600_000)).toISOString();
  const expiredIso = new Date(now - (14 * 86400_000 + 60_000)).toISOString();

  const ins = db.prepare(`
    INSERT INTO praxis_users (
      id, username, password_hash, display_name, legacy_owner, is_demo,
      onboarding_status, onboarding_completed_at, first_steps_dismissed_at
    ) VALUES (?, ?, ?, ?, 0, 0, ?, ?, ?)
  `);
  ins.run('u-pending', 'maria1', hash, 'Maria 1', 'pending', null, null);
  ins.run('u-done-recent', 'maria2', hash, 'Maria 2', 'done', recentIso, null);
  ins.run('u-done-old', 'maria3', hash, 'Maria 3', 'done', expiredIso, null);
  ins.run('u-done-dismissed', 'maria4', hash, 'Maria 4', 'done', recentIso, recentIso);
  ins.run('u-done-no-date', 'maria5', hash, 'Maria 5', 'done', null, null);

  const { call } = await setupServer(t, db);

  const readOnboarding = async (userId) => {
    const res = await call('GET', '/api/auth/me', { cookie: makeCookie(db, userId) });
    assert.equal(res.status, 200);
    return res.json.user.onboarding;
  };

  assert.deepEqual(await readOnboarding('u-pending'), onboardingDoMe({ status: 'pending', first_steps: 'hidden' }));
  assert.deepEqual(await readOnboarding('u-done-recent'), onboardingDoMe({ status: 'done', first_steps: 'show' }));
  assert.deepEqual(await readOnboarding('u-done-old'), onboardingDoMe({ status: 'done', first_steps: 'hidden' }));
  assert.deepEqual(await readOnboarding('u-done-dismissed'), onboardingDoMe({ status: 'done', first_steps: 'hidden' }));
  assert.deepEqual(await readOnboarding('u-done-no-date'), onboardingDoMe({ status: 'done', first_steps: 'hidden' }));
});

test('A1: POST /api/auth/onboarding valida sessão, ações, estados legacy/demo e transições', async (t) => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  initAuthSchema(db);
  const hash = bcrypt.hashSync('senha-de-teste-123', 4);

  const ins = db.prepare(`
    INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo, onboarding_status)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  ins.run('u-owner', 'jota', hash, 'João Victor', 1, 0, 'legacy');
  ins.run('u-demo', 'visita-abcd1234', hash, 'Alex Mendes', 0, 1, 'demo');
  ins.run('u-maria', 'maria', hash, 'Maria', 0, 0, 'pending');
  ins.run('u-pedro', 'pedro', hash, 'Pedro', 0, 0, 'pending');

  const { call } = await setupServer(t, db);

  // Sem sessão -> 401
  const noSession = await call('POST', '/api/auth/onboarding', { body: { action: 'complete' } });
  assert.equal(noSession.status, 401);
  assert.equal(noSession.json.code, 'auth_required');
  assert.equal(noSession.headers.get('cache-control'), 'no-store');

  // Ação desconhecida -> 400 invalid_action
  const mariaCookie = makeCookie(db, 'u-maria');
  const invalid = await call('POST', '/api/auth/onboarding', {
    cookie: mariaCookie,
    body: { action: 'reopen' },
  });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.json.code, 'invalid_action');
  assert.equal(typeof invalid.json.error, 'string');
  assert.equal(invalid.headers.get('cache-control'), 'no-store');

  const missing = await call('POST', '/api/auth/onboarding', {
    cookie: mariaCookie,
    body: {},
  });
  assert.equal(missing.status, 400);
  assert.equal(missing.json.code, 'invalid_action');

  // Legacy e demo -> 409 not_applicable
  for (const userId of ['u-owner', 'u-demo']) {
    const cookie = makeCookie(db, userId);
    for (const action of ['complete', 'skip', 'dismiss_first_steps']) {
      const res = await call('POST', '/api/auth/onboarding', { cookie, body: { action } });
      assert.equal(res.status, 409, `${userId} ${action}`);
      assert.equal(res.json.code, 'not_applicable');
      assert.equal(typeof res.json.error, 'string');
      assert.equal(res.headers.get('cache-control'), 'no-store');
    }
  }

  // complete: pending -> done (grava onboarding_completed_at e first_steps vira show)
  const completed = await call('POST', '/api/auth/onboarding', {
    cookie: mariaCookie,
    body: { action: 'complete' },
  });
  assert.equal(completed.status, 200);
  assert.equal(completed.headers.get('cache-control'), 'no-store');
  assert.deepEqual(completed.json, { onboarding: { status: 'done', first_steps: 'show' } });

  const mariaAfterComplete = db.prepare(
    'SELECT onboarding_status, onboarding_completed_at, first_steps_dismissed_at FROM praxis_users WHERE id = ?',
  ).get('u-maria');
  assert.equal(mariaAfterComplete.onboarding_status, 'done');
  assert.ok(mariaAfterComplete.onboarding_completed_at);
  assert.equal(mariaAfterComplete.first_steps_dismissed_at, null);

  // Chamar complete de novo é idempotente e não sobrescreve onboarding_completed_at
  const completedAgain = await call('POST', '/api/auth/onboarding', {
    cookie: mariaCookie,
    body: { action: 'complete' },
  });
  assert.equal(completedAgain.status, 200);
  assert.deepEqual(completedAgain.json, { onboarding: { status: 'done', first_steps: 'show' } });
  const mariaAfterSecond = db.prepare('SELECT onboarding_completed_at FROM praxis_users WHERE id = ?').get('u-maria');
  assert.equal(mariaAfterSecond.onboarding_completed_at, mariaAfterComplete.onboarding_completed_at);

  // dismiss_first_steps: grava first_steps_dismissed_at e vira hidden
  const dismissed = await call('POST', '/api/auth/onboarding', {
    cookie: mariaCookie,
    body: { action: 'dismiss_first_steps' },
  });
  assert.equal(dismissed.status, 200);
  assert.deepEqual(dismissed.json, { onboarding: { status: 'done', first_steps: 'hidden' } });

  const mariaAfterDismiss = db.prepare('SELECT first_steps_dismissed_at FROM praxis_users WHERE id = ?').get('u-maria');
  assert.ok(mariaAfterDismiss.first_steps_dismissed_at);

  const mariaMe = await call('GET', '/api/auth/me', { cookie: mariaCookie });
  assert.equal(mariaMe.status, 200);
  assert.deepEqual(mariaMe.json.user.onboarding, onboardingDoMe({ status: 'done', first_steps: 'hidden' }));

  // skip: pending -> done (grava onboarding_completed_at e first_steps vira show)
  const pedroCookie = makeCookie(db, 'u-pedro');
  const skipped = await call('POST', '/api/auth/onboarding', {
    cookie: pedroCookie,
    body: { action: 'skip' },
  });
  assert.equal(skipped.status, 200);
  assert.deepEqual(skipped.json, { onboarding: { status: 'done', first_steps: 'show' } });
  const pedroRow = db.prepare('SELECT onboarding_status, onboarding_completed_at FROM praxis_users WHERE id = ?').get('u-pedro');
  assert.equal(pedroRow.onboarding_status, 'done');
  assert.ok(pedroRow.onboarding_completed_at);
});
