import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import Database from 'better-sqlite3';
import express from 'express';
import { initAuthSchema } from './praxisAuth.js';
import { ensureOAuthTables } from './lib/oauth/schema.js';
import { hashToken } from './lib/oauth/tokens.js';
import { computeS256Challenge } from './lib/oauth/pkce.js';
import { registerDcrClient } from './lib/oauth/store.js';
import { createOAuthRouter } from './routes/oauth.js';

const ORIGIN = 'https://dopraxis.vercel.app';
const RESOURCE = `${ORIGIN}/api/mcp`;
const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const CHALLENGE = computeS256Challenge(VERIFIER);

function withEnv(t, entries) {
  const prev = {};
  for (const [key, value] of Object.entries(entries)) {
    prev[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

function setupDb(t) {
  const db = new Database(':memory:');
  t.after(() => db.close());
  initAuthSchema(db);
  ensureOAuthTables(db);
  db.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('owner-1', 'jota', 'h1', 'João Victor', 1, 0);
  db.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('member-1', 'maria', 'h2', 'Maria', 0, 0);
  db.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('demo-1', 'visita-1234', 'h3', 'Visitante', 0, 1);
  return db;
}

async function startAuthApp(t, { controlDb, now, fetchCimd } = {}) {
  const app = express();
  app.use(express.json());
  // Simula middleware de auth da aplicação usando cabeçalho x-test-auth para testes de unidade
  app.use((req, _res, next) => {
    const mode = req.headers['x-test-auth'];
    if (mode === 'api_key') {
      req.praxisAuth = { type: 'api_key', user: { username: 'automation', legacy_owner: true, is_demo: false } };
    } else if (typeof mode === 'string' && mode.startsWith('session:')) {
      const userId = mode.slice('session:'.length);
      const user = controlDb.prepare(
        'SELECT id, username, display_name, legacy_owner, is_demo FROM praxis_users WHERE id = ?',
      ).get(userId);
      if (user) {
        req.praxisAuth = {
          type: 'session',
          user: { ...user, legacy_owner: Boolean(user.legacy_owner), is_demo: Boolean(user.is_demo) },
        };
      }
    }
    next();
  });
  app.use('/api/oauth', createOAuthRouter({ controlDb, now, fetchCimd }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();
  return `http://127.0.0.1:${port}`;
}

test('A4 authorize: valida cliente e retorno antes de redirecionar; erros depois vão no retorno com state; aplica limite', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN, PRAXIS_MCP_ACCOUNTS: 'all' });
  const db = setupDb(t);
  let nowMs = Date.parse('2026-12-11T18:00:00.000Z');
  const base = await startAuthApp(t, { controlDb: db, now: () => nowMs });

  const { client } = registerDcrClient(db, {
    client_name: 'ChatGPT Teste',
    redirect_uris: ['https://chatgpt.com/cb', 'http://127.0.0.1/cb'],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs });

  // 1. Erro ANTES de validar cliente/retorno -> página de erro 400, NUNCA redireciona
  const badClient = await fetch(
    `${base}/api/oauth/authorize?response_type=code&client_id=desconhecido&redirect_uri=https://evil.com/cb&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=s1`,
    { redirect: 'manual' },
  );
  assert.equal(badClient.status, 400);
  assert.equal(badClient.headers.get('location'), null);
  assert.equal(badClient.headers.get('cache-control'), 'no-store');
  assert.match(badClient.headers.get('content-security-policy') || '', /default-src 'none'/);
  assert.match(badClient.headers.get('content-type') || '', /text\/html/);

  const badRedirect = await fetch(
    `${base}/api/oauth/authorize?response_type=code&client_id=${encodeURIComponent(client.client_id)}&redirect_uri=https://chatgpt.com/outro&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=s1`,
    { redirect: 'manual' },
  );
  assert.equal(badRedirect.status, 400);
  assert.equal(badRedirect.headers.get('location'), null);

  // response_type diferente de code -> unsupported_response_type no retorno
  const badRespType = await fetch(
    `${base}/api/oauth/authorize?response_type=token&client_id=${encodeURIComponent(client.client_id)}&redirect_uri=${encodeURIComponent('https://chatgpt.com/cb')}&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=st_rt`,
    { redirect: 'manual' },
  );
  assert.equal(badRespType.status, 302);
  const rtLoc = new URL(badRespType.headers.get('location'));
  assert.equal(rtLoc.searchParams.get('error'), 'unsupported_response_type');
  assert.equal(rtLoc.searchParams.get('state'), 'st_rt');

  // 2. Erro DEPOIS de validar cliente e retorno -> 302 no retorno com state
  // resource diferente -> invalid_target
  const badTarget = await fetch(
    `${base}/api/oauth/authorize?response_type=code&client_id=${encodeURIComponent(client.client_id)}&redirect_uri=${encodeURIComponent('https://chatgpt.com/cb')}&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=st_target&resource=https://outro.exemplo/api/mcp`,
    { redirect: 'manual' },
  );
  assert.equal(badTarget.status, 302);
  assert.equal(badTarget.headers.get('cache-control'), 'no-store');
  const targetLoc = new URL(badTarget.headers.get('location'));
  assert.equal(targetLoc.origin + targetLoc.pathname, 'https://chatgpt.com/cb');
  assert.equal(targetLoc.searchParams.get('error'), 'invalid_target');
  assert.equal(targetLoc.searchParams.get('state'), 'st_target');

  // PKCE plain recusado
  const plainPkce = await fetch(
    `${base}/api/oauth/authorize?response_type=code&client_id=${encodeURIComponent(client.client_id)}&redirect_uri=${encodeURIComponent('https://chatgpt.com/cb')}&code_challenge=${CHALLENGE}&code_challenge_method=plain&state=st_pkce`,
    { redirect: 'manual' },
  );
  assert.equal(plainPkce.status, 302);
  const pkceLoc = new URL(plainPkce.headers.get('location'));
  assert.equal(pkceLoc.searchParams.get('error'), 'invalid_request');
  assert.equal(pkceLoc.searchParams.get('state'), 'st_pkce');

  // scope fora de SCOPES_SUPPORTED -> invalid_scope
  const badScope = await fetch(
    `${base}/api/oauth/authorize?response_type=code&client_id=${encodeURIComponent(client.client_id)}&redirect_uri=${encodeURIComponent('https://chatgpt.com/cb')}&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=st_scope&scope=routine:read%20admin:all`,
    { redirect: 'manual' },
  );
  assert.equal(badScope.status, 302);
  const scopeLoc = new URL(badScope.headers.get('location'));
  assert.equal(scopeLoc.searchParams.get('error'), 'invalid_scope');
  assert.equal(scopeLoc.searchParams.get('state'), 'st_scope');

  // 3. Sucesso (inclusive loopback com porta dinâmica): grava pedido de 10 min e redireciona para /conectar-ia/autorizar?pedido=<id>
  const okRes = await fetch(
    `${base}/api/oauth/authorize?response_type=code&client_id=${encodeURIComponent(client.client_id)}&redirect_uri=${encodeURIComponent('http://127.0.0.1:54321/cb')}&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=st_ok&scope=routine:read%20offline_access`,
    { redirect: 'manual' },
  );
  assert.equal(okRes.status, 302);
  assert.equal(okRes.headers.get('cache-control'), 'no-store');
  const loc = okRes.headers.get('location');
  assert.match(loc, /^\/conectar-ia\/autorizar\?pedido=[A-Za-z0-9_-]+$/);
  const pedidoId = new URL(loc, ORIGIN).searchParams.get('pedido');
  const reqRow = db.prepare('SELECT * FROM praxis_oauth_requests WHERE id = ?').get(pedidoId);
  assert.ok(reqRow);
  assert.equal(reqRow.user_id, null);
  assert.equal(reqRow.status, 'pending');
  assert.equal(reqRow.resource, RESOURCE);
  assert.equal(reqRow.redirect_uri, 'http://127.0.0.1:54321/cb');
  assert.equal(Date.parse(reqRow.expires_at) - nowMs, 10 * 60 * 1000);

  // 4. Limite de authorize: 30 por 10 min por visitante -> 31ª dá 429 com Retry-After
  for (let i = 0; i < 30; i += 1) {
    const r = await fetch(
      `${base}/api/oauth/authorize?response_type=code&client_id=${encodeURIComponent(client.client_id)}&redirect_uri=${encodeURIComponent('https://chatgpt.com/cb')}&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=lim_${i}`,
      { redirect: 'manual', headers: { 'x-vercel-forwarded-for': '203.0.113.55' } },
    );
    assert.equal(r.status, 302, `chamada ${i + 1} deveria passar`);
  }
  const limited = await fetch(
    `${base}/api/oauth/authorize?response_type=code&client_id=${encodeURIComponent(client.client_id)}&redirect_uri=${encodeURIComponent('https://chatgpt.com/cb')}&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=lim_31`,
    { redirect: 'manual', headers: { 'x-vercel-forwarded-for': '203.0.113.55' } },
  );
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('location'), null);
  assert.ok(Number(limited.headers.get('retry-after')) >= 1);
});

test('A4 requests/:id e decision: só sessão, demo/não liberada, vínculo ao 1º usuário, CSRF, escopos, expirado, usado, approve/deny', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN, PRAXIS_MCP_ACCOUNTS: 'owner' });
  const db = setupDb(t);
  let nowMs = Date.parse('2026-12-11T18:00:00.000Z');
  const base = await startAuthApp(t, { controlDb: db, now: () => nowMs });

  const { client } = registerDcrClient(db, {
    client_name: 'Claude',
    redirect_uris: ['https://claude.ai/cb'],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs });

  const createRequest = async (scopeQuery = '') => {
    const url = `${base}/api/oauth/authorize?response_type=code&client_id=${encodeURIComponent(client.client_id)}&redirect_uri=${encodeURIComponent('https://claude.ai/cb')}&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=st_dec${scopeQuery ? `&scope=${encodeURIComponent(scopeQuery)}` : ''}`;
    const r = await fetch(url, { redirect: 'manual' });
    assert.equal(r.status, 302);
    return new URL(r.headers.get('location'), ORIGIN).searchParams.get('pedido');
  };

  const req1 = await createRequest('routine:read routine:write governance:read offline_access');

  // Chave de agente -> 403 needs_session (GET e POST decision)
  const byKey = await fetch(`${base}/api/oauth/requests/${req1}`, {
    headers: { 'x-test-auth': 'api_key' },
  });
  assert.equal(byKey.status, 403);
  assert.equal(byKey.headers.get('cache-control'), 'no-store');
  assert.equal((await byKey.json()).code, 'needs_session');

  const decByKey = await fetch(`${base}/api/oauth/requests/${req1}/decision`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test-auth': 'api_key' },
    body: JSON.stringify({ approve: true, scopes: ['routine:read'] }),
  });
  assert.equal(decByKey.status, 403);
  assert.equal((await decByKey.json()).code, 'needs_session');

  // Pedido inexistente -> 404 request_not_found
  const missingReq = await fetch(`${base}/api/oauth/requests/id_que_nao_existe`, {
    headers: { 'x-test-auth': 'session:owner-1' },
  });
  assert.equal(missingReq.status, 404);
  assert.equal((await missingReq.json()).code, 'request_not_found');

  // Conta demo -> 403 demo_account
  const byDemo = await fetch(`${base}/api/oauth/requests/${req1}`, {
    headers: { 'x-test-auth': 'session:demo-1' },
  });
  assert.equal(byDemo.status, 403);
  assert.equal((await byDemo.json()).code, 'demo_account');

  // Conta fora de PRAXIS_MCP_ACCOUNTS=owner -> 403 mcp_not_enabled
  const byBlockedMember = await fetch(`${base}/api/oauth/requests/${req1}`, {
    headers: { 'x-test-auth': 'session:member-1' },
  });
  assert.equal(byBlockedMember.status, 403);
  assert.equal((await byBlockedMember.json()).code, 'mcp_not_enabled');

  // Agora libera todas as contas não-demo para testar isolamento entre contas e governance:read
  process.env.PRAXIS_MCP_ACCOUNTS = 'all';

  // Titular abre o pedido -> fica preso a owner-1, formato exato da FROZEN §3
  const getOwner = await fetch(`${base}/api/oauth/requests/${req1}`, {
    headers: { 'x-test-auth': 'session:owner-1' },
  });
  assert.equal(getOwner.status, 200);
  assert.equal(getOwner.headers.get('cache-control'), 'no-store');
  const reqBody = await getOwner.json();
  assert.deepEqual(Object.keys(reqBody).sort(), [
    'account',
    'client',
    'csrf',
    'expires_at',
    'redirect',
    'requested_scopes',
  ]);
  assert.deepEqual(reqBody.client, { name: 'Claude', client_id_host: 'claude.ai' });
  assert.deepEqual(reqBody.redirect, { kind: 'https', label: 'claude.ai' });
  assert.deepEqual(reqBody.requested_scopes, ['routine:read', 'routine:write', 'governance:read', 'offline_access']);
  assert.deepEqual(reqBody.account, { display_name: 'João Victor', is_owner: true });
  assert.ok(typeof reqBody.csrf === 'string' && reqBody.csrf.length >= 24);

  // Outro usuário tentando abrir o mesmo pedido -> 404 request_not_found
  const getOther = await fetch(`${base}/api/oauth/requests/${req1}`, {
    headers: { 'x-test-auth': 'session:member-1' },
  });
  assert.equal(getOther.status, 404);
  assert.equal((await getOther.json()).code, 'request_not_found');

  // Outro usuário tentando decidir o pedido do titular -> 404 request_not_found
  const decideOther = await fetch(`${base}/api/oauth/requests/${req1}/decision`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-test-auth': 'session:member-1',
      'x-praxis-csrf': reqBody.csrf,
    },
    body: JSON.stringify({ approve: true, scopes: ['routine:read'] }),
  });
  assert.equal(decideOther.status, 404);
  assert.equal((await decideOther.json()).code, 'request_not_found');

  // CSRF errado -> 403 csrf_invalid
  const badCsrf = await fetch(`${base}/api/oauth/requests/${req1}/decision`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-test-auth': 'session:owner-1',
      'x-praxis-csrf': 'errado',
    },
    body: JSON.stringify({ approve: true, scopes: ['routine:read'] }),
  });
  assert.equal(badCsrf.status, 403);
  assert.equal((await badCsrf.json()).code, 'csrf_invalid');

  // Escopos inválidos: vazio ou fora do pedido -> 400 invalid_scope
  for (const invalidScopes of [[], ['finance:read'], ['inexistente:read']]) {
    const r = await fetch(`${base}/api/oauth/requests/${req1}/decision`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-test-auth': 'session:owner-1',
        'x-praxis-csrf': reqBody.csrf,
      },
      body: JSON.stringify({ approve: true, scopes: invalidScopes }),
    });
    assert.equal(r.status, 400, `escopo ${JSON.stringify(invalidScopes)} deveria dar 400`);
    assert.equal((await r.json()).code, 'invalid_scope');
  }

  // Aprovação válida pelo titular (com governance:read permitido)
  const approved = await fetch(`${base}/api/oauth/requests/${req1}/decision`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-test-auth': 'session:owner-1',
      'x-praxis-csrf': reqBody.csrf,
    },
    body: JSON.stringify({ approve: true, scopes: ['routine:read', 'governance:read', 'offline_access'] }),
  });
  assert.equal(approved.status, 200);
  assert.equal(approved.headers.get('cache-control'), 'no-store');
  const approvedBody = await approved.json();
  const redirectUrl = new URL(approvedBody.redirect);
  const code = redirectUrl.searchParams.get('code');
  assert.ok(code && code.length >= 32);
  assert.equal(redirectUrl.searchParams.get('state'), 'st_dec');

  // Código guardado só como hash (5 min) e concessão salva em praxis_oauth_grants
  const codeRow = db.prepare('SELECT * FROM praxis_oauth_codes WHERE code_hash = ?').get(hashToken(code));
  assert.ok(codeRow);
  assert.equal(codeRow.user_id, 'owner-1');
  assert.equal(codeRow.scope, 'routine:read governance:read offline_access');
  assert.equal(Date.parse(codeRow.expires_at) - nowMs, 5 * 60 * 1000);
  assert.equal(codeRow.used_at, null);
  const grantRow = db.prepare('SELECT * FROM praxis_oauth_grants WHERE user_id = ? AND client_id = ?')
    .get('owner-1', client.client_id);
  assert.ok(grantRow);
  assert.equal(grantRow.scope, 'routine:read governance:read offline_access');

  // Reabrir ou decidir de novo pedido já usado -> 409 request_used
  const getUsed = await fetch(`${base}/api/oauth/requests/${req1}`, {
    headers: { 'x-test-auth': 'session:owner-1' },
  });
  assert.equal(getUsed.status, 409);
  assert.equal((await getUsed.json()).code, 'request_used');

  const decideAgain = await fetch(`${base}/api/oauth/requests/${req1}/decision`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-test-auth': 'session:owner-1',
      'x-praxis-csrf': reqBody.csrf,
    },
    body: JSON.stringify({ approve: false }),
  });
  assert.equal(decideAgain.status, 409);
  assert.equal((await decideAgain.json()).code, 'request_used');

  // Pedido sem scope (requested_scopes: null) aberto por não-titular: governance:read dá 400 invalid_scope; approve:false devolve access_denied
  const req2 = await createRequest('');
  const getMember = await fetch(`${base}/api/oauth/requests/${req2}`, {
    headers: { 'x-test-auth': 'session:member-1' },
  });
  assert.equal(getMember.status, 200);
  const req2Body = await getMember.json();
  assert.equal(req2Body.requested_scopes, null);
  assert.deepEqual(req2Body.account, { display_name: 'Maria', is_owner: false });

  const govMember = await fetch(`${base}/api/oauth/requests/${req2}/decision`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-test-auth': 'session:member-1',
      'x-praxis-csrf': req2Body.csrf,
    },
    body: JSON.stringify({ approve: true, scopes: ['routine:read', 'governance:read'] }),
  });
  assert.equal(govMember.status, 400);
  assert.equal((await govMember.json()).code, 'invalid_scope');

  const denied = await fetch(`${base}/api/oauth/requests/${req2}/decision`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-test-auth': 'session:member-1',
      'x-praxis-csrf': req2Body.csrf,
    },
    body: JSON.stringify({ approve: false }),
  });
  assert.equal(denied.status, 200);
  const denyUrl = new URL((await denied.json()).redirect);
  assert.equal(denyUrl.searchParams.get('error'), 'access_denied');
  assert.equal(denyUrl.searchParams.get('state'), 'st_dec');

  // Pedido vencido (10 min + 1 s) -> 410 request_expired no GET e no POST
  const req3 = await createRequest('routine:read');
  const getBeforeExp = await fetch(`${base}/api/oauth/requests/${req3}`, {
    headers: { 'x-test-auth': 'session:owner-1' },
  });
  const req3Body = await getBeforeExp.json();
  nowMs += 10 * 60 * 1000 + 1000;

  const getExp = await fetch(`${base}/api/oauth/requests/${req3}`, {
    headers: { 'x-test-auth': 'session:owner-1' },
  });
  assert.equal(getExp.status, 410);
  assert.equal((await getExp.json()).code, 'request_expired');

  const decExp = await fetch(`${base}/api/oauth/requests/${req3}/decision`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-test-auth': 'session:owner-1',
      'x-praxis-csrf': req3Body.csrf,
    },
    body: JSON.stringify({ approve: true, scopes: ['routine:read'] }),
  });
  assert.equal(decExp.status, 410);
  assert.equal((await decExp.json()).code, 'request_expired');
});
