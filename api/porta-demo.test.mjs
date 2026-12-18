import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import express from 'express';
import {
  createSession,
  initAuthSchema,
  LEGACY_OWNER,
  registerAuthRoutes,
} from './praxisAuth.js';
import { createUserDbs } from './lib/userDbs.js';
import { createTenantDb } from './lib/tenantDb.js';
import { createStorageRuntime } from './storage/runtime.js';
import {
  cleanupExpiredDemos,
  deleteVisitorDemoAccount,
} from './lib/demoAccounts.js';
import { registerPortaPublicRoutes } from './routes/portaPublic.js';
import { startTestServer } from './test-support/helpers.mjs';
import { startSandboxApi } from './test-support/sandboxApi.mjs';
import { TERMS_VERSION } from './lib/legal.js';

function configureEnv(t, entries) {
  const prev = {};
  for (const [k, v] of Object.entries(entries)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = String(v);
  }
  t.after(() => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
}

async function httpJson(base, method, url, { cookie, body, headers = {} } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  return {
    status: res.status,
    json,
    headers: res.headers,
    cookie: (res.headers.get('set-cookie') || '').split(';')[0],
  };
}

async function buildDemoApp(t, { seedDemo, now, closeConnections } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-porta-demo-'));
  const dataDir = path.join(dir, 'data');
  const controlDb = new Database(path.join(dir, 'praxis.db'));
  initAuthSchema(controlDb);
  const hash = bcrypt.hashSync('senha-do-titular-123', 4);
  controlDb.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, 1, 0)',
  ).run('owner-1', 'jota', hash, 'João Victor');

  const app = express();
  app.use(express.json());
  registerAuthRoutes(app, controlDb, {
    secureCookie: false,
    onVisitorDemoLogout: (userId) => deleteVisitorDemoAccount(controlDb, userId, { dataDir, closeConnections }),
  });
  registerPortaPublicRoutes(app, {
    controlDb,
    dataDir,
    secureCookie: false,
    closeConnections,
    seedDemo,
    now,
  });
  const server = await startTestServer(app);
  t.after(async () => {
    await server.close();
    if (controlDb.open) controlDb.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { base: server.base, controlDb, dataDir };
}

test('A2: GET /api/auth/config retorna publicDemo e accessRequests conforme variáveis', async (t) => {
  configureEnv(t, { PRAXIS_WEB_AUTH: '1', PRAXIS_PUBLIC_DEMO: undefined, PRAXIS_ACCESS_REQUESTS: undefined });
  const { base } = await buildDemoApp(t);

  const def = await httpJson(base, 'GET', '/api/auth/config');
  assert.equal(def.status, 200);
  assert.deepEqual(def.json, {
    webAuthEnabled: true,
    loginAvailable: true,
    publicDemo: true,
    accessRequests: true,
    // Campos da Fase 1 (FROZEN 5.1): sem Firebase configurado, firebase é null.
    signupMode: 'invite',
    termsVersion: TERMS_VERSION,
    firebase: null,
  });

  process.env.PRAXIS_PUBLIC_DEMO = '0';
  process.env.PRAXIS_ACCESS_REQUESTS = '0';
  const off = await httpJson(base, 'GET', '/api/auth/config');
  assert.deepEqual(off.json, {
    webAuthEnabled: true,
    loginAvailable: true,
    publicDemo: false,
    accessRequests: false,
    // Campos da Fase 1 (FROZEN 5.1): sem Firebase configurado, firebase é null.
    signupMode: 'invite',
    termsVersion: TERMS_VERSION,
    firebase: null,
  });

  process.env.PRAXIS_PUBLIC_DEMO = '1';
  process.env.PRAXIS_WEB_AUTH = '0';
  const noWebAuth = await httpJson(base, 'GET', '/api/auth/config');
  assert.equal(noWebAuth.json.publicDemo, false);
});

test('A2: POST /api/auth/demo cria conta descartável, devolve 200 na mesma sessão, 409 em outra conta, recusa senha e 403 quando desligada', async (t) => {
  configureEnv(t, { PRAXIS_WEB_AUTH: '1', PRAXIS_PUBLIC_DEMO: '1', PRAXIS_DEMO_TTL_MINUTES: '90' });
  let clock = Date.parse('2099-12-11T15:00:00.000Z');
  const { base, controlDb, dataDir } = await buildDemoApp(t, { now: () => clock });

  // 1. Criação nova -> 201 + cookie + formato FROZEN 3.1
  const created = await httpJson(base, 'POST', '/api/auth/demo', { body: {} });
  assert.equal(created.status, 201);
  assert.equal(created.headers.get('cache-control'), 'no-store');
  assert.match(created.cookie, /^praxis_sid=/);
  assert.equal(created.json.auth, 'session');
  assert.match(created.json.user.username, /^visita-[0-9a-f]{8}$/);
  assert.deepEqual(created.json.user, {
    id: created.json.user.id,
    username: created.json.user.username,
    display_name: 'Alex Mendes',
    legacy_owner: false,
    is_demo: true,
    is_founder: false,
    mcp_enabled: false,
    demo_expires_at: '2099-12-11T16:30:00.000Z',
    onboarding: { status: 'demo', first_steps: 'hidden' },
  });

  // Sessão vence junto com a conta
  const sessRow = controlDb.prepare('SELECT expires_at FROM praxis_sessions WHERE user_id = ?').get(created.json.user.id);
  assert.equal(sessRow.expires_at, '2099-12-11T16:30:00.000Z');
  assert.equal(fs.existsSync(path.join(dataDir, 'users', `${created.json.user.id}.db`)), true);

  // Login por senha é recusado para conta de demonstração por visitante (401 igual a senha errada).
  // A senha real é aleatória, então uma senha qualquer falharia mesmo sem a trava: grava uma senha
  // conhecida e exige que até a senha CERTA seja recusada (sabotagem S4 da QA da A.N.A.).
  const knownPassword = 'senha-conhecida-do-teste';
  controlDb.prepare('UPDATE praxis_users SET password_hash = ? WHERE id = ?')
    .run(bcrypt.hashSync(knownPassword, 4), created.json.user.id);
  const pwdAttempt = await httpJson(base, 'POST', '/api/auth/login', {
    body: { username: created.json.user.username, password: knownPassword },
  });
  assert.equal(pwdAttempt.status, 401);
  assert.equal(pwdAttempt.json.error, 'Invalid password');

  // 2. Mesma sessão de visitante -> 200 com a mesma conta (sem criar outra)
  const countBefore = controlDb.prepare('SELECT COUNT(*) FROM praxis_users').pluck().get();
  const reuse = await httpJson(base, 'POST', '/api/auth/demo', { cookie: created.cookie, body: {} });
  assert.equal(reuse.status, 200);
  assert.deepEqual(reuse.json, created.json);
  assert.equal(controlDb.prepare('SELECT COUNT(*) FROM praxis_users').pluck().get(), countBefore);

  // 3. Sessão de outra conta -> 409 already_signed_in
  let ownerCookie = '';
  createSession(controlDb, 'owner-1', { setHeader: (_k, v) => { ownerCookie = v.split(';')[0]; } }, { secureCookie: false });
  const conflict = await httpJson(base, 'POST', '/api/auth/demo', { cookie: ownerCookie, body: {} });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.json.code, 'already_signed_in');

  // 4. Desligada -> 403 demo_disabled
  process.env.PRAXIS_PUBLIC_DEMO = '0';
  const disabled = await httpJson(base, 'POST', '/api/auth/demo', { body: {} });
  assert.equal(disabled.status, 403);
  assert.equal(disabled.json.code, 'demo_disabled');
});

test('A2: falha na semente responde 503 demo_unavailable sem deixar conta, sessão nem arquivo pela metade', async (t) => {
  configureEnv(t, { PRAXIS_WEB_AUTH: '1', PRAXIS_PUBLIC_DEMO: '1' });
  const { base, controlDb, dataDir } = await buildDemoApp(t, {
    seedDemo: ({ dataDir: dir, userId }) => {
      const usersDir = path.join(dir, 'users');
      fs.mkdirSync(usersDir, { recursive: true });
      fs.writeFileSync(path.join(usersDir, `${userId}.db`), 'parcial');
      throw new Error('disco cheio simulado');
    },
  });

  t.mock.method(console, 'error', () => {});
  const res = await httpJson(base, 'POST', '/api/auth/demo', { body: {} });
  assert.equal(res.status, 503);
  assert.equal(res.json.code, 'demo_unavailable');
  assert.equal(res.headers.get('set-cookie'), null);

  assert.equal(controlDb.prepare("SELECT COUNT(*) FROM praxis_users WHERE username LIKE 'visita-%'").pluck().get(), 0);
  assert.equal(controlDb.prepare('SELECT COUNT(*) FROM praxis_sessions').pluck().get(), 0);
  const usersDir = path.join(dataDir, 'users');
  const leftovers = fs.existsSync(usersDir) ? fs.readdirSync(usersDir) : [];
  assert.deepEqual(leftovers, []);
});

test('A2: limites por cliente (5/10min), global (30/10min) e máximo de ativas respondem 429 demo_busy com Retry-After', async (t) => {
  configureEnv(t, { PRAXIS_WEB_AUTH: '1', PRAXIS_PUBLIC_DEMO: '1', PRAXIS_DEMO_MAX_ACTIVE: '40' });
  let clock = Date.parse('2099-12-11T15:00:00.000Z');
  const noopSeed = ({ dataDir, userId }) => {
    fs.mkdirSync(path.join(dataDir, 'users'), { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'users', `${userId}.db`), '');
  };
  const { base } = await buildDemoApp(t, { seedDemo: noopSeed, now: () => clock });

  // 5 criações do mesmo cliente passam; 6ª -> 429 demo_busy
  for (let i = 0; i < 5; i += 1) {
    const res = await httpJson(base, 'POST', '/api/auth/demo', {
      headers: { 'x-forwarded-for': '203.0.113.10, 10.0.0.1' },
      body: {},
    });
    assert.equal(res.status, 201, `cliente A tentativa ${i + 1}`);
  }
  const clientBlocked = await httpJson(base, 'POST', '/api/auth/demo', {
    headers: { 'x-forwarded-for': '203.0.113.10' },
    body: {},
  });
  assert.equal(clientBlocked.status, 429);
  assert.equal(clientBlocked.json.code, 'demo_busy');
  assert.ok(Number.isInteger(clientBlocked.json.retry_after_seconds) && clientBlocked.json.retry_after_seconds > 0);
  assert.equal(Number(clientBlocked.headers.get('retry-after')), clientBlocked.json.retry_after_seconds);

  // Outros clientes completam 30 no total; 31ª global -> 429 demo_busy
  for (let c = 1; c <= 5; c += 1) {
    for (let i = 0; i < 5; i += 1) {
      const res = await httpJson(base, 'POST', '/api/auth/demo', {
        headers: { 'x-forwarded-for': `203.0.113.${10 + c}` },
        body: {},
      });
      assert.equal(res.status, 201, `global client ${c} #${i + 1}`);
    }
  }
  const globalBlocked = await httpJson(base, 'POST', '/api/auth/demo', {
    headers: { 'x-forwarded-for': '203.0.113.99' },
    body: {},
  });
  assert.equal(globalBlocked.status, 429);
  assert.equal(globalBlocked.json.code, 'demo_busy');
  assert.ok(Number(globalBlocked.headers.get('retry-after')) > 0);

  // Limite de ativas simultâneas (PRAXIS_DEMO_MAX_ACTIVE = 2)
  process.env.PRAXIS_DEMO_MAX_ACTIVE = '2';
  process.env.PRAXIS_DEMO_TTL_MINUTES = '30';
  const app2 = await buildDemoApp(t, { seedDemo: noopSeed, now: () => clock });
  assert.equal((await httpJson(app2.base, 'POST', '/api/auth/demo', { headers: { 'x-forwarded-for': '198.51.100.1' }, body: {} })).status, 201);
  assert.equal((await httpJson(app2.base, 'POST', '/api/auth/demo', { headers: { 'x-forwarded-for': '198.51.100.2' }, body: {} })).status, 201);
  const capBlocked = await httpJson(app2.base, 'POST', '/api/auth/demo', { headers: { 'x-forwarded-for': '198.51.100.3' }, body: {} });
  assert.equal(capBlocked.status, 429);
  assert.equal(capBlocked.json.code, 'demo_busy');
  assert.ok(capBlocked.json.retry_after_seconds > 0);
  assert.equal(Number(capBlocked.headers.get('retry-after')), capBlocked.json.retry_after_seconds);

  // Quando o TTL passa, a limpeza antes da criação libera vaga
  clock += 31 * 60_000;
  const afterExpiry = await httpJson(app2.base, 'POST', '/api/auth/demo', { headers: { 'x-forwarded-for': '198.51.100.4' }, body: {} });
  assert.equal(afterExpiry.status, 201);
});

test('A2: cleanupExpiredDemos fecha conexões, apaga só demo por visitante vencida e preserva demo fixa e contas is_demo=0', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-cleanup-demo-'));
  const dataDir = path.join(dir, 'data');
  const controlDbPath = path.join(dir, 'praxis.db');
  const controlDb = new Database(controlDbPath);
  initAuthSchema(controlDb);

  const userDbs = createUserDbs({ controlDb, dataDir, prepare: () => {} });
  const tenant = createTenantDb({ bootDb: controlDb, open: userDbs.open });
  const storageRuntime = createStorageRuntime({
    engine: 'sqlite',
    currentOwner: tenant.currentUserId,
    sqlite: {
      pathFor: (owner) => (owner === LEGACY_OWNER ? controlDbPath : userDbs.fileFor(owner)),
      prepare: (owner) => { tenant.dbFor(owner); },
    },
  });
  const closeConnections = (userId) => {
    if (!userId || userId === LEGACY_OWNER) return;
    storageRuntime.closeOwner(userId);
    tenant.closeUser(userId);
  };

  t.after(async () => {
    await storageRuntime.close();
    tenant.closeAll();
    if (controlDb.open) controlDb.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const ins = controlDb.prepare(`
    INSERT INTO praxis_users (id, username, password_hash, display_name, created_date, legacy_owner, is_demo, onboarding_status, demo_expires_at)
    VALUES (?, ?, 'hash', ?, '2020-01-01 00:00:00', ?, ?, ?, ?)
  `);
  ins.run('u-owner', 'jota', 'João Victor', 1, 0, 'legacy', null);
  ins.run('u-fixed-demo', 'demo', 'Alex Mendes (Demo)', 0, 1, 'legacy', null);
  ins.run('u-beta-old', 'bia', 'Bia', 0, 0, 'legacy', '2020-01-02T00:00:00.000Z');
  ins.run('u-visitor-active', 'visita-aaaa1111', 'Alex Mendes', 0, 1, 'demo', '2026-12-11T18:00:00.000Z');
  ins.run('u-visitor-expired', 'visita-bbbb2222', 'Alex Mendes', 0, 1, 'demo', '2026-12-11T14:00:00.000Z');

  // Abre conexões nas duas camadas (tenantDb + storageRuntime) para a conta vencida e cria -wal/-shm
  for (const id of ['u-fixed-demo', 'u-beta-old', 'u-visitor-active', 'u-visitor-expired']) {
    tenant.dbFor(id);
    storageRuntime.openOwners();
    tenant.runAs(id, () => storageRuntime.runLegacy(() => {}));
    createSession(controlDb, id, { setHeader() {} }, { secureCookie: false });
  }
  assert.ok(tenant.openedUserIds().includes('u-visitor-expired'));
  assert.ok(storageRuntime.openOwners().includes('u-visitor-expired'));

  const result = cleanupExpiredDemos(controlDb, {
    dataDir,
    closeConnections,
    now: Date.parse('2026-12-11T15:00:00.000Z'),
  });

  assert.deepEqual(result.removedIds, ['u-visitor-expired']);
  assert.equal(tenant.openedUserIds().includes('u-visitor-expired'), false, 'conexão tenant fechada');
  assert.equal(storageRuntime.openOwners().includes('u-visitor-expired'), false, 'conexão storage fechada');

  // Arquivos .db, -wal, -shm da vencida foram removidos
  for (const suffix of ['', '-wal', '-shm']) {
    assert.equal(fs.existsSync(userDbs.fileFor('u-visitor-expired') + suffix), false, `arquivo${suffix} removido`);
  }
  assert.equal(controlDb.prepare('SELECT COUNT(*) FROM praxis_sessions WHERE user_id = ?').pluck().get('u-visitor-expired'), 0);

  // Titular, demo fixa, beta (is_demo=0 mesmo com data antiga) e visitante ativa sobrevivem intactas
  const survivors = controlDb.prepare('SELECT id FROM praxis_users ORDER BY id').pluck().all();
  assert.deepEqual(survivors, ['u-beta-old', 'u-fixed-demo', 'u-owner', 'u-visitor-active']);
  for (const id of ['u-fixed-demo', 'u-beta-old', 'u-visitor-active']) {
    assert.equal(fs.existsSync(userDbs.fileFor(id)), true, `${id}.db preservado`);
  }
});

test('A2 (servidor real): visitante vê só tarefas da semente, travas da demo valem e logout apaga a conta na hora', async (t) => {
  const password = `titular-${crypto.randomBytes(6).toString('hex')}`;
  const apiKey = `chave-${crypto.randomBytes(6).toString('hex')}`;
  const api = await startSandboxApi({ apiKey, password, prefix: 'praxis-porta-demo-e2e-' });
  t.after(api.stop);

  // Titular grava tarefa particular
  const ownerLogin = await httpJson(api.base, 'POST', '/api/auth/login', { body: { password } });
  assert.equal(ownerLogin.status, 200);
  const ownerTask = await httpJson(api.base, 'POST', '/api/tasks', {
    cookie: ownerLogin.cookie,
    body: { title: 'Segredo particular do titular', date: '2026-12-11', category: 'pessoal' },
  });
  assert.equal(ownerTask.status, 201);

  // Visitante abre demonstração
  const demo = await httpJson(api.base, 'POST', '/api/auth/demo', { body: {} });
  assert.equal(demo.status, 201);
  assert.equal(demo.json.user.display_name, 'Alex Mendes');
  const demoId = demo.json.user.id;
  const demoCookie = demo.cookie;

  // Vê tarefas da semente (8 tarefas + 4 ideias) e nenhuma do titular
  const tasks = await httpJson(api.base, 'GET', '/api/tasks?limit=100', { cookie: demoCookie });
  assert.equal(tasks.status, 200);
  assert.equal(tasks.json.some((item) => item.title.includes('Segredo particular')), false);
  assert.equal(tasks.json.filter((item) => item.category !== 'ideias').length, 8);

  // Saudação = Alex Mendes
  const settings = await httpJson(api.base, 'GET', '/api/user/settings', { cookie: demoCookie });
  assert.equal(settings.status, 200);
  assert.equal(settings.json.full_name, 'Alex Mendes');

  // Travas da demo: praxIA responde por regra local e /api/calendar devolve 403
  const praxia = await httpJson(api.base, 'POST', '/api/praxia/ask', {
    cookie: demoCookie,
    body: { question_id: 'semana' },
  });
  assert.equal(praxia.status, 200);
  assert.equal(praxia.json.generated_by, 'regra');

  const cal = await httpJson(api.base, 'GET', '/api/calendar/status', { cookie: demoCookie });
  assert.equal(cal.status, 403);
  assert.equal(cal.json.code, 'demo_blocked');

  // Logout apaga conta, sessões e arquivo do banco na hora
  const demoDbFile = path.join(api.apiDir, 'data', 'users', `${demoId}.db`);
  assert.equal(fs.existsSync(demoDbFile), true);
  const logout = await httpJson(api.base, 'POST', '/api/auth/logout', { cookie: demoCookie, body: {} });
  assert.equal(logout.status, 200);
  assert.equal(fs.existsSync(demoDbFile), false, 'arquivo do banco apagado no logout');

  const afterLogout = await httpJson(api.base, 'GET', '/api/auth/me', { cookie: demoCookie });
  assert.equal(afterLogout.status, 401);

  // Titular segue intacto
  const ownerTasks = await httpJson(api.base, 'GET', '/api/tasks?limit=100', { cookie: ownerLogin.cookie });
  assert.equal(ownerTasks.status, 200);
  assert.equal(ownerTasks.json.some((item) => item.title === 'Segredo particular do titular'), true);
});

test('F5 (servidor real): dois visitantes com mesmo x-forwarded-for e x-vercel-forwarded-for distintos têm chaves separadas', async (t) => {
  const password = `titular-${crypto.randomBytes(6).toString('hex')}`;
  const apiKey = `chave-${crypto.randomBytes(6).toString('hex')}`;
  const api = await startSandboxApi({ apiKey, password, prefix: 'praxis-porta-demo-f5-' });
  t.after(api.stop);

  const vercelEgress = '54.233.10.20';
  const visitorA = {
    'x-forwarded-for': vercelEgress,
    'x-vercel-forwarded-for': '198.51.100.11',
  };
  const visitorB = {
    'x-forwarded-for': vercelEgress,
    'x-vercel-forwarded-for': '198.51.100.22',
  };

  for (let i = 0; i < 5; i += 1) {
    const res = await httpJson(api.base, 'POST', '/api/auth/demo', {
      headers: visitorA,
      body: {},
    });
    assert.equal(res.status, 201, `visitante A tentativa ${i + 1}`);
  }

  const blockedA = await httpJson(api.base, 'POST', '/api/auth/demo', {
    headers: visitorA,
    body: {},
  });
  assert.equal(blockedA.status, 429);
  assert.equal(blockedA.json.code, 'demo_busy');
  assert.ok(Number.isInteger(blockedA.json.retry_after_seconds) && blockedA.json.retry_after_seconds > 0);
  assert.equal(Number(blockedA.headers.get('retry-after')), blockedA.json.retry_after_seconds);

  const allowedB = await httpJson(api.base, 'POST', '/api/auth/demo', {
    headers: visitorB,
    body: {},
  });
  assert.equal(allowedB.status, 201);
  assert.equal(allowedB.json.user.display_name, 'Alex Mendes');
});
