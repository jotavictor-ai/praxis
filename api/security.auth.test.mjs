import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import express from 'express';
import { createApiAuthMiddleware, createSession, ensureDefaultUser, getSessionFromRequest, initAuthSchema, LEGACY_OWNER, registerAuthRoutes } from './praxisAuth.js';
import { resolveActor } from './services/business/actor.js';
import { startTestServer } from './test-support/helpers.mjs';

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
    const remaining = response.headers.get('ratelimit-remaining');
    assert.ok(remaining);
    return { status: response.status, remaining: Number(remaining), data: await response.json() };
  }
  const incomplete = await submit({ username: 'titular' });
  assert.equal(incomplete.status, 400);
  const oldForm = await submit({ password });
  const namedForm = await submit({ username: 'Titular', password });
  const other = await submit({ username: 'legacy', password });
  assert.deepEqual([oldForm.data.user.id, namedForm.data.user.id, other.data.user.id], ['a', 'a', 'b']);
  assert.equal(oldForm.remaining, namedForm.remaining);
  assert.equal(other.remaining, incomplete.remaining);
  assert.equal(namedForm.remaining, incomplete.remaining - 1);
});
