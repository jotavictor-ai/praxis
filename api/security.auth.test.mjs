import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import express from 'express';
import { createApiAuthMiddleware, createSession, ensureDefaultUser, getSessionFromRequest, initAuthSchema, LEGACY_OWNER, registerAuthRoutes } from './praxisAuth.js';
import { resolveActor } from './services/business/actor.js';
import { startTestServer } from './test-support/helpers.mjs';
import { acceptTermsInDb } from './test-support/terms.mjs';

function configureFlag(t, name, value) {
  const previous = process.env[name];
  process.env[name] = value;
  t.after(() => {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  });
}

test('o middleware atribui a mesma identidade a todas as grafias aceitas pelo roteador', t => {
  configureFlag(t, 'PRAXIS_WEB_AUTH', '1');
  const apiKey = 'credencial-ficticia';
  const auth = createApiAuthMiddleware({ apiKey });
  const route = '/api/recurso-de-teste';
  for (const path of [route, route.toUpperCase()]) {
    const req = { path, headers: { authorization: 'Bearer ' + apiKey } };
    let owner;
    auth(req, {}, () => { owner = req.praxisOwner; });
    assert.equal(owner, LEGACY_OWNER);
    assert.equal(req.praxisAuth.type, 'api_key');
  }
});

test('uma instalação que exige chave aguarda a configuração antes de abrir o escopo de dados', t => {
  configureFlag(t, 'PRAXIS_WEB_AUTH', '0');
  configureFlag(t, 'FORJA_AUTH_REQUIRED', '1');
  let status;
  let opened = false;
  const response = { locals: {}, status(code) { status = code; return this; }, json() {} };
  const auth = createApiAuthMiddleware({ apiKey: '', runAs() { opened = true; } });
  auth({ path: '/api/recurso-de-teste', headers: {} }, response, () => {});
  assert.equal(opened, false);
  assert.equal(status, 503);
});

test('produção não abre dados quando login web e chave obrigatória estão desligados', t => {
  configureFlag(t, 'NODE_ENV', 'production');
  configureFlag(t, 'PRAXIS_WEB_AUTH', '0');
  configureFlag(t, 'FORJA_AUTH_REQUIRED', '0');
  let opened = false;
  let status;
  const response = { locals: {}, status(code) { status = code; return this; }, json() {} };
  const auth = createApiAuthMiddleware({ apiKey: '', runAs() { opened = true; } });
  auth({ path: '/api/finance/overview', headers: {} }, response, () => { opened = true; });
  assert.equal(opened, false);
  assert.equal(status, 503);
});

test('a instalação sem login web identifica a automação que apresentou sua chave obrigatória', t => {
  configureFlag(t, 'PRAXIS_WEB_AUTH', '0');
  configureFlag(t, 'FORJA_AUTH_REQUIRED', '1');
  const key = 'chave-sintetica-da-automacao';
  const request = {
    path: '/api/recurso-de-teste', headers: { authorization: 'Bearer ' + key, 'x-praxis-actor': 'athena' },
    get(name) { return this.headers[name]; },
  };
  const auth = createApiAuthMiddleware({ apiKey: key });
  auth(request, { locals: {} }, () => {});
  assert.equal(request.praxisOwner, LEGACY_OWNER);
  assert.equal(request.praxisAuth?.type, 'api_key');
  assert.equal(resolveActor(request), 'athena');
});

test('uma preferência do navegador pode conter porcentagem sem interromper a leitura da sessão', t => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  initAuthSchema(db);
  db.prepare('INSERT INTO praxis_users (id, username, password_hash) VALUES (?, ?, ?)').run('pessoa', 'pessoa', '');
  let sessionCookie;
  createSession(db, 'pessoa', { setHeader(_, value) { sessionCookie = value.split(';')[0]; } }, { secureCookie: true });
  const session = getSessionFromRequest(db, { headers: { cookie: 'progresso=100%; ' + sessionCookie } });
  assert.equal(session?.user_id, 'pessoa');
  assert.equal(getSessionFromRequest(db, { headers: { cookie: 'praxis_sid=%' } }), null);
});

test('trocar a senha do titular revoga suas sessões e preserva as de outra conta', t => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  initAuthSchema(db);
  configureFlag(t, 'PRAXIS_APP_PASSWORD', 'senha-inicial-do-ensaio');
  ensureDefaultUser(db);
  const owner = db.prepare('SELECT id FROM praxis_users WHERE legacy_owner = 1').pluck().get();
  db.prepare('INSERT INTO praxis_users (id, username, password_hash) VALUES (?, ?, ?)').run('visita', 'visita', '');
  const count = db.prepare('SELECT count(*) FROM praxis_sessions WHERE user_id = ?').pluck();
  for (const user of [owner, owner, 'visita']) createSession(db, user, { setHeader() {} }, { secureCookie: true });

  ensureDefaultUser(db);
  assert.equal(count.get(owner), 2);
  process.env.PRAXIS_APP_PASSWORD = 'senha-nova-do-ensaio';
  ensureDefaultUser(db);
  assert.equal(count.get(owner), 0);
  assert.equal(count.get('visita'), 1);
});

test('o formulário antigo e o atual contabilizam a mesma conta, inclusive após renomeá-la', async t => {
  configureFlag(t, 'PRAXIS_WEB_AUTH', '1');
  const db = new Database(':memory:');
  t.after(() => db.close());
  initAuthSchema(db);
  const password = 'senha-do-formulario-de-teste';
  const hash = bcrypt.hashSync(password, 4);
  const insert = db.prepare('INSERT INTO praxis_users (id, username, password_hash, legacy_owner) VALUES (?, ?, ?, ?)');
  insert.run('a', 'titular', hash, 1);
  insert.run('b', 'legacy', hash, 0);
  const app = express();
  app.use(express.json());
  registerAuthRoutes(app, db);
  const server = await startTestServer(app);
  t.after(server.close);
  async function submit(body) {
    const response = await fetch(server.base + '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  }
  const incomplete = await submit({ username: 'titular' });
  assert.equal(incomplete.status, 400);
  const oldForm = await submit({ password });
  const namedForm = await submit({ username: 'Titular', password });
  const other = await submit({ username: 'legacy', password });
  assert.deepEqual([oldForm.data.user.id, namedForm.data.user.id, other.data.user.id], ['a', 'a', 'b']);
  // M1 (FROZEN 6): o balde conta+cliente (10 falhas) é o mesmo para o formulário antigo (só senha) e o atual
  // (usuário com outra caixa). Antes o teste lia RateLimit-Remaining do express-rate-limit, que saiu.
  for (let i = 0; i < 5; i += 1) assert.equal((await submit({ password: 'errada-antiga-' + i })).status, 401);
  for (let i = 0; i < 5; i += 1) assert.equal((await submit({ username: 'TITULAR', password: 'errada-nova-' + i })).status, 401);
  assert.equal((await submit({ password })).status, 429, 'as 10 falhas dos dois formulários somam na mesma conta');
  assert.equal((await submit({ username: 'titular', password })).status, 429);
  assert.equal((await submit({ username: 'legacy', password })).status, 200, 'a conta chamada legacy é outra');
});

test('sair revoga apenas a sessão apresentada e apaga o cookie no navegador', async t => {
  configureFlag(t, 'PRAXIS_WEB_AUTH', '1');
  const db = new Database(':memory:');
  t.after(() => db.close());
  initAuthSchema(db);
  db.prepare('INSERT INTO praxis_users (id, username, password_hash) VALUES (?, ?, ?)').run('pessoa', 'pessoa', '');
  acceptTermsInDb(db, 'pessoa'); // conta inserida por SQL nasce sem o aceite (FROZEN 12.10)
  const cookie = () => {
    let header;
    createSession(db, 'pessoa', { setHeader(_, value) { header = value; } }, { secureCookie: true });
    return header.split(';')[0];
  };
  const first = cookie();
  const second = cookie();
  const app = express();
  app.use(express.json());
  registerAuthRoutes(app, db);
  app.use(createApiAuthMiddleware({ db }));
  app.get('/api/private', (_req, res) => res.json({ ok: true }));
  const server = await startTestServer(app);
  t.after(server.close);
  const get = (path, session) => fetch(server.base + path, { headers: { cookie: session } });

  assert.equal((await get('/api/private', first)).status, 200);
  const logout = await fetch(server.base + '/api/auth/logout', { method: 'POST', headers: { cookie: first } });
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get('set-cookie'), /praxis_sid=;.*HttpOnly; SameSite=Lax; Max-Age=0; Secure/);
  assert.equal((await get('/api/private', first)).status, 401);
  assert.equal((await get('/api/auth/me', first)).status, 401);
  assert.equal((await get('/api/private', second)).status, 200);
  assert.equal(db.prepare('SELECT count(*) FROM praxis_sessions WHERE user_id = ?').pluck().get('pessoa'), 1);
});
