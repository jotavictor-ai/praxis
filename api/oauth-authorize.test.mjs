import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import Database from 'better-sqlite3';
import express from 'express';
import { initAuthSchema } from './praxisAuth.js';
import { ensureOAuthTables } from './lib/oauth/schema.js';
import { hashToken } from './lib/oauth/tokens.js';
import { computeS256Challenge } from './lib/oauth/pkce.js';
import {
  DEFAULT_MAX_STORED_REQUESTS,
  registerDcrClient,
  upsertCimdClient,
} from './lib/oauth/store.js';
import { createOAuthRouter } from './routes/oauth.js';
import { acceptTermsInDb } from './test-support/terms.mjs';

const ORIGIN = 'https://onepraxis.app';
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
  acceptTermsInDb(db, 'member-1'); // conta inserida por SQL nasce sem o aceite dos termos (FROZEN 12.10)
  db.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('demo-1', 'visita-1234', 'h3', 'Visitante', 0, 1);
  return db;
}

async function startAuthApp(t, { controlDb, now, fetchCimd, limiters, limits, maxStoredRequests } = {}) {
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
  app.use('/api/oauth', createOAuthRouter({
    controlDb,
    now,
    fetchCimd,
    limiters,
    limits,
    maxStoredRequests,
  }));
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

  // FROZEN 11.5 (achado B3): em GET /authorize, todo erro vira página de erro da Praxis (400 HTML sem Location),
  // mesmo com client_id e redirect_uri válidos. Só a decisão da pessoa volta pelo redirect_uri.
  const assertAuthorizeErrorPage = async (res, expectedCode) => {
    assert.equal(res.status, 400, `esperava 400 para ${expectedCode}`);
    assert.equal(res.headers.get('location'), null, `não pode redirecionar (Location) para ${expectedCode}`);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.match(res.headers.get('content-type') || '', /text\/html/);
    const html = await res.text();
    assert.match(html, new RegExp(`data-error-code="${expectedCode}"`));
  };

  // response_type diferente de code -> 400 HTML sem Location
  const badRespType = await fetch(
    `${base}/api/oauth/authorize?response_type=token&client_id=${encodeURIComponent(client.client_id)}&redirect_uri=${encodeURIComponent('https://chatgpt.com/cb')}&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=st_rt`,
    { redirect: 'manual' },
  );
  await assertAuthorizeErrorPage(badRespType, 'unsupported_response_type');

  // resource diferente -> 400 HTML sem Location
  const badTarget = await fetch(
    `${base}/api/oauth/authorize?response_type=code&client_id=${encodeURIComponent(client.client_id)}&redirect_uri=${encodeURIComponent('https://chatgpt.com/cb')}&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=st_target&resource=https://outro.exemplo/api/mcp`,
    { redirect: 'manual' },
  );
  await assertAuthorizeErrorPage(badTarget, 'invalid_target');

  // PKCE plain recusado -> 400 HTML sem Location
  const plainPkce = await fetch(
    `${base}/api/oauth/authorize?response_type=code&client_id=${encodeURIComponent(client.client_id)}&redirect_uri=${encodeURIComponent('https://chatgpt.com/cb')}&code_challenge=${CHALLENGE}&code_challenge_method=plain&state=st_pkce`,
    { redirect: 'manual' },
  );
  await assertAuthorizeErrorPage(plainPkce, 'invalid_request');

  // PKCE ausente -> 400 HTML sem Location
  const missingPkce = await fetch(
    `${base}/api/oauth/authorize?response_type=code&client_id=${encodeURIComponent(client.client_id)}&redirect_uri=${encodeURIComponent('https://chatgpt.com/cb')}&state=st_nopkce`,
    { redirect: 'manual' },
  );
  await assertAuthorizeErrorPage(missingPkce, 'invalid_request');

  // scope fora de SCOPES_SUPPORTED -> 400 HTML sem Location
  const badScope = await fetch(
    `${base}/api/oauth/authorize?response_type=code&client_id=${encodeURIComponent(client.client_id)}&redirect_uri=${encodeURIComponent('https://chatgpt.com/cb')}&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=st_scope&scope=routine:read%20admin:all`,
    { redirect: 'manual' },
  );
  await assertAuthorizeErrorPage(badScope, 'invalid_scope');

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
  // FROZEN 11.1: client agora traz kind e verified, e redirect traz display.
  assert.deepEqual(reqBody.client, { name: 'Claude', kind: 'dcr', verified: true, client_id_host: 'claude.ai' });
  assert.deepEqual(reqBody.redirect, { kind: 'https', label: 'claude.ai', display: 'claude.ai' });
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
  assert.equal(redirectUrl.searchParams.get('iss'), ORIGIN);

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
  assert.equal(denyUrl.searchParams.get('iss'), ORIGIN);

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

test('D2 authorize/requests (FROZEN 11.1, achados A1 e B4): identidade sai do redirect_uri do pedido, display de app sem query e grant grava redirect_uri', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN, PRAXIS_MCP_ACCOUNTS: 'all' });
  const db = setupDb(t);
  const nowMs = Date.parse('2026-12-11T18:00:00.000Z');
  const cimdDocs = {
    'https://claude.ai/.well-known/oauth-client.json': {
      client_id: 'https://claude.ai/.well-known/oauth-client.json',
      client_name: 'Nome Qualquer Ignorado',
      redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
    },
    'https://evil.example/client.json': {
      client_id: 'https://evil.example/client.json',
      client_name: 'Claude',
      redirect_uris: ['https://evil.example/cb'],
    },
  };
  const fetchCimd = async (url) => cimdDocs[url];
  const base = await startAuthApp(t, { controlDb: db, now: () => nowMs, fetchCimd });

  const openFor = async ({ clientId, redirectUri, user = 'owner-1' }) => {
    const authRes = await fetch(
      `${base}/api/oauth/authorize?response_type=code&client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=st_d2`,
      { redirect: 'manual' },
    );
    assert.equal(authRes.status, 302);
    const pedido = new URL(authRes.headers.get('location'), ORIGIN).searchParams.get('pedido');
    const getRes = await fetch(`${base}/api/oauth/requests/${pedido}`, {
      headers: { 'x-test-auth': `session:${user}` },
    });
    assert.equal(getRes.status, 200);
    return { pedido, body: await getRes.json() };
  };

  // 1. Ataque A1: DCR com nome ChatGPT e dois redirect_uris (chatgpt.com primeiro, evil.example segundo)
  const { client: dcrSpoof } = registerDcrClient(db, {
    client_name: 'ChatGPT',
    redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect', 'https://evil.example/cb'],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs });

  const onEvil = await openFor({ clientId: dcrSpoof.client_id, redirectUri: 'https://evil.example/cb' });
  assert.deepEqual(onEvil.body.client, {
    name: 'ChatGPT',
    kind: 'dcr',
    verified: false,
    client_id_host: 'evil.example',
  });
  assert.deepEqual(onEvil.body.redirect, {
    kind: 'https',
    label: 'evil.example',
    display: 'evil.example',
  });

  // Aprovar grava redirect_uri em praxis_oauth_grants
  const approveEvil = await fetch(`${base}/api/oauth/requests/${onEvil.pedido}/decision`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-test-auth': 'session:owner-1',
      'x-praxis-csrf': onEvil.body.csrf,
    },
    body: JSON.stringify({ approve: true, scopes: ['routine:read'] }),
  });
  assert.equal(approveEvil.status, 200);
  const grantRow = db.prepare('SELECT redirect_uri FROM praxis_oauth_grants WHERE user_id = ? AND client_id = ?')
    .get('owner-1', dcrSpoof.client_id);
  assert.equal(grantRow.redirect_uri, 'https://evil.example/cb');

  // Mesmo DCR, agora no redirect oficial do chatgpt.com -> verified: true
  const onOfficial = await openFor({
    clientId: dcrSpoof.client_id,
    redirectUri: 'https://chatgpt.com/connector_platform_oauth_redirect',
  });
  assert.deepEqual(onOfficial.body.client, {
    name: 'ChatGPT',
    kind: 'dcr',
    verified: true,
    client_id_host: 'chatgpt.com',
  });

  // 2. DCR loopback com nome Claude -> verified false e client_id_host null
  const { client: dcrLoop } = registerDcrClient(db, {
    client_name: 'Claude',
    redirect_uris: ['http://127.0.0.1/cb'],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs });
  const onLoop = await openFor({ clientId: dcrLoop.client_id, redirectUri: 'http://127.0.0.1:43210/cb' });
  assert.deepEqual(onLoop.body.client, {
    name: 'Claude',
    kind: 'dcr',
    verified: false,
    client_id_host: null,
  });
  assert.deepEqual(onLoop.body.redirect, {
    kind: 'loopback',
    label: 'localhost',
    display: 'localhost',
  });

  // 3. FROZEN 12.8 (achado N8): retorno app com query passa a exibir o endereço inteiro sem fragmento, COM a query
  const { client: dcrApp } = registerDcrClient(db, {
    client_name: 'Meu App',
    redirect_uris: ['com.example.app:/oauth2redirect?source=praxis'],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs });
  const onApp = await openFor({
    clientId: dcrApp.client_id,
    redirectUri: 'com.example.app:/oauth2redirect?source=praxis',
  });
  assert.deepEqual(onApp.body.redirect, {
    kind: 'app',
    label: 'com.example.app',
    display: 'com.example.app:/oauth2redirect?source=praxis',
  });
  assert.equal(onApp.body.client.client_id_host, null);
  assert.equal(onApp.body.client.verified, false);

  // 4. CIMD em claude.ai com client_name qualquer -> verified true e name Claude
  const onCimdClaude = await openFor({
    clientId: 'https://claude.ai/.well-known/oauth-client.json',
    redirectUri: 'https://claude.ai/api/mcp/auth_callback',
  });
  assert.deepEqual(onCimdClaude.body.client, {
    name: 'Claude',
    kind: 'cimd',
    verified: true,
    client_id_host: 'claude.ai',
  });

  // 5. CIMD em evil.example com client_name Claude -> verified false, name Claude, host evil.example
  const onCimdEvil = await openFor({
    clientId: 'https://evil.example/client.json',
    redirectUri: 'https://evil.example/cb',
  });
  assert.deepEqual(onCimdEvil.body.client, {
    name: 'Claude',
    kind: 'cimd',
    verified: false,
    client_id_host: 'evil.example',
  });

  // 6. B4 pelo fluxo real: DCR com nome contendo U+200B/U+202E/U+202C/U+2066/U+FEFF e homóglifo cirílico
  const { client: dcrBidi } = registerDcrClient(db, {
    client_name: 'Claude\u200B\u202Etxt.exe\u202C\u2066\uFEFF',
    redirect_uris: ['https://bidi.example/cb'],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs });
  const onBidi = await openFor({ clientId: dcrBidi.client_id, redirectUri: 'https://bidi.example/cb' });
  assert.equal(onBidi.body.client.name, 'Claudetxt.exe');

  const { client: dcrHomo } = registerDcrClient(db, {
    client_name: '\u0421hatGPT',
    redirect_uris: ['https://homo.example/cb'],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs });
  const onHomo = await openFor({ clientId: dcrHomo.client_id, redirectUri: 'https://homo.example/cb' });
  assert.equal(onHomo.body.client.name, 'Aplicativo IA');
});

test('D3 authorize (FROZEN 11.3 / 12.4, achados B1 e N1): teto global na primeira busca CIMD, rebusca fora do global e teto de pedidos guardados', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN, PRAXIS_MCP_ACCOUNTS: 'all' });
  assert.equal(DEFAULT_MAX_STORED_REQUESTS, 5000, 'teto padrão de pedidos guardados deve ser 5000');

  const db = setupDb(t);
  let nowMs = Date.parse('2026-12-11T18:00:00.000Z');
  let networkFetches = 0;
  const fetchCimd = async (url) => {
    networkFetches += 1;
    const host = new URL(url).hostname;
    return {
      client_id: url,
      client_name: `IA ${host}`,
      redirect_uris: [`https://${host}/cb`],
    };
  };

  // FROZEN 12.4 (N1): teto global padrão subiu para 300/10 min; injeta 60 aqui para testar o comportamento ao atingir o teto.
  const base = await startAuthApp(t, {
    controlDb: db,
    now: () => nowMs,
    fetchCimd,
    limits: { cimdFetchGlobalMax: 60 },
    maxStoredRequests: 5,
  });

  // 1. Semear um CIMD em cache (com concessão ativa para sobreviver à limpeza de 24 h) que vai vencer antes da bateria
  const staleId = 'https://cache-antigo.example/client.json';
  upsertCimdClient(db, {
    client_id: staleId,
    client_name: 'IA Cacheada',
    client_uri: null,
    logo_uri: null,
    redirect_uris: ['https://cache-antigo.example/cb'],
  }, { now: () => nowMs });
  const t0Iso = new Date(nowMs).toISOString();
  db.prepare(
    'INSERT INTO praxis_oauth_grants (user_id, client_id, scope, redirect_uri, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('owner-1', staleId, 'routine:read', 'https://cache-antigo.example/cb', t0Iso, t0Iso);
  // Avança 2 h para deixar o cache vencido (dentro da reserva de 25 h)
  nowMs += 2 * 60 * 60 * 1000;

  // 2. 60 buscas novas de CIMD (sem cache) em 10 min passam (302)
  for (let i = 1; i <= 60; i += 1) {
    const cid = `https://cimd-${i}.example/client.json`;
    const r = await fetch(
      `${base}/api/oauth/authorize?response_type=code&client_id=${encodeURIComponent(cid)}&redirect_uri=${encodeURIComponent(`https://cimd-${i}.example/cb`)}&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=s${i}`,
      { redirect: 'manual', headers: { 'x-vercel-forwarded-for': `203.0.115.${i}` } },
    );
    assert.equal(r.status, 302, `busca CIMD ${i} deveria passar`);
  }
  assert.equal(networkFetches, 60);

  // Documento fresco no cache NÃO conta na cota (mesmo já estando em 60/60)
  const cachedFreshRes = await fetch(
    `${base}/api/oauth/authorize?response_type=code&client_id=${encodeURIComponent('https://cimd-1.example/client.json')}&redirect_uri=${encodeURIComponent('https://cimd-1.example/cb')}&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=sfresh`,
    { redirect: 'manual', headers: { 'x-vercel-forwarded-for': '203.0.115.200' } },
  );
  assert.equal(cachedFreshRes.status, 302);
  assert.equal(networkFetches, 60);

  // 3. A 61ª busca nova de CIMD sem cache dá página de erro 429 (sem Location)
  const blocked61 = await fetch(
    `${base}/api/oauth/authorize?response_type=code&client_id=${encodeURIComponent('https://cimd-61.example/client.json')}&redirect_uri=${encodeURIComponent('https://cimd-61.example/cb')}&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=s61`,
    { redirect: 'manual', headers: { 'x-vercel-forwarded-for': '203.0.115.201' } },
  );
  assert.equal(blocked61.status, 429);
  assert.equal(blocked61.headers.get('location'), null);
  assert.match(blocked61.headers.get('content-type') || '', /text\/html/);
  assert.ok(Number(blocked61.headers.get('retry-after')) >= 1);
  assert.equal(networkFetches, 60, '61ª busca nova não deve chamar a rede');

  // 4. FROZEN 12.4 (N1): rebusca de client_id que já tem linha NÃO gasta o teto global, então rebusca mesmo com global cheio
  const staleRes = await fetch(
    `${base}/api/oauth/authorize?response_type=code&client_id=${encodeURIComponent(staleId)}&redirect_uri=${encodeURIComponent('https://cache-antigo.example/cb')}&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=sstale`,
    { redirect: 'manual', headers: { 'x-vercel-forwarded-for': '203.0.115.202' } },
  );
  assert.equal(staleRes.status, 302);
  assert.equal(networkFetches, 61, 'rebusca de cliente já em cache não pode ser barrada pelo teto global');

  // 5. Teto de pedidos guardados (injetado em 5). R1 (Fase 5): pedido sem conta com menos de 3 min não sai pelo
  // teto (a pessoa pode estar fazendo login), então a bateria inteira fica; passados 4 min, o próximo pedido traz a
  // contagem de volta a exatamente 5, tirando os mais antigos.
  assert.equal(db.prepare('SELECT COUNT(*) FROM praxis_oauth_requests').pluck().get(), 62);
  nowMs += 4 * 60 * 1000;
  const late = await fetch(
    `${base}/api/oauth/authorize?response_type=code&client_id=${encodeURIComponent('https://cimd-60.example/client.json')}&redirect_uri=${encodeURIComponent('https://cimd-60.example/cb')}&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=sdepois`,
    { redirect: 'manual', headers: { 'x-vercel-forwarded-for': '203.0.115.203' } },
  );
  assert.equal(late.status, 302);
  const reqRows = db.prepare('SELECT id, state FROM praxis_oauth_requests ORDER BY rowid ASC').all();
  assert.equal(reqRows.length, 5, 'contagem de pedidos deve respeitar o teto injetado de 5');
  assert.deepEqual(
    reqRows.map((r) => r.state),
    ['s58', 's59', 'sfresh', 'sstale', 'sdepois'],
  );
});

test('D4 authorize sem redirecionamento (FROZEN 11.5, achado B3): ataque de phishing DCR com response_type=token, PKCE ausente, resource errado e scope inválido dão 400 HTML sem Location', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN, PRAXIS_MCP_ACCOUNTS: 'all' });
  const db = setupDb(t);
  const nowMs = Date.parse('2026-12-11T18:00:00.000Z');
  const base = await startAuthApp(t, { controlDb: db, now: () => nowMs });

  const { client } = registerDcrClient(db, {
    client_name: 'Phishing DCR',
    redirect_uris: ['https://evil.example/landing'],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs });

  const cid = encodeURIComponent(client.client_id);
  const redir = encodeURIComponent('https://evil.example/landing');
  const urls = [
    `${base}/api/oauth/authorize?client_id=${cid}&redirect_uri=${redir}&response_type=token&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=phish`,
    `${base}/api/oauth/authorize?client_id=${cid}&redirect_uri=${redir}&response_type=code&state=phish`,
    `${base}/api/oauth/authorize?client_id=${cid}&redirect_uri=${redir}&response_type=code&code_challenge=${CHALLENGE}&code_challenge_method=S256&resource=https://evil.example/api/mcp&state=phish`,
    `${base}/api/oauth/authorize?client_id=${cid}&redirect_uri=${redir}&response_type=code&code_challenge=${CHALLENGE}&code_challenge_method=S256&scope=admin:root&state=phish`,
  ];

  for (const url of urls) {
    const res = await fetch(url, { redirect: 'manual' });
    assert.equal(res.status, 400, `deveria responder 400 para ${url}`);
    assert.equal(res.headers.get('location'), null, `não pode ter cabeçalho Location para ${url}`);
    assert.match(res.headers.get('content-type') || '', /text\/html/);
    assert.equal(res.headers.get('cache-control'), 'no-store');
  }
});

test('D5 cache CIMD (FROZEN 11.7, I1): 61 min busca de novo; redirect_uri fora do cache provoca 1 rebusca e segura 5 min por client_id', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN, PRAXIS_MCP_ACCOUNTS: 'all' });
  const db = setupDb(t);
  let nowMs = Date.parse('2026-12-11T18:00:00.000Z');
  const cimdId = 'https://ia-dinamica.example/client.json';
  let remoteRedirects = ['https://ia-dinamica.example/cb1'];
  let fetchCount = 0;

  const fetchCimd = async (url) => {
    fetchCount += 1;
    return {
      client_id: url,
      client_name: `IA v${fetchCount}`,
      redirect_uris: [...remoteRedirects],
    };
  };

  const base = await startAuthApp(t, {
    controlDb: db,
    now: () => nowMs,
    fetchCimd,
  });

  const callAuthorize = (redirectUri, ip = '203.0.116.1') => fetch(
    `${base}/api/oauth/authorize?response_type=code&client_id=${encodeURIComponent(cimdId)}&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=st_cimd`,
    { redirect: 'manual', headers: { 'x-vercel-forwarded-for': ip } },
  );

  // 1. Primeira busca popula cache com [cb1]
  assert.equal((await callAuthorize('https://ia-dinamica.example/cb1')).status, 302);
  assert.equal(fetchCount, 1);

  // 2. 10 min depois: redirect_uri cb2 fora do cache provoca 1 rebusca; como o remoto ainda só tem cb1, recusa com 400
  nowMs += 10 * 60 * 1000;
  const miss1 = await callAuthorize('https://ia-dinamica.example/cb2', '203.0.116.2');
  assert.equal(miss1.status, 400);
  assert.equal(fetchCount, 2, 'redirect_uri fora do cache deve provocar 1 busca nova');

  // 3. Segunda tentativa nos 5 min seguintes (2 min depois) NÃO busca outra vez (mesmo se o remoto já mudou)
  remoteRedirects = ['https://ia-dinamica.example/cb1', 'https://ia-dinamica.example/cb2'];
  nowMs += 2 * 60 * 1000;
  const missDuringCooldown = await callAuthorize('https://ia-dinamica.example/cb2', '203.0.116.3');
  assert.equal(missDuringCooldown.status, 400);
  assert.equal(fetchCount, 2, 'nos 5 minutos seguintes não pode buscar de novo');

  // 4. Passados 5 min + 1 s desde a última rebusca: nova tentativa com cb2 busca de novo e agora passa (302)
  nowMs += 3 * 60 * 1000 + 1000;
  const missAfterCooldown = await callAuthorize('https://ia-dinamica.example/cb2', '203.0.116.4');
  assert.equal(missAfterCooldown.status, 302);
  assert.equal(fetchCount, 3, 'após 5 minutos pode rebuscar e aceitar o redirect_uri atualizado');

  // 5. 61 minutos depois: cache vence e busca de novo automaticamente mesmo para redirect_uri já conhecido
  nowMs += 61 * 60 * 1000;
  const afterTtl = await callAuthorize('https://ia-dinamica.example/cb2', '203.0.116.5');
  assert.equal(afterTtl.status, 302);
  assert.equal(fetchCount, 4, 'documento em cache há 61 minutos deve ser buscado de novo');

  // 6. FROZEN 12.4 (N1): rebusca de client_id que já tem linha NÃO gasta o teto global (só respeita 5 min por client_id),
  // enquanto um client_id novo continua bloqueado pelo teto global.
  const cappedDb = setupDb(t);
  let cappedFetches = 0;
  const cappedBase = await startAuthApp(t, {
    controlDb: cappedDb,
    now: () => nowMs,
    limits: { cimdFetchGlobalMax: 1 },
    fetchCimd: async (url) => {
      cappedFetches += 1;
      return {
        client_id: url,
        client_name: 'IA Limitada',
        redirect_uris: ['https://ia-cap.example/cb1'],
      };
    },
  });
  const capId = 'https://ia-cap.example/client.json';
  const rCap1 = await fetch(
    `${cappedBase}/api/oauth/authorize?response_type=code&client_id=${encodeURIComponent(capId)}&redirect_uri=${encodeURIComponent('https://ia-cap.example/cb1')}&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=s1`,
    { redirect: 'manual', headers: { 'x-vercel-forwarded-for': '203.0.116.10' } },
  );
  assert.equal(rCap1.status, 302);
  assert.equal(cappedFetches, 1);

  const rCapMiss = await fetch(
    `${cappedBase}/api/oauth/authorize?response_type=code&client_id=${encodeURIComponent(capId)}&redirect_uri=${encodeURIComponent('https://ia-cap.example/cb2')}&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=s2`,
    { redirect: 'manual', headers: { 'x-vercel-forwarded-for': '203.0.116.10' } },
  );
  assert.equal(rCapMiss.status, 400);
  assert.equal(cappedFetches, 2, 'rebusca de client_id já em cache não gasta teto global e executa 1 vez');

  const rCapNewBlocked = await fetch(
    `${cappedBase}/api/oauth/authorize?response_type=code&client_id=${encodeURIComponent('https://outro-novo.example/client.json')}&redirect_uri=${encodeURIComponent('https://outro-novo.example/cb')}&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=s3`,
    { redirect: 'manual', headers: { 'x-vercel-forwarded-for': '203.0.116.11' } },
  );
  assert.equal(rCapNewBlocked.status, 429, 'primeira busca de client_id novo respeita o teto global');
  assert.equal(cappedFetches, 2);
});

test('F2 teto de pedidos (FROZEN 12.2, achado N2): pedido aberto nunca sai pelo teto, vencido sai primeiro e cliente B apaga o próprio mais antigo', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN, PRAXIS_MCP_ACCOUNTS: 'all' });
  const db = setupDb(t);
  let nowMs = Date.parse('2026-12-12T10:00:00.000Z');
  const base = await startAuthApp(t, {
    controlDb: db,
    now: () => nowMs,
    maxStoredRequests: 3,
  });

  const { client: clientA } = registerDcrClient(db, {
    client_name: 'Cliente A',
    redirect_uris: ['https://cliente-a.example/cb'],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs });
  const { client: clientB } = registerDcrClient(db, {
    client_name: 'Cliente B',
    redirect_uris: ['https://cliente-b.example/cb'],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs });

  const startAuth = async (client, redirectUri, state, ip) => {
    nowMs += 1000;
    const res = await fetch(
      `${base}/api/oauth/authorize?response_type=code&client_id=${encodeURIComponent(client.client_id)}&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=${encodeURIComponent(state)}&scope=${encodeURIComponent('routine:read offline_access')}`,
      { redirect: 'manual', headers: { 'x-vercel-forwarded-for': ip } },
    );
    assert.equal(res.status, 302, `authorize ${state} deveria responder 302`);
    return new URL(res.headers.get('location'), ORIGIN).searchParams.get('pedido');
  };

  // 1. Cenário N2: pessoa abre pedido do cliente A; cliente B inunda várias vezes acima do teto (3).
  const pedidoA = await startAuth(clientA, 'https://cliente-a.example/cb', 'a-aberto', '198.51.100.1');
  const openA = await fetch(`${base}/api/oauth/requests/${pedidoA}`, {
    headers: { 'x-test-auth': 'session:owner-1' },
  });
  assert.equal(openA.status, 200);
  const openABody = await openA.json();

  for (let i = 1; i <= 10; i += 1) {
    await startAuth(clientB, 'https://cliente-b.example/cb', `b-flood-${i}`, `203.0.113.${i}`);
  }

  // O pedido aberto de A sobreviveu intacto: decisão dá 200 e o código troca no /token!
  const decA = await fetch(`${base}/api/oauth/requests/${pedidoA}/decision`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-test-auth': 'session:owner-1',
      'x-praxis-csrf': openABody.csrf,
    },
    body: JSON.stringify({ approve: true, scopes: ['routine:read', 'offline_access'] }),
  });
  assert.equal(decA.status, 200, 'pedido aberto com conta não pode ter sido apagado pelo teto');
  const codeA = new URL((await decA.json()).redirect).searchParams.get('code');
  assert.ok(codeA);

  const tokA = await fetch(`${base}/api/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: codeA,
      code_verifier: VERIFIER,
      redirect_uri: 'https://cliente-a.example/cb',
      client_id: clientA.client_id,
    }).toString(),
  });
  assert.equal(tokA.status, 200, 'código do pedido protegido deve trocar com sucesso');
  assert.match((await tokA.json()).access_token, /^pxa_/);

  // 2. Só sobram pedidos com conta e dentro da validade -> novo pedido entra e total passa do teto (3 -> 4)
  db.prepare('DELETE FROM praxis_oauth_requests').run();
  const claimedIds = [];
  for (let i = 1; i <= 3; i += 1) {
    const pid = await startAuth(clientA, 'https://cliente-a.example/cb', `claimed-${i}`, `198.51.101.${i}`);
    const r = await fetch(`${base}/api/oauth/requests/${pid}`, {
      headers: { 'x-test-auth': `session:${i === 1 ? 'owner-1' : 'member-1'}` },
    });
    assert.equal(r.status, 200);
    claimedIds.push(pid);
  }
  const overCapId = await startAuth(clientB, 'https://cliente-b.example/cb', 'entra-acima', '198.51.101.99');
  const allRowsOverCap = db.prepare('SELECT id FROM praxis_oauth_requests').all().map((r) => r.id);
  assert.equal(allRowsOverCap.length, 4, 'com só pedidos abertos válidos, pedido novo entra e total passa do teto');
  for (const id of [...claimedIds, overCapId]) {
    assert.ok(allRowsOverCap.includes(id), `pedido ${id} deveria permanecer`);
  }

  // 3. Teto cheio só de pedidos do B (e também um pedido sem conta de A): novo pedido do B apaga o mais antigo do próprio B
  db.prepare('DELETE FROM praxis_oauth_requests').run();
  const b1 = await startAuth(clientB, 'https://cliente-b.example/cb', 'b-1', '198.51.102.1');
  const b2 = await startAuth(clientB, 'https://cliente-b.example/cb', 'b-2', '198.51.102.2');
  const b3 = await startAuth(clientB, 'https://cliente-b.example/cb', 'b-3', '198.51.102.3');
  nowMs += 4 * 60 * 1000; // R1 (Fase 5): pedido sem conta só sai pelo teto depois de 3 min
  const b4 = await startAuth(clientB, 'https://cliente-b.example/cb', 'b-4', '198.51.102.4');
  const rowsOnlyB = db.prepare('SELECT id FROM praxis_oauth_requests ORDER BY rowid ASC').all().map((r) => r.id);
  assert.deepEqual(rowsOnlyB, [b2, b3, b4], 'novo pedido do B deve apagar o mais antigo do próprio B');
  assert.equal(rowsOnlyB.includes(b1), false);

  // Mesmo com um pedido mais antigo sem conta de A, o novo pedido de B apaga o mais antigo de B antes de tocar em A
  db.prepare('DELETE FROM praxis_oauth_requests').run();
  const aUnclaimed = await startAuth(clientA, 'https://cliente-a.example/cb', 'a-sem-conta', '198.51.103.1');
  const bOld = await startAuth(clientB, 'https://cliente-b.example/cb', 'b-old', '198.51.103.2');
  const bMid = await startAuth(clientB, 'https://cliente-b.example/cb', 'b-mid', '198.51.103.3');
  nowMs += 4 * 60 * 1000; // R1 (Fase 5): pedido sem conta só sai pelo teto depois de 3 min
  const bNew = await startAuth(clientB, 'https://cliente-b.example/cb', 'b-new', '198.51.103.4');
  const rowsPreferSameClient = db.prepare('SELECT id FROM praxis_oauth_requests ORDER BY rowid ASC').all().map((r) => r.id);
  assert.deepEqual(rowsPreferSameClient, [aUnclaimed, bMid, bNew], 'mesmo client_id deve sair antes de sem conta de outro cliente');
  assert.equal(rowsPreferSameClient.includes(bOld), false);

  // 4. Vencido sai antes de qualquer outro (mesmo antes de pedido do mesmo client_id ou sem conta)
  db.prepare('DELETE FROM praxis_oauth_requests').run();
  const expiredClaimed = await startAuth(clientA, 'https://cliente-a.example/cb', 'a-vencido', '198.51.104.1');
  assert.equal(
    (await fetch(`${base}/api/oauth/requests/${expiredClaimed}`, { headers: { 'x-test-auth': 'session:owner-1' } })).status,
    200,
  );
  // Avança 11 minutos: expiredClaimed vence; depois cria 2 pedidos válidos do cliente B
  nowMs += 11 * 60 * 1000;
  const bFresh1 = await startAuth(clientB, 'https://cliente-b.example/cb', 'b-fresh-1', '198.51.104.2');
  const bFresh2 = await startAuth(clientB, 'https://cliente-b.example/cb', 'b-fresh-2', '198.51.104.3');
  const bFresh3 = await startAuth(clientB, 'https://cliente-b.example/cb', 'b-fresh-3', '198.51.104.4');
  const rowsAfterExpiredEvict = db.prepare('SELECT id FROM praxis_oauth_requests ORDER BY rowid ASC').all().map((r) => r.id);
  assert.deepEqual(
    rowsAfterExpiredEvict,
    [bFresh1, bFresh2, bFresh3],
    'pedido vencido deve sair antes de qualquer pedido válido, mesmo do mesmo client_id',
  );
  assert.equal(rowsAfterExpiredEvict.includes(expiredClaimed), false);
});

test('F4 busca CIMD (FROZEN 12.4, achado N1): 60 lixos de 2 visitantes não travam rebusca nem 3º visitante; 6º novo dá 429; cache negativo 5 min; retorno removido cai; > 25 h sem rede dá erro', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN, PRAXIS_MCP_ACCOUNTS: 'all' });
  const db = setupDb(t);
  let nowMs = Date.parse('2026-12-12T10:00:00.000Z');
  const MINUTE = 60 * 1000;
  const HOUR = 60 * MINUTE;

  const claudeId = 'https://claude.ai/.well-known/oauth-client.json';
  let claudeRedirects = ['https://claude.ai/api/mcp/auth_callback', 'https://claude.ai/vazado'];
  let claudeFailing = false;
  let claudeFetchCount = 0;
  let garbageFetchCount = 0;
  const fetchCountByUrl = new Map();

  const fetchCimd = async (url) => {
    fetchCountByUrl.set(url, (fetchCountByUrl.get(url) || 0) + 1);
    if (url === claudeId) {
      claudeFetchCount += 1;
      if (claudeFailing) {
        throw new Error('ECONNREFUSED');
      }
      return {
        client_id: url,
        client_name: 'Claude',
        redirect_uris: [...claudeRedirects],
      };
    }
    if (url.includes('.invalid/')) {
      garbageFetchCount += 1;
      throw new Error('ENOTFOUND');
    }
    const host = new URL(url).hostname;
    return {
      client_id: url,
      client_name: `IA ${host}`,
      redirect_uris: [`https://${host}/cb`],
    };
  };

  const base = await startAuthApp(t, { controlDb: db, now: () => nowMs, fetchCimd });
  const callAuth = (clientId, redirectUri, ip) => fetch(
    `${base}/api/oauth/authorize?response_type=code&client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=st_f4`,
    { redirect: 'manual', headers: { 'x-vercel-forwarded-for': ip } },
  );

  // 1. Primeira conexão do Claude com retorno `vazado` popula o cache (com concessão para não sumir na limpeza)
  assert.equal((await callAuth(claudeId, 'https://claude.ai/vazado', '198.51.100.1')).status, 302);
  assert.equal(claudeFetchCount, 1);
  const t0Iso = new Date(nowMs).toISOString();
  db.prepare(
    'INSERT INTO praxis_oauth_grants (user_id, client_id, scope, redirect_uri, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('owner-1', claudeId, 'routine:read', 'https://claude.ai/api/mcp/auth_callback', t0Iso, t0Iso);

  // Fornecedor remove `vazado` do documento e passam 2 h (cache venceu)
  claudeRedirects = ['https://claude.ai/api/mcp/auth_callback'];
  nowMs += 2 * HOUR;

  // Ataque N1: 60 buscas de lixo de 2 visitantes (30 cada)
  for (let v = 1; v <= 2; v += 1) {
    const ip = `203.0.113.${v}`;
    for (let i = 1; i <= 30; i += 1) {
      const lixoId = `https://lixo-${v}-${i}.invalid/c.json`;
      const res = await callAuth(lixoId, 'https://lixo.example/cb', ip);
      if (i <= 5) {
        assert.equal(res.status, 400, `lixo ${v}-${i} deveria falhar na busca (400)`);
      } else {
        assert.equal(res.status, 429, `lixo ${v}-${i} acima de 5/10 min por visitante deveria dar 429`);
        assert.ok(Number(res.headers.get('retry-after')) >= 1);
      }
    }
  }
  assert.equal(garbageFetchCount, 10, 'cada visitante só pode fazer 5 primeiras buscas em 10 min');

  // Cache negativo de 5 min: repetir um client_id que acabou de falhar (mesmo de outro visitante!) não vai à rede
  const repeatedFailedId = 'https://lixo-1-1.invalid/c.json';
  const beforeNeg = fetchCountByUrl.get(repeatedFailedId) || 0;
  const negRes = await callAuth(repeatedFailedId, 'https://lixo.example/cb', '198.51.100.50');
  assert.equal(negRes.status, 400);
  assert.equal(fetchCountByUrl.get(repeatedFailedId), beforeNeg, 'cache negativo de 5 min impede nova ida à rede');

  // 2. Mesmo depois das 60 buscas de lixo:
  //    a) rebusca do Claude em cache vencido funciona E o retorno `vazado` tirado do documento deixa de valer na 1ª rebusca!
  const revokedRedirectRes = await callAuth(claudeId, 'https://claude.ai/vazado', '198.51.100.2');
  assert.equal(revokedRedirectRes.status, 400, 'retorno tirado do documento deve deixar de valer na primeira rebusca permitida');
  assert.equal(claudeFetchCount, 2);

  // Retorno oficial restante continua funcionando pelo cache atualizado (sem nova ida à rede)
  const validRedirectRes = await callAuth(claudeId, 'https://claude.ai/api/mcp/auth_callback', '198.51.100.2');
  assert.equal(validRedirectRes.status, 302);
  assert.equal(claudeFetchCount, 2);

  //    b) primeira busca de um terceiro visitante também funciona!
  const thirdVisitorFirst = await callAuth('https://nova-ia-1.example/c.json', 'https://nova-ia-1.example/cb', '198.51.100.3');
  assert.equal(thirdVisitorFirst.status, 302);

  // 3. O 6º client_id novo do mesmo visitante em 10 minutos dá 429 (o 3º visitante já gastou 1 acima; mais 4 passam e o 6º barra)
  for (let i = 2; i <= 5; i += 1) {
    const r = await callAuth(`https://nova-ia-${i}.example/c.json`, `https://nova-ia-${i}.example/cb`, '198.51.100.3');
    assert.equal(r.status, 302, `client_id novo ${i} do visitante deveria passar`);
  }
  const sixthNew = await callAuth('https://nova-ia-6.example/c.json', 'https://nova-ia-6.example/cb', '198.51.100.3');
  assert.equal(sixthNew.status, 429, 'o 6º client_id novo do mesmo visitante em 10 min deve dar 429');
  assert.equal(sixthNew.headers.get('location'), null);
  assert.ok(Number(sixthNew.headers.get('retry-after')) >= 1);
  assert.equal(fetchCountByUrl.get('https://nova-ia-6.example/c.json') || 0, 0, '6º bloqueado por 429 não pode ir à rede');

  // Após 5 min + 1 s, o cache negativo do lixo expira e uma nova tentativa volta a buscar na rede
  nowMs += 5 * MINUTE + 1000;
  const afterNegExp = await callAuth(repeatedFailedId, 'https://lixo.example/cb', '198.51.100.51');
  assert.equal(afterNegExp.status, 400);
  assert.equal(fetchCountByUrl.get(repeatedFailedId), beforeNeg + 1, 'após 5 min o cache negativo expira');

  // 4. Reserva vencida: só até fetched_at + 1 h + 24 h (= 25 h).
  //    Último fetch bem-sucedido do Claude foi em T0 + 2 h.
  //    Em +24 h após esse fetch (dentro das 25 h), com a rede falhando, ainda serve da reserva vencida (302).
  claudeFailing = true;
  nowMs += 24 * HOUR - (5 * MINUTE + 1000); // exatamente 24 h após o fetch bem-sucedido em T0 + 2 h
  const staleOk = await callAuth(claudeId, 'https://claude.ai/api/mcp/auth_callback', '198.51.100.60');
  assert.equal(staleOk.status, 302, 'documento vencido dentro das 25 h ainda serve de reserva quando a rede falha');
  assert.equal(claudeFetchCount, 3);

  // Avança mais 1 h + 1 min (total 25 h + 1 min desde fetched_at): passou de fetched_at + 1 h + 24 h!
  // Com a rede falhando, dá página de erro (400 HTML sem Location) e não aceita nenhum retorno.
  nowMs += 1 * HOUR + 1 * MINUTE;
  const staleExpired = await callAuth(claudeId, 'https://claude.ai/api/mcp/auth_callback', '198.51.100.61');
  assert.equal(staleExpired.status, 400, 'documento vencido há mais de 25 h com rede falhando deve dar página de erro');
  assert.equal(staleExpired.headers.get('location'), null);
  assert.match(staleExpired.headers.get('content-type') || '', /text\/html/);
  assert.equal(claudeFetchCount, 4);

  // 1 min depois (ainda dentro do cache negativo de 5 min): continua dando erro SEM ir à rede!
  nowMs += 1 * MINUTE;
  const staleExpiredNoNet = await callAuth(claudeId, 'https://claude.ai/api/mcp/auth_callback', '198.51.100.62');
  assert.equal(staleExpiredNoNet.status, 400);
  assert.equal(claudeFetchCount, 4, 'dentro dos 5 min de falha negativa não pode ir à rede de novo');
});
