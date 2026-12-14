/**
 * Termos no servidor (FROZEN 1.2, 5.6, 5.7, 5.8 e 12.10).
 * - terms no topo de me, login, firebase e aceite de convite; titular e demo nunca precisam aceitar.
 * - Conta normal com versão velha recebe 403 terms_required em /api/* e no MCP, exceto /api/auth/*,
 *   /api/export e DELETE /api/auth/account.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import express from 'express';
import { initAuthSchema } from './praxisAuth.js';
import { ensureOAuthTables } from './lib/oauth/schema.js';
import { issueTokenPair } from './lib/oauth/tokens.js';
import { createMcpRouter } from './routes/mcp.js';
import { TERMS_VERSION, termsStatus } from './lib/legal.js';
import { buildAccountApp, PASSWORDS, API_KEY } from './test-support/accountApp.mjs';
import { startTestServer } from './test-support/helpers.mjs';

const ACCEPT = { version: TERMS_VERSION };
const setTerms = (app, userId, version) => app.controlDb.prepare('UPDATE praxis_users SET terms_version = ?, terms_accepted_at = ? WHERE id = ?')
  .run(version, version ? '2026-01-01T00:00:00.000Z' : null, userId);

test('termsStatus: titular e demo isentos; conta normal precisa da versão vigente', () => {
  assert.equal(TERMS_VERSION, '2026-12-14-rascunho');
  assert.deepEqual(termsStatus({ legacy_owner: true }), { required_version: TERMS_VERSION, accepted_version: null, accepted_at: null, needs_acceptance: false });
  assert.equal(termsStatus({ is_demo: true }).needs_acceptance, false);
  assert.equal(termsStatus({ terms_version: 'velha', terms_accepted_at: 'x' }).needs_acceptance, true);
  assert.deepEqual(termsStatus({ terms_version: TERMS_VERSION, terms_accepted_at: '2026-12-14T00:00:00.000Z' }), {
    required_version: TERMS_VERSION, accepted_version: TERMS_VERSION, accepted_at: '2026-12-14T00:00:00.000Z', needs_acceptance: false,
  });
});

test('GET /api/auth/me e POST /api/auth/login trazem terms no topo, ao lado de user', async (t) => {
  const app = await buildAccountApp(t);
  setTerms(app, 'u-beta', null);
  const me = await app.call('GET', '/api/auth/me', { cookie: app.cookieFor('u-beta') });
  assert.equal(me.status, 200);
  assert.deepEqual(me.json.terms, { required_version: TERMS_VERSION, accepted_version: null, accepted_at: null, needs_acceptance: true });
  assert.equal(me.json.user.terms, undefined, 'terms só no topo');
  const owner = await app.call('GET', '/api/auth/me', { cookie: app.cookieFor('u-owner') });
  assert.equal(owner.json.terms.needs_acceptance, false);
  const demo = await app.call('GET', '/api/auth/me', { cookie: app.cookieFor('u-demo') });
  assert.equal(demo.json.terms.needs_acceptance, false);
  const login = await app.call('POST', '/api/auth/login', { body: { username: 'bia', password: PASSWORDS.beta } });
  assert.equal(login.status, 200);
  assert.equal(login.json.terms.needs_acceptance, true);
});

test('versão velha: 403 terms_required em /api/tasks; 200 em /api/export e /api/auth/*; aceitar libera', async (t) => {
  const app = await buildAccountApp(t);
  setTerms(app, 'u-beta', '2020-01-01-velha');
  const cookie = app.cookieFor('u-beta');
  const blocked = await app.call('GET', '/api/tasks', { cookie });
  assert.deepEqual([blocked.status, blocked.json.code], [403, 'terms_required']);
  assert.equal((await app.call('GET', '/api/export', { cookie })).status, 200);
  assert.equal((await app.call('GET', '/api/auth/me', { cookie })).status, 200);
  assert.equal((await app.call('GET', '/api/auth/identities', { cookie })).status, 200);

  const mismatch = await app.call('POST', '/api/auth/terms', { cookie, body: { version: '2020-01-01-velha' } });
  assert.deepEqual([mismatch.status, mismatch.json.code], [400, 'terms_version_mismatch']);
  const accepted = await app.call('POST', '/api/auth/terms', { cookie, body: { version: TERMS_VERSION } });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.json.terms.accepted_version, TERMS_VERSION);
  assert.equal(accepted.json.terms.needs_acceptance, false);
  assert.ok(Date.parse(accepted.json.terms.accepted_at) > Date.parse('2026-01-01T00:00:00.000Z'));
  assert.equal((await app.call('GET', '/api/tasks', { cookie })).status, 200);
});

test('titular, demo e chave dos agentes nunca caem no portão dos termos', async (t) => {
  const app = await buildAccountApp(t);
  assert.equal((await app.call('GET', '/api/tasks', { cookie: app.cookieFor('u-owner') })).status, 200);
  assert.equal((await app.call('GET', '/api/tasks', { cookie: app.cookieFor('u-demo') })).status, 200);
  assert.equal((await app.call('GET', '/api/tasks', { key: API_KEY })).status, 200);
});

test('POST /api/auth/terms: sem sessão 401, chave dos agentes 403 needs_session, demo 403 demo_account', async (t) => {
  const app = await buildAccountApp(t);
  assert.equal((await app.call('POST', '/api/auth/terms', { body: ACCEPT })).status, 401);
  const key = await app.call('POST', '/api/auth/terms', { key: API_KEY, body: ACCEPT });
  assert.deepEqual([key.status, key.json.code], [403, 'needs_session']);
  const demo = await app.call('POST', '/api/auth/terms', { cookie: app.cookieFor('u-demo'), body: ACCEPT });
  assert.deepEqual([demo.status, demo.json.code], [403, 'demo_account']);
});

test('aceite de convite por senha exige accept_terms vigente e grava a versão na mesma transação', async (t) => {
  const app = await buildAccountApp(t);
  const invite = await app.newInvite('Carla');
  const body = { display_name: 'Carla', username: 'carla.teste', password: 'senha-da-carla-123' };
  for (const accept of [undefined, { version: 'outra' }, 'sim']) {
    const res = await app.call('POST', `/api/auth/invite/${invite}/accept`, { body: { ...body, accept_terms: accept } });
    assert.deepEqual([res.status, res.json.code], [400, 'terms_required']);
  }
  assert.equal(app.controlDb.prepare("SELECT count(*) FROM praxis_users WHERE username = 'carla.teste'").pluck().get(), 0);
  const ok = await app.call('POST', `/api/auth/invite/${invite}/accept`, { body: { ...body, accept_terms: ACCEPT } });
  assert.equal(ok.status, 201, JSON.stringify(ok.json));
  assert.equal(ok.json.terms.accepted_version, TERMS_VERSION);
  assert.equal(ok.json.terms.needs_acceptance, false);
  const row = app.controlDb.prepare("SELECT terms_version, terms_accepted_at, password_login FROM praxis_users WHERE username = 'carla.teste'").get();
  assert.equal(row.terms_version, TERMS_VERSION);
  assert.ok(row.terms_accepted_at);
  assert.equal(row.password_login, 1);
  assert.equal((await app.call('GET', '/api/tasks', { cookie: ok.cookie })).status, 200);
});

test('MCP: conta com versão velha recebe 403 terms_required; com a vigente, passa', async (t) => {
  const previous = {};
  for (const [k, v] of Object.entries({ PRAXIS_MCP: '1', PRAXIS_MCP_ACCOUNTS: 'all', PRAXIS_PUBLIC_ORIGIN: 'https://dopraxis.vercel.app' })) {
    previous[k] = process.env[k];
    process.env[k] = v;
  }
  t.after(() => { for (const [k, v] of Object.entries(previous)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  const controlDb = new Database(':memory:');
  initAuthSchema(controlDb);
  ensureOAuthTables(controlDb);
  controlDb.prepare("INSERT INTO praxis_users (id, username, password_hash, terms_version) VALUES ('maria', 'maria', 'x', 'velha')").run();
  const app = express();
  app.use(express.json());
  app.use('/api/mcp', createMcpRouter({ controlDb, tenant: null, services: {}, handlePost: (_req, res) => res.json({ ok: true }) }));
  const server = await startTestServer(app);
  t.after(async () => { await server.close(); controlDb.close(); });
  const { access_token: token } = issueTokenPair(controlDb, { userId: 'maria', clientId: 'https://ia.exemplo/client.json', scope: 'routine:read', resource: 'https://dopraxis.vercel.app/api/mcp' });
  const post = () => fetch(server.base + '/api/mcp', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  const blocked = await post();
  assert.equal(blocked.status, 403);
  assert.equal((await blocked.json()).code, 'terms_required');
  controlDb.prepare("UPDATE praxis_users SET terms_version = ? WHERE id = 'maria'").run(TERMS_VERSION);
  assert.equal((await post()).status, 200);
});
