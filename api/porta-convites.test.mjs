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
  createApiAuthMiddleware,
  createSession,
  initAuthSchema,
  LEGACY_OWNER,
  registerAuthRoutes,
} from './praxisAuth.js';
import { createUserDbs } from './lib/userDbs.js';
import { createTenantDb } from './lib/tenantDb.js';
import { initializeDatabase } from './lib/dbInit.js';
import { createRequestLog } from './lib/requestLog.js';
import { registerPortaPublicRoutes } from './routes/portaPublic.js';
import { createAccessRouter } from './routes/access.js';
import { startTestServer } from './test-support/helpers.mjs';
import { startSandboxApi } from './test-support/sandboxApi.mjs';
import { acceptTermsInDb } from './test-support/terms.mjs';
import { TERMS_VERSION } from './lib/legal.js';

// O aceite por senha exige accept_terms vigente (FROZEN 5.8); a recusa sem ele é provada em auth.terms.test.mjs.
const ACCEPT_TERMS = { version: TERMS_VERSION };

async function httpJson(base, method, url, { cookie, key, body, headers = {} } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
      ...(key ? { authorization: `Bearer ${key}` } : {}),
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

async function buildInviteApp(t, { now = () => Date.now(), provisionUserDb } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-porta-invites-'));
  const dataDir = path.join(dir, 'data');
  const controlDb = new Database(path.join(dir, 'praxis.db'));
  initializeDatabase(controlDb);
  initAuthSchema(controlDb);

  const hash = bcrypt.hashSync('senha-segura-teste', 4);
  controlDb.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, 1, 0)',
  ).run('u-owner', 'jota', hash, 'João Victor');
  controlDb.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, 0, 0)',
  ).run('u-beta', 'bia', hash, 'Bia');
  acceptTermsInDb(controlDb, 'u-beta'); // conta inserida por SQL nasce sem o aceite (FROZEN 12.10)
  controlDb.prepare(
    "INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo, onboarding_status, demo_expires_at) VALUES (?, ?, ?, ?, 0, 1, 'demo', '2099-01-01T00:00:00.000Z')",
  ).run('u-demo', 'visita-1234abcd', hash, 'Alex Mendes');

  const userDbs = createUserDbs({ controlDb, dataDir, prepare: (target) => initializeDatabase(target) });
  const tenant = createTenantDb({ bootDb: controlDb, open: userDbs.open });
  const closeConnections = (userId) => {
    if (userId && userId !== LEGACY_OWNER) tenant.closeUser(userId);
  };
  const defaultProvision = (userId, displayName) => {
    const userDb = tenant.dbFor(userId);
    userDb.prepare("UPDATE user_settings SET full_name = ? WHERE id = 'default'").run(displayName);
  };

  const apiKey = 'chave-agente-teste';
  const logs = [];
  const app = express();
  app.use(createRequestLog({ version: 'test', write: (line) => logs.push(line) }));
  app.use(express.json());
  registerAuthRoutes(app, controlDb, { secureCookie: false });
  registerPortaPublicRoutes(app, {
    controlDb,
    dataDir,
    secureCookie: false,
    closeConnections,
    provisionUserDb: provisionUserDb || defaultProvision,
    now,
  });
  app.use(createApiAuthMiddleware({ db: controlDb, apiKey, runAs: tenant.runAs }));
  app.use('/api/access', createAccessRouter({ controlDb, now }));

  const server = await startTestServer(app);
  t.after(async () => {
    await server.close();
    tenant.closeAll();
    if (controlDb.open) controlDb.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const cookieFor = (userId) => {
    let raw = '';
    createSession(controlDb, userId, { setHeader: (_k, v) => { raw = v.split(';')[0]; } }, { secureCookie: false });
    return raw;
  };

  return {
    base: server.base,
    controlDb,
    dataDir,
    userDbs,
    apiKey,
    logs,
    ownerCookie: cookieFor('u-owner'),
    betaCookie: cookieFor('u-beta'),
    demoCookie: cookieFor('u-demo'),
  };
}

test('A3: /api/access/invites exige sessão web do titular (401 sem auth, 403 needs_session com chave, 403 owner_only para outras contas)', async (t) => {
  const { base, apiKey, betaCookie, demoCookie, ownerCookie } = await buildInviteApp(t);

  const anon = await httpJson(base, 'GET', '/api/access/invites');
  assert.equal(anon.status, 401);

  for (const [method, url, body] of [
    ['GET', '/api/access/invites', undefined],
    ['POST', '/api/access/invites', { name_hint: 'Maria' }],
    ['DELETE', '/api/access/invites/inv-x', undefined],
  ]) {
    const byKey = await httpJson(base, method, url, { key: apiKey, body });
    assert.equal(byKey.status, 403, `api_key ${method} ${url}`);
    assert.equal(byKey.json.code, 'needs_session');

    const byBeta = await httpJson(base, method, url, { cookie: betaCookie, body });
    assert.equal(byBeta.status, 403, `beta ${method} ${url}`);
    assert.equal(byBeta.json.code, 'owner_only');

    const byDemo = await httpJson(base, method, url, { cookie: demoCookie, body });
    assert.equal(byDemo.status, 403, `demo ${method} ${url}`);
    assert.equal(byDemo.json.code, 'owner_only');
  }

  const ok = await httpJson(base, 'GET', '/api/access/invites', { cookie: ownerCookie });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.deepEqual(ok.json, { invites: [] });
});

test('A3: ciclo completo de convite (criar, hash no banco, listar sem token, revogar, expirar, nunca vazar token em log)', async (t) => {
  let clock = Date.parse('2099-05-01T12:00:00.000Z');
  const { base, controlDb, ownerCookie, logs } = await buildInviteApp(t, { now: () => clock });

  // expires_in_days fora de 1..30 -> 400
  for (const badDays of [0, 31, -1, 1.5, 'sete']) {
    const bad = await httpJson(base, 'POST', '/api/access/invites', {
      cookie: ownerCookie,
      body: { name_hint: 'Maria', expires_in_days: badDays },
    });
    assert.equal(bad.status, 400, String(badDays));
  }

  // Cria convite 1 (padrão 7 dias)
  const c1 = await httpJson(base, 'POST', '/api/access/invites', {
    cookie: ownerCookie,
    body: { name_hint: 'Maria' },
  });
  assert.equal(c1.status, 201);
  assert.equal(c1.headers.get('cache-control'), 'no-store');
  assert.equal(typeof c1.json.token, 'string');
  assert.ok(c1.json.token.length >= 40, '32 bytes em base64url');
  assert.equal(c1.json.path, `/convite/${c1.json.token}`);
  assert.deepEqual(c1.json.invite, {
    id: c1.json.invite.id,
    name_hint: 'Maria',
    created_at: '2099-05-01T12:00:00.000Z',
    expires_at: '2099-05-08T12:00:00.000Z',
    status: 'open',
    used_at: null,
    used_by_username: null,
    request_id: null,
    is_founder: false,
  });

  // No banco só fica o sha256 do token, nunca o token em claro
  const dbRow = controlDb.prepare('SELECT * FROM praxis_invites WHERE id = ?').get(c1.json.invite.id);
  const expectedHash = crypto.createHash('sha256').update(c1.json.token).digest('hex');
  assert.equal(dbRow.token_hash, expectedHash);
  assert.equal(JSON.stringify(dbRow).includes(c1.json.token), false);

  // GET público com token válido -> 200
  const check = await httpJson(base, 'GET', `/api/auth/invite/${c1.json.token}`);
  assert.equal(check.status, 200);
  assert.equal(check.headers.get('cache-control'), 'no-store');
  assert.deepEqual(check.json, {
    valid: true,
    name_hint: 'Maria',
    expires_at: '2099-05-08T12:00:00.000Z',
    is_founder: false,
  });

  // Cria convite 2 (1 dia) 1 segundo depois para conferir ordenação mais novo primeiro
  clock += 1000;
  const c2 = await httpJson(base, 'POST', '/api/access/invites', {
    cookie: ownerCookie,
    body: { name_hint: 'Pedro', expires_in_days: 1 },
  });
  assert.equal(c2.status, 201);

  // Lista do titular: mais novo primeiro, sem token nem token_hash
  const list = await httpJson(base, 'GET', '/api/access/invites', { cookie: ownerCookie });
  assert.equal(list.status, 200);
  assert.deepEqual(list.json.invites.map((i) => i.id), [c2.json.invite.id, c1.json.invite.id]);
  assert.equal(JSON.stringify(list.json).includes(c1.json.token), false);
  assert.equal(JSON.stringify(list.json).includes(dbRow.token_hash), false);

  // Revogar convite 1 -> 200 ok; revogar inexistente -> 404 not_found
  const rev = await httpJson(base, 'DELETE', `/api/access/invites/${c1.json.invite.id}`, { cookie: ownerCookie });
  assert.equal(rev.status, 200);
  assert.deepEqual(rev.json, { ok: true });

  const notFound = await httpJson(base, 'DELETE', '/api/access/invites/nao-existe', { cookie: ownerCookie });
  assert.equal(notFound.status, 404);
  assert.equal(notFound.json.code, 'not_found');

  // Token revogado, desconhecido e expirado dão a MESMA resposta 404 invite_invalid
  const checkRevoked = await httpJson(base, 'GET', `/api/auth/invite/${c1.json.token}`);
  const checkUnknown = await httpJson(base, 'GET', '/api/auth/invite/token-que-nao-existe');
  clock += 2 * 86400_000; // convite 2 (1 dia) venceu
  const checkExpired = await httpJson(base, 'GET', `/api/auth/invite/${c2.json.token}`);

  for (const res of [checkRevoked, checkUnknown, checkExpired]) {
    assert.equal(res.status, 404);
    assert.equal(res.json.code, 'invite_invalid');
  }
  assert.deepEqual(checkRevoked.json, checkUnknown.json);
  assert.deepEqual(checkExpired.json, checkUnknown.json);

  // Lista reflete status revoked e expired
  const listAfter = await httpJson(base, 'GET', '/api/access/invites', { cookie: ownerCookie });
  assert.deepEqual(
    listAfter.json.invites.map((i) => [i.id, i.status]),
    [[c2.json.invite.id, 'expired'], [c1.json.invite.id, 'revoked']],
  );

  // Nenhum token apareceu nos logs de requisição
  const joinedLogs = logs.join('\n');
  assert.equal(joinedLogs.includes(c1.json.token), false);
  assert.equal(joinedLogs.includes(c2.json.token), false);
});

test('A3: aceite valida tudo antes de consumir, cria conta pending com full_name certo, reverte se falhar e garante uso único em concorrência', async (t) => {
  let shouldFailProvision = false;
  let clock = Date.parse('2099-06-01T12:00:00.000Z');
  let appCtx;
  appCtx = await buildInviteApp(t, {
    now: () => clock,
    provisionUserDb: (userId, displayName) => {
      if (shouldFailProvision) throw new Error('falha simulada ao abrir banco');
      const db = appCtx.userDbs.open(userId);
      try {
        db.prepare("UPDATE user_settings SET full_name = ? WHERE id = 'default'").run(displayName);
      } finally {
        db.close();
      }
    },
  });
  const { base, controlDb, userDbs, ownerCookie } = appCtx;

  const created = await httpJson(base, 'POST', '/api/access/invites', {
    cookie: ownerCookie,
    body: { name_hint: 'Maria' },
  });
  const token = created.json.token;

  // Token inválido com username já ocupado NÃO vaza username_taken -> 404 invite_invalid
  const badTok = await httpJson(base, 'POST', '/api/auth/invite/token-invalido/accept', {
    headers: { 'x-forwarded-for': '198.51.100.1' },
    body: { display_name: 'Alguém', username: 'bia', password: 'senha-valida-123', accept_terms: ACCEPT_TERMS },
  });
  assert.equal(badTok.status, 404);
  assert.equal(badTok.json.code, 'invite_invalid');

  // Validações com token válido (nenhuma consome o convite!)
  const badDisplay = await httpJson(base, 'POST', `/api/auth/invite/${token}/accept`, {
    headers: { 'x-forwarded-for': '198.51.100.2' },
    body: { display_name: '   ', username: 'maria', password: 'senha-valida-123', accept_terms: ACCEPT_TERMS },
  });
  assert.equal(badDisplay.status, 400);
  assert.equal(badDisplay.json.code, 'invalid_display_name');

  const badUser = await httpJson(base, 'POST', `/api/auth/invite/${token}/accept`, {
    headers: { 'x-forwarded-for': '198.51.100.3' },
    body: { display_name: 'Maria Souza', username: 'ab', password: 'senha-valida-123', accept_terms: ACCEPT_TERMS },
  });
  assert.equal(badUser.status, 400);
  assert.equal(badUser.json.code, 'invalid_username');

  const badPass = await httpJson(base, 'POST', `/api/auth/invite/${token}/accept`, {
    headers: { 'x-forwarded-for': '198.51.100.4' },
    body: { display_name: 'Maria Souza', username: 'maria', password: 'curta', accept_terms: ACCEPT_TERMS },
  });
  assert.equal(badPass.status, 400);
  assert.equal(badPass.json.code, 'weak_password');

  const taken = await httpJson(base, 'POST', `/api/auth/invite/${token}/accept`, {
    headers: { 'x-forwarded-for': '198.51.100.5' },
    body: { display_name: 'Maria Souza', username: 'bia', password: 'senha-valida-123', accept_terms: ACCEPT_TERMS },
  });
  assert.equal(taken.status, 409);
  assert.equal(taken.json.code, 'username_taken');

  // Falha no meio (provisionamento falha): convite continua aberto, sem conta nem sessão
  shouldFailProvision = true;
  t.mock.method(console, 'error', () => {});
  const failedMid = await httpJson(base, 'POST', `/api/auth/invite/${token}/accept`, {
    headers: { 'x-forwarded-for': '198.51.100.6' },
    body: { display_name: 'Maria Souza', username: 'maria', password: 'senha-valida-123', accept_terms: ACCEPT_TERMS },
  });
  assert.equal(failedMid.status, 500);
  assert.equal(failedMid.headers.get('set-cookie'), null);
  assert.equal(controlDb.prepare("SELECT id FROM praxis_users WHERE username = 'maria'").get(), undefined);
  assert.equal(controlDb.prepare('SELECT used_at FROM praxis_invites WHERE id = ?').pluck().get(created.json.invite.id), null);

  // Agora provisionamento funciona; dispara DOIS aceites simultâneos no mesmo token!
  shouldFailProvision = false;
  const [r1, r2] = await Promise.all([
    httpJson(base, 'POST', `/api/auth/invite/${token}/accept`, {
      headers: { 'x-forwarded-for': '198.51.100.7' },
      body: { display_name: 'Maria Souza', username: 'maria', password: 'senha-valida-123', accept_terms: ACCEPT_TERMS },
    }),
    httpJson(base, 'POST', `/api/auth/invite/${token}/accept`, {
      headers: { 'x-forwarded-for': '198.51.100.8' },
      body: { display_name: 'Maria Duplicada', username: 'maria2', password: 'senha-valida-123', accept_terms: ACCEPT_TERMS },
    }),
  ]);

  const statuses = [r1.status, r2.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [201, 404]);
  const winner = r1.status === 201 ? r1 : r2;
  const loser = r1.status === 201 ? r2 : r1;
  assert.equal(loser.json.code, 'invite_invalid');
  assert.match(winner.cookie, /^praxis_sid=/);
  assert.equal(winner.headers.get('cache-control'), 'no-store');
  assert.equal(winner.json.auth, 'session');
  assert.deepEqual(winner.json.user.onboarding, { status: 'pending', first_steps: 'hidden' });
  assert.equal(winner.json.user.legacy_owner, false);
  assert.equal(winner.json.user.is_demo, false);
  assert.equal(Object.hasOwn(winner.json.user, 'demo_expires_at'), false);

  // Banco próprio já nasce com user_settings.full_name = display_name e SEM praxis_invites
  const ownDb = new Database(userDbs.fileFor(winner.json.user.id), { readonly: true });
  t.after(() => ownDb.close());
  assert.equal(ownDb.prepare("SELECT full_name FROM user_settings WHERE id = 'default'").pluck().get(), winner.json.user.display_name);
  assert.equal(ownDb.prepare("SELECT COUNT(*) FROM sqlite_master WHERE name IN ('praxis_users', 'praxis_sessions', 'praxis_invites', 'praxis_access_requests')").pluck().get(), 0);

  // Lista do titular mostra convite usado com used_by_username preenchido
  const list = await httpJson(base, 'GET', '/api/access/invites', { cookie: ownerCookie });
  assert.equal(list.json.invites[0].status, 'used');
  assert.equal(list.json.invites[0].used_by_username, winner.json.user.username);
  assert.ok(list.json.invites[0].used_at);
});

test('A3: limites do convite (10/cliente e 60/global a cada 10 minutos -> 429 invite_busy)', async (t) => {
  const { base } = await buildInviteApp(t);

  for (let i = 0; i < 10; i += 1) {
    const res = await httpJson(base, 'GET', '/api/auth/invite/tok-inexistente', {
      headers: { 'x-forwarded-for': '203.0.113.50' },
    });
    assert.equal(res.status, 404, `cliente tentativa ${i + 1}`);
  }
  const clientBusy = await httpJson(base, 'GET', '/api/auth/invite/tok-inexistente', {
    headers: { 'x-forwarded-for': '203.0.113.50' },
  });
  assert.equal(clientBusy.status, 429);
  assert.equal(clientBusy.json.code, 'invite_busy');
  assert.ok(clientBusy.json.retry_after_seconds > 0);
  assert.equal(Number(clientBusy.headers.get('retry-after')), clientBusy.json.retry_after_seconds);

  // Outros 5 clientes consomem mais 50 (total 60); 61ª global -> 429 invite_busy
  for (let c = 1; c <= 5; c += 1) {
    for (let i = 0; i < 10; i += 1) {
      const res = await httpJson(base, 'GET', '/api/auth/invite/tok-inexistente', {
        headers: { 'x-forwarded-for': `203.0.113.${50 + c}` },
      });
      assert.equal(res.status, 404);
    }
  }
  const globalBusy = await httpJson(base, 'GET', '/api/auth/invite/tok-inexistente', {
    headers: { 'x-forwarded-for': '203.0.113.99' },
  });
  assert.equal(globalBusy.status, 429);
  assert.equal(globalBusy.json.code, 'invite_busy');
});

test('A3 (servidor real): fluxo completo convite -> conta pending com saudação -> onboarding -> guarda do titular', async (t) => {
  const password = `titular-${crypto.randomBytes(6).toString('hex')}`;
  const apiKey = `chave-${crypto.randomBytes(6).toString('hex')}`;
  const api = await startSandboxApi({ apiKey, password, prefix: 'praxis-porta-invite-e2e-' });
  t.after(api.stop);

  // Chave de agente é barrada com 403 needs_session
  const byKey = await httpJson(api.base, 'GET', '/api/access/invites', { key: apiKey });
  assert.equal(byKey.status, 403);
  assert.equal(byKey.json.code, 'needs_session');

  // Titular cria convite
  const ownerLogin = await httpJson(api.base, 'POST', '/api/auth/login', { body: { password } });
  const created = await httpJson(api.base, 'POST', '/api/access/invites', {
    cookie: ownerLogin.cookie,
    body: { name_hint: 'Maria', expires_in_days: 7 },
  });
  assert.equal(created.status, 201);
  const { token } = created.json;

  // Convidada aceita convite
  const accepted = await httpJson(api.base, 'POST', `/api/auth/invite/${token}/accept`, {
    body: { display_name: 'Maria Souza', username: 'maria.souza', password: 'senha-da-maria-123', accept_terms: ACCEPT_TERMS },
  });
  assert.equal(accepted.status, 201);
  assert.equal(accepted.json.user.onboarding.status, 'pending');

  // Saudação nasce como Maria Souza (não João Victor)
  const settings = await httpJson(api.base, 'GET', '/api/user/settings', { cookie: accepted.cookie });
  assert.equal(settings.status, 200);
  assert.equal(settings.json.full_name, 'Maria Souza');

  // Convidada não acessa /api/access/invites (403 owner_only)
  const forbidden = await httpJson(api.base, 'GET', '/api/access/invites', { cookie: accepted.cookie });
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.json.code, 'owner_only');

  // Convidada conclui onboarding
  const done = await httpJson(api.base, 'POST', '/api/auth/onboarding', {
    cookie: accepted.cookie,
    body: { action: 'complete' },
  });
  assert.equal(done.status, 200);
  assert.deepEqual(done.json, { onboarding: { status: 'done', first_steps: 'show' } });

  // Log do servidor nunca registra o token em claro
  assert.equal(api.log().includes(token), false, 'token do convite nunca vai ao log');
});
