import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import Database from 'better-sqlite3';
import express from 'express';
import { initAuthSchema } from './praxisAuth.js';
import { ensureOAuthTables } from './lib/oauth/schema.js';
import { verifyAccessToken } from './lib/oauth/tokens.js';
import { computeS256Challenge } from './lib/oauth/pkce.js';
import {
  createAuthorizationRequest,
  decideAuthorizationRequest,
  registerDcrClient,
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
  return db;
}

async function startTokenApp(t, { controlDb, now } = {}) {
  const app = express();
  app.use(express.json());
  app.use('/api/oauth', createOAuthRouter({ controlDb, now }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();
  return `http://127.0.0.1:${port}`;
}

function issueCode(db, { clientId, userId = 'owner-1', redirectUri = 'https://ia.exemplo/cb', scopes, now }) {
  const user = db.prepare('SELECT id, username, display_name, legacy_owner, is_demo FROM praxis_users WHERE id = ?').get(userId);
  const req = createAuthorizationRequest(db, {
    clientId,
    redirectUri,
    scope: scopes.join(' '),
    state: 'st1',
    codeChallenge: CHALLENGE,
    resource: RESOURCE,
    now,
  });
  const { redirect } = decideAuthorizationRequest(db, req.id, {
    ...user,
    legacy_owner: Boolean(user.legacy_owner),
    is_demo: Boolean(user.is_demo),
  }, {
    approve: true,
    scopes,
    csrfHeader: req.csrf,
    now,
  });
  return new URL(redirect).searchParams.get('code');
}

function postForm(base, path, params, extraHeaders = {}) {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      ...extraHeaders,
    },
    body: new URLSearchParams(params).toString(),
  });
}

test('A5 authorization_code: troca válida, sem offline_access omite refresh, valida PKCE/redirect/resource/expiração e reuso revoga família', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN, PRAXIS_MCP_ACCOUNTS: 'all' });
  const db = setupDb(t);
  let nowMs = Date.parse('2026-12-11T18:00:00.000Z');
  const base = await startTokenApp(t, { controlDb: db, now: () => nowMs });

  const { client } = registerDcrClient(db, {
    client_name: 'Publico',
    redirect_uris: ['https://ia.exemplo/cb'],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs });

  // 1. Código SEM offline_access -> entrega só access_token (sem refresh_token nem linha refresh no banco)
  const codeNoRefresh = issueCode(db, {
    clientId: client.client_id,
    scopes: ['routine:read'],
    now: () => nowMs,
  });
  const resNoRef = await postForm(base, '/api/oauth/token', {
    grant_type: 'authorization_code',
    code: codeNoRefresh,
    code_verifier: VERIFIER,
    redirect_uri: 'https://ia.exemplo/cb',
    client_id: client.client_id,
    resource: RESOURCE,
  });
  assert.equal(resNoRef.status, 200);
  assert.equal(resNoRef.headers.get('cache-control'), 'no-store');
  const noRefBody = await resNoRef.json();
  assert.match(noRefBody.access_token, /^pxa_/);
  assert.equal(noRefBody.token_type, 'Bearer');
  assert.equal(noRefBody.expires_in, 3600);
  assert.equal(noRefBody.refresh_token, undefined);
  assert.equal(noRefBody.scope, 'routine:read');
  assert.ok(verifyAccessToken(db, noRefBody.access_token, { resource: RESOURCE, now: nowMs + 1000 }));
  const refreshRows = db.prepare("SELECT COUNT(*) FROM praxis_oauth_tokens WHERE kind = 'refresh'").pluck().get();
  assert.equal(refreshRows, 0, 'sem offline_access não deve sobrar refresh no banco');

  // 2. Código COM offline_access -> entrega access + refresh; REUSO do código revoga a família inteira
  const codeWithRef = issueCode(db, {
    clientId: client.client_id,
    scopes: ['routine:read', 'offline_access'],
    now: () => nowMs,
  });
  const resOk = await postForm(base, '/api/oauth/token', {
    grant_type: 'authorization_code',
    code: codeWithRef,
    code_verifier: VERIFIER,
    redirect_uri: 'https://ia.exemplo/cb',
    client_id: client.client_id,
  });
  assert.equal(resOk.status, 200);
  const okBody = await resOk.json();
  assert.match(okBody.access_token, /^pxa_/);
  assert.match(okBody.refresh_token, /^pxr_/);
  assert.ok(verifyAccessToken(db, okBody.access_token, { resource: RESOURCE, now: nowMs + 1000 }));

  // Reuso do mesmo código -> 400 invalid_grant E revoga o access_token + refresh_token gerados por ele
  const resReuse = await postForm(base, '/api/oauth/token', {
    grant_type: 'authorization_code',
    code: codeWithRef,
    code_verifier: VERIFIER,
    redirect_uri: 'https://ia.exemplo/cb',
    client_id: client.client_id,
  });
  assert.equal(resReuse.status, 400);
  assert.equal(resReuse.headers.get('cache-control'), 'no-store');
  assert.equal((await resReuse.json()).error, 'invalid_grant');
  assert.equal(verifyAccessToken(db, okBody.access_token, { resource: RESOURCE, now: nowMs + 2000 }), null);

  // 3. Erros de validação no authorization_code: PKCE errado, redirect_uri errado, resource errado, código expirado
  const codeErr = issueCode(db, {
    clientId: client.client_id,
    scopes: ['routine:read'],
    now: () => nowMs,
  });
  const wrongPkce = await postForm(base, '/api/oauth/token', {
    grant_type: 'authorization_code',
    code: codeErr,
    code_verifier: 'X' + VERIFIER.slice(1),
    redirect_uri: 'https://ia.exemplo/cb',
    client_id: client.client_id,
  });
  assert.equal(wrongPkce.status, 400);
  assert.equal((await wrongPkce.json()).error, 'invalid_grant');

  const wrongRedirect = await postForm(base, '/api/oauth/token', {
    grant_type: 'authorization_code',
    code: codeErr,
    code_verifier: VERIFIER,
    redirect_uri: 'https://ia.exemplo/outro',
    client_id: client.client_id,
  });
  assert.equal(wrongRedirect.status, 400);
  assert.equal((await wrongRedirect.json()).error, 'invalid_grant');

  const wrongResource = await postForm(base, '/api/oauth/token', {
    grant_type: 'authorization_code',
    code: codeErr,
    code_verifier: VERIFIER,
    redirect_uri: 'https://ia.exemplo/cb',
    client_id: client.client_id,
    resource: 'https://outro.exemplo/api/mcp',
  });
  assert.equal(wrongResource.status, 400);
  assert.equal((await wrongResource.json()).error, 'invalid_target');

  // Expirado (5 min + 1 s)
  nowMs += 5 * 60 * 1000 + 1000;
  const expiredCode = await postForm(base, '/api/oauth/token', {
    grant_type: 'authorization_code',
    code: codeErr,
    code_verifier: VERIFIER,
    redirect_uri: 'https://ia.exemplo/cb',
    client_id: client.client_id,
  });
  assert.equal(expiredCode.status, 400);
  assert.equal((await expiredCode.json()).error, 'invalid_grant');
});

test('A5 refresh_token: rotação, janela de 60 s sem derrubar, reuso após 60 s revoga família e conta bloqueada/demo dá invalid_grant', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN, PRAXIS_MCP_ACCOUNTS: 'all' });
  const db = setupDb(t);
  let nowMs = Date.parse('2026-12-11T18:00:00.000Z');
  const base = await startTokenApp(t, { controlDb: db, now: () => nowMs });

  const { client } = registerDcrClient(db, {
    client_name: 'Refresh IA',
    redirect_uris: ['https://ia.exemplo/cb'],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs });

  const code = issueCode(db, {
    clientId: client.client_id,
    userId: 'member-1',
    scopes: ['routine:read', 'offline_access'],
    now: () => nowMs,
  });
  const initialRes = await postForm(base, '/api/oauth/token', {
    grant_type: 'authorization_code',
    code,
    code_verifier: VERIFIER,
    redirect_uri: 'https://ia.exemplo/cb',
    client_id: client.client_id,
  });
  assert.equal(initialRes.status, 200);
  const t1 = await initialRes.json();

  // Rotação 1: troca t1.refresh_token por t2
  nowMs += 10_000;
  const rot1Res = await postForm(base, '/api/oauth/token', {
    grant_type: 'refresh_token',
    refresh_token: t1.refresh_token,
    client_id: client.client_id,
  });
  assert.equal(rot1Res.status, 200);
  const t2 = await rot1Res.json();
  assert.notEqual(t2.refresh_token, t1.refresh_token);
  assert.notEqual(t2.access_token, t1.access_token);
  assert.ok(verifyAccessToken(db, t2.access_token, { resource: RESOURCE, now: nowMs + 1000 }));

  // Reuso do refresh anterior em 30 s (<= 60 s): dá invalid_grant SEM derrubar t2!
  nowMs += 30_000;
  const graceReuse = await postForm(base, '/api/oauth/token', {
    grant_type: 'refresh_token',
    refresh_token: t1.refresh_token,
    client_id: client.client_id,
  });
  assert.equal(graceReuse.status, 400);
  assert.equal((await graceReuse.json()).error, 'invalid_grant');
  // t2 continua funcionando!
  assert.ok(verifyAccessToken(db, t2.access_token, { resource: RESOURCE, now: nowMs + 1000 }));

  // Reuso exatamente em 60 s (<= 60 s): ainda não derruba
  nowMs += 30_000; // total 60 s após rotação
  const graceEdge = await postForm(base, '/api/oauth/token', {
    grant_type: 'refresh_token',
    refresh_token: t1.refresh_token,
    client_id: client.client_id,
  });
  assert.equal(graceEdge.status, 400);
  assert.equal((await graceEdge.json()).error, 'invalid_grant');
  assert.ok(verifyAccessToken(db, t2.access_token, { resource: RESOURCE, now: nowMs + 500 }));

  // Reuso em 61 s (> 60 s): dá invalid_grant E REVOGA A FAMÍLIA INTEIRA (derruba t2!)
  nowMs += 1_000; // total 61 s após rotação
  const lateReuse = await postForm(base, '/api/oauth/token', {
    grant_type: 'refresh_token',
    refresh_token: t1.refresh_token,
    client_id: client.client_id,
  });
  assert.equal(lateReuse.status, 400);
  assert.equal((await lateReuse.json()).error, 'invalid_grant');
  assert.equal(verifyAccessToken(db, t2.access_token, { resource: RESOURCE, now: nowMs + 1000 }), null);

  // t2.refresh_token também foi revogado junto com a família
  const tryT2Ref = await postForm(base, '/api/oauth/token', {
    grant_type: 'refresh_token',
    refresh_token: t2.refresh_token,
    client_id: client.client_id,
  });
  assert.equal(tryT2Ref.status, 400);
  assert.equal((await tryT2Ref.json()).error, 'invalid_grant');

  // Conta que deixou de ser permitida (PRAXIS_MCP_ACCOUNTS=owner) -> refresh dá invalid_grant
  const code2 = issueCode(db, {
    clientId: client.client_id,
    userId: 'member-1',
    scopes: ['routine:read', 'offline_access'],
    now: () => nowMs,
  });
  const pair2 = await (await postForm(base, '/api/oauth/token', {
    grant_type: 'authorization_code',
    code: code2,
    code_verifier: VERIFIER,
    redirect_uri: 'https://ia.exemplo/cb',
    client_id: client.client_id,
  })).json();

  process.env.PRAXIS_MCP_ACCOUNTS = 'owner';
  const blockedAcc = await postForm(base, '/api/oauth/token', {
    grant_type: 'refresh_token',
    refresh_token: pair2.refresh_token,
    client_id: client.client_id,
  });
  assert.equal(blockedAcc.status, 400);
  assert.equal((await blockedAcc.json()).error, 'invalid_grant');

  // Conta que virou demo -> refresh dá invalid_grant
  process.env.PRAXIS_MCP_ACCOUNTS = 'all';
  db.prepare('UPDATE praxis_users SET is_demo = 1 WHERE id = ?').run('member-1');
  const demoAcc = await postForm(base, '/api/oauth/token', {
    grant_type: 'refresh_token',
    refresh_token: pair2.refresh_token,
    client_id: client.client_id,
  });
  assert.equal(demoAcc.status, 400);
  assert.equal((await demoAcc.json()).error, 'invalid_grant');
});

test('A5 autenticação do cliente (post/basic), limite de token (60/min) e POST /revoke (RFC 7009)', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN, PRAXIS_MCP_ACCOUNTS: 'all' });
  const db = setupDb(t);
  let nowMs = Date.parse('2026-12-11T18:00:00.000Z');
  const base = await startTokenApp(t, { controlDb: db, now: () => nowMs });

  // client_secret_post
  const postReg = registerDcrClient(db, {
    client_name: 'Conf Post',
    redirect_uris: ['https://post.exemplo/cb'],
    token_endpoint_auth_method: 'client_secret_post',
  }, { now: () => nowMs });
  const codePost = issueCode(db, {
    clientId: postReg.client.client_id,
    redirectUri: 'https://post.exemplo/cb',
    scopes: ['routine:read', 'offline_access'],
    now: () => nowMs,
  });

  // Segredo errado -> 401 invalid_client
  const badSecretPost = await postForm(base, '/api/oauth/token', {
    grant_type: 'authorization_code',
    code: codePost,
    code_verifier: VERIFIER,
    redirect_uri: 'https://post.exemplo/cb',
    client_id: postReg.client.client_id,
    client_secret: 'segredo-errado',
  });
  assert.equal(badSecretPost.status, 401);
  assert.equal((await badSecretPost.json()).error, 'invalid_client');

  // Segredo certo no corpo -> 200
  const okPost = await postForm(base, '/api/oauth/token', {
    grant_type: 'authorization_code',
    code: codePost,
    code_verifier: VERIFIER,
    redirect_uri: 'https://post.exemplo/cb',
    client_id: postReg.client.client_id,
    client_secret: postReg.response.client_secret,
  });
  assert.equal(okPost.status, 200);
  const postTokens = await okPost.json();

  // client_secret_basic
  const basicReg = registerDcrClient(db, {
    client_name: 'Conf Basic',
    redirect_uris: ['https://basic.exemplo/cb'],
    token_endpoint_auth_method: 'client_secret_basic',
  }, { now: () => nowMs });
  const codeBasic = issueCode(db, {
    clientId: basicReg.client.client_id,
    redirectUri: 'https://basic.exemplo/cb',
    scopes: ['routine:read', 'offline_access'],
    now: () => nowMs,
  });
  const basicCreds = Buffer.from(
    `${encodeURIComponent(basicReg.client.client_id)}:${encodeURIComponent(basicReg.response.client_secret)}`,
  ).toString('base64');

  // Basic com segredo errado -> 401 + WWW-Authenticate
  const badBasic = await postForm(
    base,
    '/api/oauth/token',
    {
      grant_type: 'authorization_code',
      code: codeBasic,
      code_verifier: VERIFIER,
      redirect_uri: 'https://basic.exemplo/cb',
    },
    { authorization: `Basic ${Buffer.from(`${basicReg.client.client_id}:errado`).toString('base64')}` },
  );
  assert.equal(badBasic.status, 401);
  assert.match(badBasic.headers.get('www-authenticate') || '', /^Basic /);

  // Basic válido -> 200
  const okBasic = await postForm(
    base,
    '/api/oauth/token',
    {
      grant_type: 'authorization_code',
      code: codeBasic,
      code_verifier: VERIFIER,
      redirect_uri: 'https://basic.exemplo/cb',
    },
    { authorization: `Basic ${basicCreds}` },
  );
  assert.equal(okBasic.status, 200);
  const basicTokens = await okBasic.json();

  // POST /revoke com client_id de cliente confidencial SEM segredo -> 401 invalid_client (RFC 7009 §2.1)
  const revNoSecret = await postForm(base, '/api/oauth/revoke', {
    token: postTokens.access_token,
    client_id: postReg.client.client_id,
  });
  assert.equal(revNoSecret.status, 401);
  assert.equal((await revNoSecret.json()).error, 'invalid_client');
  // Token não foi revogado sem a credencial do cliente confidencial
  assert.ok(verifyAccessToken(db, postTokens.access_token, { resource: RESOURCE, now: nowMs + 500 }));

  // grant_type não suportado e resource inválido no refresh_token
  const unsupportedGrant = await postForm(base, '/api/oauth/token', {
    grant_type: 'client_credentials',
    client_id: postReg.client.client_id,
    client_secret: postReg.response.client_secret,
  });
  assert.equal(unsupportedGrant.status, 400);
  assert.equal((await unsupportedGrant.json()).error, 'unsupported_grant_type');

  const wrongTargetRefresh = await postForm(base, '/api/oauth/token', {
    grant_type: 'refresh_token',
    refresh_token: postTokens.refresh_token,
    client_id: postReg.client.client_id,
    client_secret: postReg.response.client_secret,
    resource: 'https://outro.exemplo/api/mcp',
  });
  assert.equal(wrongTargetRefresh.status, 400);
  assert.equal((await wrongTargetRefresh.json()).error, 'invalid_target');

  // POST /revoke com access token revoga a família (access e refresh caem)
  const revAccess = await postForm(base, '/api/oauth/revoke', { token: postTokens.access_token });
  assert.equal(revAccess.status, 200);
  assert.equal(revAccess.headers.get('cache-control'), 'no-store');
  assert.equal(verifyAccessToken(db, postTokens.access_token, { resource: RESOURCE, now: nowMs + 1000 }), null);
  const tryRevokedRef = await postForm(base, '/api/oauth/token', {
    grant_type: 'refresh_token',
    refresh_token: postTokens.refresh_token,
    client_id: postReg.client.client_id,
    client_secret: postReg.response.client_secret,
  });
  assert.equal(tryRevokedRef.status, 400);
  assert.equal((await tryRevokedRef.json()).error, 'invalid_grant');

  // POST /revoke com refresh token também revoga a família (access cai)
  const revRefresh = await postForm(base, '/api/oauth/revoke', { token: basicTokens.refresh_token });
  assert.equal(revRefresh.status, 200);
  assert.equal(verifyAccessToken(db, basicTokens.access_token, { resource: RESOURCE, now: nowMs + 1000 }), null);

  // POST /revoke com token desconhecido responde sempre 200
  const revUnknown = await postForm(base, '/api/oauth/revoke', { token: 'pxa_nao_existe_em_lugar_nenhum' });
  assert.equal(revUnknown.status, 200);
  assert.equal(revUnknown.headers.get('cache-control'), 'no-store');

  // Limite de /token: 60 por minuto por cliente -> 61ª dá 429 com Retry-After
  const { client: noRefreshClient } = registerDcrClient(db, {
    client_name: 'Sem Refresh Grant',
    redirect_uris: ['https://noref.exemplo/cb'],
    grant_types: ['authorization_code'],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs });
  const unauthGrant = await postForm(base, '/api/oauth/token', {
    grant_type: 'refresh_token',
    refresh_token: 'pxr_qualquer',
    client_id: noRefreshClient.client_id,
  });
  assert.equal(unauthGrant.status, 400);
  assert.equal((await unauthGrant.json()).error, 'unauthorized_client');

  // FROZEN 11.3 (M2): falhas de /token agora contam por visitante (60/min), não por client_id.
  // Usa um visitante dedicado para não somar as 6 falhas de validação já disparadas acima neste teste.
  const { client: limClient } = registerDcrClient(db, {
    client_name: 'Limitado',
    redirect_uris: ['https://lim.exemplo/cb'],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs });
  for (let i = 0; i < 60; i += 1) {
    const r = await postForm(base, '/api/oauth/token', {
      grant_type: 'refresh_token',
      refresh_token: 'pxr_invalido',
      client_id: limClient.client_id,
    }, { 'x-vercel-forwarded-for': '198.51.100.77' });
    assert.equal(r.status, 400, `chamada ${i + 1} deveria chegar à validação (400)`);
  }
  const limRes = await postForm(base, '/api/oauth/token', {
    grant_type: 'refresh_token',
    refresh_token: 'pxr_invalido',
    client_id: limClient.client_id,
  }, { 'x-vercel-forwarded-for': '198.51.100.77' });
  assert.equal(limRes.status, 429);
  assert.equal(limRes.headers.get('cache-control'), 'no-store');
  assert.ok(Number(limRes.headers.get('retry-after')) >= 1);
});

test('D3 limites de /token e /revoke (FROZEN 11.3, achado M2): falhas de terceiros não derrubam vítima; 61 falhas do mesmo visitante dão 429; 31º refresh válido dá 429 sem queimar o token', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN, PRAXIS_MCP_ACCOUNTS: 'all' });
  const db = setupDb(t);
  let nowMs = Date.parse('2026-12-11T18:00:00.000Z');
  const base = await startTokenApp(t, { controlDb: db, now: () => nowMs });

  const { client } = registerDcrClient(db, {
    client_name: 'Cliente Compartilhado',
    redirect_uris: ['https://ia.exemplo/cb'],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs });

  const code = issueCode(db, {
    clientId: client.client_id,
    userId: 'owner-1',
    scopes: ['routine:read', 'offline_access'],
    now: () => nowMs,
  });
  const initRes = await postForm(base, '/api/oauth/token', {
    grant_type: 'authorization_code',
    code,
    code_verifier: VERIFIER,
    redirect_uri: 'https://ia.exemplo/cb',
    client_id: client.client_id,
  }, { 'x-vercel-forwarded-for': '198.51.100.1' });
  assert.equal(initRes.status, 200);
  let currentRefresh = (await initRes.json()).refresh_token;

  // 1. Ataque M2 do Argos: 60 trocas de refresh inválidas com o client_id da vítima,
  // cada uma de um visitante diferente -> refresh legítimo da vítima continua 200!
  for (let i = 0; i < 60; i += 1) {
    const r = await postForm(base, '/api/oauth/token', {
      grant_type: 'refresh_token',
      refresh_token: `pxr_lixo_${i}`,
      client_id: client.client_id,
    }, { 'x-vercel-forwarded-for': `203.0.113.${i + 1}` });
    assert.equal(r.status, 400, `ataque ${i + 1} deveria dar 400`);
  }

  const victimRes = await postForm(base, '/api/oauth/token', {
    grant_type: 'refresh_token',
    refresh_token: currentRefresh,
    client_id: client.client_id,
  }, { 'x-vercel-forwarded-for': '198.51.100.1' });
  assert.equal(victimRes.status, 200, 'refresh legítimo da vítima não pode ser bloqueado por falhas de terceiros');
  currentRefresh = (await victimRes.json()).refresh_token;

  // 2. 61 tentativas inválidas do mesmo visitante -> a 61ª dá 429 com Retry-After
  for (let i = 0; i < 60; i += 1) {
    const r = await postForm(base, '/api/oauth/token', {
      grant_type: 'refresh_token',
      refresh_token: 'pxr_invalido_mesmo_ip',
      client_id: client.client_id,
    }, { 'x-vercel-forwarded-for': '198.51.100.99' });
    assert.equal(r.status, 400, `tentativa inválida ${i + 1} deveria dar 400`);
  }
  const blockedVisitor = await postForm(base, '/api/oauth/token', {
    grant_type: 'refresh_token',
    refresh_token: 'pxr_invalido_mesmo_ip',
    client_id: client.client_id,
  }, { 'x-vercel-forwarded-for': '198.51.100.99' });
  assert.equal(blockedVisitor.status, 429);
  assert.ok(Number(blockedVisitor.headers.get('retry-after')) >= 1);

  // Avança 1 minuto para começar a janela limpa da conta+cliente
  nowMs += 61_000;

  // 3. 30 refresh certos da mesma conta e cliente no mesmo minuto -> 31º dá 429 SEM consumir o refresh,
  // e o mesmo refresh volta a responder 200 depois da janela!
  for (let i = 0; i < 30; i += 1) {
    const r = await postForm(base, '/api/oauth/token', {
      grant_type: 'refresh_token',
      refresh_token: currentRefresh,
      client_id: client.client_id,
    }, { 'x-vercel-forwarded-for': '198.51.100.1' });
    assert.equal(r.status, 200, `refresh válido ${i + 1} deveria dar 200`);
    currentRefresh = (await r.json()).refresh_token;
  }

  const refresh31 = await postForm(base, '/api/oauth/token', {
    grant_type: 'refresh_token',
    refresh_token: currentRefresh,
    client_id: client.client_id,
  }, { 'x-vercel-forwarded-for': '198.51.100.1' });
  assert.equal(refresh31.status, 429);
  assert.ok(Number(refresh31.headers.get('retry-after')) >= 1);

  // Depois da janela de 1 minuto, o MESMO refresh (não queimado!) volta a valer (200)
  nowMs += 61_000;
  const refreshAfterWindow = await postForm(base, '/api/oauth/token', {
    grant_type: 'refresh_token',
    refresh_token: currentRefresh,
    client_id: client.client_id,
  }, { 'x-vercel-forwarded-for': '198.51.100.1' });
  assert.equal(refreshAfterWindow.status, 200, 'refresh recusado por 429 não pode ter sido consumido');

  // 4. /revoke usa só o balde do visitante (60/min), nunca por client_id
  for (let i = 0; i < 60; i += 1) {
    const r = await postForm(base, '/api/oauth/revoke', {
      token: 'pxa_lixo',
      client_id: client.client_id,
    }, { 'x-vercel-forwarded-for': `203.0.114.${i + 1}` });
    assert.equal(r.status, 200);
  }
  const victimRevoke = await postForm(base, '/api/oauth/revoke', {
    token: 'pxa_lixo',
    client_id: client.client_id,
  }, { 'x-vercel-forwarded-for': '198.51.100.55' });
  assert.equal(victimRevoke.status, 200, '/revoke de outros visitantes não pode bloquear a vítima');

  for (let i = 0; i < 59; i += 1) {
    const r = await postForm(base, '/api/oauth/revoke', { token: 'pxa_lixo' }, { 'x-vercel-forwarded-for': '198.51.100.55' });
    assert.equal(r.status, 200);
  }
  const revoke61 = await postForm(base, '/api/oauth/revoke', { token: 'pxa_lixo' }, { 'x-vercel-forwarded-for': '198.51.100.55' });
  assert.equal(revoke61.status, 429);
  assert.ok(Number(revoke61.headers.get('retry-after')) >= 1);
});

test('F1 /token (FROZEN 12.1, achado N4): 60 falhas do visitante não barram troca de código nem refresh válidos do mesmo visitante; a falha seguinte dá 429 com Retry-After', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN, PRAXIS_MCP_ACCOUNTS: 'all' });
  const db = setupDb(t);
  const nowMs = Date.parse('2026-12-12T10:00:00.000Z');
  const base = await startTokenApp(t, { controlDb: db, now: () => nowMs });
  const sharedIp = { 'x-vercel-forwarded-for': '160.79.104.10' };

  const { client } = registerDcrClient(db, {
    client_name: 'IA N4',
    redirect_uris: ['https://ia.exemplo/cb'],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs });

  // Prepara um refresh válido antes do ataque e um código válido para trocar depois do ataque.
  const initCode = issueCode(db, {
    clientId: client.client_id,
    userId: 'owner-1',
    scopes: ['routine:read', 'offline_access'],
    now: () => nowMs,
  });
  const initRes = await postForm(base, '/api/oauth/token', {
    grant_type: 'authorization_code',
    code: initCode,
    code_verifier: VERIFIER,
    redirect_uri: 'https://ia.exemplo/cb',
    client_id: client.client_id,
  }, sharedIp);
  assert.equal(initRes.status, 200);
  const { refresh_token: validRefresh } = await initRes.json();

  const validCode = issueCode(db, {
    clientId: client.client_id,
    userId: 'member-1',
    scopes: ['routine:read', 'offline_access'],
    now: () => nowMs,
  });

  // Ataque N4: 60 falhas do mesmo X-Vercel-Forwarded-For enchem o balde de falhas do visitante.
  for (let i = 0; i < 60; i += 1) {
    const failRes = await postForm(base, '/api/oauth/token', {
      grant_type: 'refresh_token',
      refresh_token: `pxr_ataque_${i}`,
      client_id: i % 2 === 0 ? client.client_id : 'pxc_desconhecido',
    }, sharedIp);
    assert.equal(failRes.status, i % 2 === 0 ? 400 : 401, `falha ${i + 1} deveria devolver o erro normal antes de encher`);
  }

  // 1. Troca de código válida do MESMO visitante -> 200
  const codeOkRes = await postForm(base, '/api/oauth/token', {
    grant_type: 'authorization_code',
    code: validCode,
    code_verifier: VERIFIER,
    redirect_uri: 'https://ia.exemplo/cb',
    client_id: client.client_id,
  }, sharedIp);
  assert.equal(codeOkRes.status, 200, 'troca de código válida não pode cair no balde de falhas do visitante');
  const codeOkBody = await codeOkRes.json();
  assert.match(codeOkBody.access_token, /^pxa_/);
  assert.match(codeOkBody.refresh_token, /^pxr_/);

  // 2. Refresh válido do MESMO visitante -> 200
  const refreshOkRes = await postForm(base, '/api/oauth/token', {
    grant_type: 'refresh_token',
    refresh_token: validRefresh,
    client_id: client.client_id,
  }, sharedIp);
  assert.equal(refreshOkRes.status, 200, 'refresh válido não pode cair no balde de falhas do visitante');
  const refreshOkBody = await refreshOkRes.json();
  assert.match(refreshOkBody.access_token, /^pxa_/);
  assert.match(refreshOkBody.refresh_token, /^pxr_/);

  // 3. A falha seguinte do mesmo visitante -> 429 too_many_requests com Retry-After
  const nextFail = await postForm(base, '/api/oauth/token', {
    grant_type: 'refresh_token',
    refresh_token: 'pxr_lixo_61',
    client_id: client.client_id,
  }, sharedIp);
  assert.equal(nextFail.status, 429);
  assert.equal(nextFail.headers.get('cache-control'), 'no-store');
  assert.ok(Number(nextFail.headers.get('retry-after')) >= 1);
  assert.equal((await nextFail.json()).error, 'too_many_requests');

  // Falha de cliente desconhecido também devolve 429 com o balde cheio
  const nextAuthFail = await postForm(base, '/api/oauth/token', {
    grant_type: 'refresh_token',
    refresh_token: 'pxr_lixo_62',
    client_id: 'pxc_desconhecido',
  }, sharedIp);
  assert.equal(nextAuthFail.status, 429);
  assert.ok(Number(nextAuthFail.headers.get('retry-after')) >= 1);

  // E mesmo depois dos 429 de falha, o refresh novo válido do mesmo visitante segue dando 200
  const stillValidRefresh = await postForm(base, '/api/oauth/token', {
    grant_type: 'refresh_token',
    refresh_token: refreshOkBody.refresh_token,
    client_id: client.client_id,
  }, sharedIp);
  assert.equal(stillValidRefresh.status, 200);
});
