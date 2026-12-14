import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import bcrypt from 'bcryptjs';
import Database from 'better-sqlite3';
import express from 'express';
import {
  createApiAuthMiddleware,
  createSession,
  initAuthSchema,
} from './praxisAuth.js';
import { requireMcpEnabled } from './lib/oauth/config.js';
import { ensureOAuthTables, OAUTH_TABLES } from './lib/oauth/schema.js';
import { verifyAccessToken } from './lib/oauth/tokens.js';
import { computeS256Challenge } from './lib/oauth/pkce.js';
import { createWellKnownRouter } from './routes/wellKnown.js';
import { createOAuthRouter } from './routes/oauth.js';
import { copySandboxApi, SANDBOX_TIME_ZONE } from './test-support/sandboxApi.mjs';
import { acceptTermsInDb } from './test-support/terms.mjs';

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

function scanOAuthTablesForRawSecrets(db, secrets) {
  const cleanSecrets = secrets.filter((s) => typeof s === 'string' && s.length > 0);
  assert.ok(cleanSecrets.length > 0, 'lista de segredos para varredura não pode ser vazia');

  for (const table of OAUTH_TABLES) {
    const rows = db.prepare(`SELECT * FROM ${table}`).all();
    for (const row of rows) {
      for (const [col, val] of Object.entries(row)) {
        if (val === null || val === undefined) continue;
        const text = String(val);
        for (const secret of cleanSecrets) {
          assert.equal(
            text.includes(secret),
            false,
            `valor cru vazou em ${table}.${col}`,
          );
        }
      }
    }
  }
}

async function startRealServer(t, { accounts = 'all' } = {}) {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-oauth-fluxo-'));
  const apiDir = copySandboxApi(sandbox);
  const port = 19200 + Math.floor(Math.random() * 600);
  const base = `http://127.0.0.1:${port}`;
  const password = 'senha-fluxo-oauth-123';
  const apiKey = 'chave-agente-fluxo-123';
  let log = '';

  const env = {
    ...process.env,
    PRAXIS_ENV_ONLY: '1',
    PORT: String(port),
    HOST: '127.0.0.1',
    PRAXIS_WEB_AUTH: '1',
    PRAXIS_APP_PASSWORD: password,
    FORJA_APP_PASSWORD: password,
    PRAXIS_COOKIE_SECURE: '0',
    FORJA_CALENDAR_SYNC_ENABLED: '0',
    FORJA_API_KEY: apiKey,
    FORJA_TIME_ZONE: SANDBOX_TIME_ZONE,
    OPENAI_API_KEY: '',
    GEMINI_API_KEY: '',
    PRAXIS_CAPTURE_WEBHOOK_SECRET: 'gancho-fluxo',
    PRAXIS_API_VERSION: 'teste-oauth-fluxo',
    FORJA_TRANSCRIBE_PYTHON: '/bin/false',
    PRAXIS_DATA_DIR: path.join(apiDir, 'data'),
    PRAXIS_PUBLIC_ORIGIN: base,
    PRAXIS_MCP: '1',
    PRAXIS_MCP_ACCOUNTS: accounts,
  };

  const child = spawn(process.execPath, ['server.js'], {
    cwd: apiDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env,
  });
  child.stdout.on('data', (chunk) => { log += chunk; });
  child.stderr.on('data', (chunk) => { log += chunk; });

  t.after(async () => {
    child.kill('SIGTERM');
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 2000);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
    });
    fs.rmSync(sandbox, { recursive: true, force: true });
  });

  for (let i = 0; i < 80; i += 1) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) {
        return {
          base,
          password,
          apiKey,
          dbPath: path.join(apiDir, 'praxis.db'),
          log: () => log,
        };
      }
    } catch {
      // aguardando subida
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`API não subiu:\n${log.slice(-1500)}`);
}

async function loginWithPassword(base, { username, password }) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(username ? { username, password } : { password }),
  });
  assert.equal(res.status, 200, `login falhou para ${username || 'owner'}`);
  const cookie = (res.headers.get('set-cookie') || '').split(';')[0];
  assert.match(cookie, /^praxis_sid=/);
  return cookie;
}

test('A7 fluxo completo pelo DCR no servidor real (PRAXIS_MCP=1), duas contas isoladas e varredura sem segredo cru', async (t) => {
  const srv = await startRealServer(t, { accounts: 'all' });
  withEnv(t, {
    PRAXIS_MCP: '1',
    PRAXIS_MCP_ACCOUNTS: 'all',
    PRAXIS_PUBLIC_ORIGIN: srv.base,
  });
  const resource = `${srv.base}/api/mcp`;
  const rawSecrets = [];

  // 1. Descoberta no servidor real
  const prRes = await fetch(`${srv.base}/.well-known/oauth-protected-resource/api/mcp`);
  assert.equal(prRes.status, 200);
  assert.equal(prRes.headers.get('cache-control'), 'public, max-age=300');
  const prDoc = await prRes.json();
  assert.equal(prDoc.resource, resource);

  const asRes = await fetch(`${srv.base}/.well-known/oauth-authorization-server`);
  assert.equal(asRes.status, 200);
  const asDoc = await asRes.json();
  assert.equal(asDoc.issuer, srv.base);
  assert.equal(asDoc.authorization_response_iss_parameter_supported, true);
  assert.equal(asDoc.registration_endpoint, `${srv.base}/api/oauth/register`);

  // 2. DCR (com client_secret_post para provar que o segredo também não fica cru no banco)
  const regRes = await fetch(asDoc.registration_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'IA Fluxo DCR',
      redirect_uris: ['https://dcr-ia.exemplo/callback'],
      token_endpoint_auth_method: 'client_secret_post',
    }),
  });
  assert.equal(regRes.status, 201);
  const regBody = await regRes.json();
  assert.ok(regBody.client_id && regBody.client_secret);
  rawSecrets.push(regBody.client_secret);

  // 3. GET /api/oauth/authorize -> 302 /conectar-ia/autorizar?pedido=<id>
  const authRes = await fetch(
    `${asDoc.authorization_endpoint}?response_type=code&client_id=${encodeURIComponent(regBody.client_id)}&redirect_uri=${encodeURIComponent('https://dcr-ia.exemplo/callback')}&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=state_dcr_1&scope=${encodeURIComponent('routine:read routine:write offline_access')}&resource=${encodeURIComponent(resource)}`,
    { redirect: 'manual' },
  );
  assert.equal(authRes.status, 302);
  const authLoc = authRes.headers.get('location');
  assert.match(authLoc, /^\/conectar-ia\/autorizar\?pedido=/);
  const pedidoX = new URL(authLoc, srv.base).searchParams.get('pedido');

  // Login da conta X (titular) e criação + login da conta Y no banco real
  const cookieX = await loginWithPassword(srv.base, { password: srv.password });
  const db = new Database(srv.dbPath);
  t.after(() => db.close());

  const userX = db.prepare('SELECT id FROM praxis_users WHERE legacy_owner = 1').get();
  assert.ok(userX);
  const passY = 'senha-conta-y-456';
  db.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, 0, 0)',
  ).run('conta-y', 'maria', bcrypt.hashSync(passY, 10), 'Maria');
  acceptTermsInDb(db, 'conta-y'); // conta inserida por SQL nasce sem o aceite (FROZEN 12.10)
  const cookieY = await loginWithPassword(srv.base, { username: 'maria', password: passY });

  // 4. Sessão X abre o pedido -> 200; sessão Y tenta abrir o mesmo pedido -> 404 request_not_found
  const openX = await fetch(`${srv.base}/api/oauth/requests/${encodeURIComponent(pedidoX)}`, {
    headers: { cookie: cookieX },
  });
  assert.equal(openX.status, 200);
  const openXBody = await openX.json();
  assert.equal(openXBody.client.name, 'IA Fluxo DCR');
  assert.equal(openXBody.client.kind, 'dcr');
  assert.equal(openXBody.client.verified, false);
  assert.equal(openXBody.client.client_id_host, 'dcr-ia.exemplo');
  // FROZEN 11.1: redirect agora inclui display.
  assert.deepEqual(openXBody.redirect, { kind: 'https', label: 'dcr-ia.exemplo', display: 'dcr-ia.exemplo' });

  const openY = await fetch(`${srv.base}/api/oauth/requests/${encodeURIComponent(pedidoX)}`, {
    headers: { cookie: cookieY },
  });
  assert.equal(openY.status, 404);
  assert.equal((await openY.json()).code, 'request_not_found');

  // 5. Sessão X aprova o pedido
  const decideX = await fetch(`${srv.base}/api/oauth/requests/${encodeURIComponent(pedidoX)}/decision`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: cookieX,
      'x-praxis-csrf': openXBody.csrf,
    },
    body: JSON.stringify({
      approve: true,
      scopes: ['routine:read', 'routine:write', 'offline_access'],
    }),
  });
  assert.equal(decideX.status, 200);
  const decideXBody = await decideX.json();
  const redirectUrl = new URL(decideXBody.redirect);
  const code = redirectUrl.searchParams.get('code');
  assert.ok(code);
  assert.equal(redirectUrl.searchParams.get('state'), 'state_dcr_1');
  assert.equal(redirectUrl.searchParams.get('iss'), asDoc.issuer);
  rawSecrets.push(code);

  // 6. POST /api/oauth/token (authorization_code)
  const tokRes = await fetch(asDoc.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      code_verifier: VERIFIER,
      redirect_uri: 'https://dcr-ia.exemplo/callback',
      client_id: regBody.client_id,
      client_secret: regBody.client_secret,
      resource,
    }).toString(),
  });
  assert.equal(tokRes.status, 200);
  const tok1 = await tokRes.json();
  assert.match(tok1.access_token, /^pxa_/);
  assert.match(tok1.refresh_token, /^pxr_/);
  rawSecrets.push(tok1.access_token, tok1.refresh_token);

  // 7. verifyAccessToken aprovado como conta X e NUNCA como conta Y
  const verified1 = verifyAccessToken(db, tok1.access_token, { resource });
  assert.ok(verified1);
  assert.equal(verified1.user.id, userX.id);
  assert.notEqual(verified1.user.id, 'conta-y');
  assert.equal(verified1.clientId, regBody.client_id);
  assert.deepEqual(verified1.scopes, ['routine:read', 'routine:write', 'offline_access']);

  // Conexões da conta Y não veem nada da conta X
  const connY = await (await fetch(`${srv.base}/api/oauth/connections`, { headers: { cookie: cookieY } })).json();
  assert.deepEqual(connY.connections, []);
  const connX = await (await fetch(`${srv.base}/api/oauth/connections`, { headers: { cookie: cookieX } })).json();
  assert.equal(connX.connections.length, 1);
  assert.equal(connX.connections[0].client_id, regBody.client_id);
  assert.ok(connX.connections[0].last_used_at);

  // 8. Refresh rotaciona par e novo access_token verifica como X
  const refRes = await fetch(asDoc.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: tok1.refresh_token,
      client_id: regBody.client_id,
      client_secret: regBody.client_secret,
    }).toString(),
  });
  assert.equal(refRes.status, 200);
  const tok2 = await refRes.json();
  assert.notEqual(tok2.access_token, tok1.access_token);
  assert.notEqual(tok2.refresh_token, tok1.refresh_token);
  rawSecrets.push(tok2.access_token, tok2.refresh_token);

  const verified2 = verifyAccessToken(db, tok2.access_token, { resource });
  assert.ok(verified2);
  assert.equal(verified2.user.id, userX.id);

  // 9. POST /api/oauth/revoke derruba a família inteira e verifyAccessToken recusa
  const revRes = await fetch(asDoc.revocation_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      token: tok2.refresh_token,
      client_id: regBody.client_id,
      client_secret: regBody.client_secret,
    }).toString(),
  });
  assert.equal(revRes.status, 200);
  assert.equal(verifyAccessToken(db, tok1.access_token, { resource }), null);
  assert.equal(verifyAccessToken(db, tok2.access_token, { resource }), null);

  // 10. Varredura final no banco real e nos logs do servidor: zero token/código/segredo cru
  scanOAuthTablesForRawSecrets(db, rawSecrets);
  const serverLog = srv.log();
  for (const secret of rawSecrets) {
    assert.equal(serverLog.includes(secret), false, 'segredo/token/código cru vazou no log do servidor');
  }
});

test('A7 fluxo completo pelo CIMD (busca injetada), duas contas e varredura final sem segredo cru', async (t) => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  initAuthSchema(db);
  ensureOAuthTables(db);

  db.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, 1, 0)',
  ).run('conta-x', 'jota', 'h1', 'João Victor');
  db.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, 0, 0)',
  ).run('conta-y', 'maria', 'h2', 'Maria');
  acceptTermsInDb(db, 'conta-y'); // conta inserida por SQL nasce sem o aceite (FROZEN 12.10)

  const cimdClientId = 'https://claude.ai/.well-known/oauth-client.json';
  const cimdRedirect = 'https://claude.ai/api/mcp/auth_callback';
  let cimdFetches = 0;
  const fetchCimd = async (url) => {
    cimdFetches += 1;
    return {
      client_id: url,
      client_name: 'Claude',
      redirect_uris: [cimdRedirect],
    };
  };

  const app = express();
  app.use(express.json());
  app.use('/.well-known', createWellKnownRouter({ controlDb: db }));
  app.use(['/api/oauth', '/api/mcp'], requireMcpEnabled);
  app.use(createApiAuthMiddleware({ db, apiKey: 'chave-teste' }));
  app.use('/api/oauth', createOAuthRouter({ controlDb: db, fetchCimd }));

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  const resource = `${base}/api/mcp`;

  withEnv(t, {
    PRAXIS_MCP: '1',
    PRAXIS_MCP_ACCOUNTS: 'all',
    PRAXIS_PUBLIC_ORIGIN: base,
    PRAXIS_WEB_AUTH: '1',
  });

  // Cria sessões reais (praxis_sid) no banco para X e Y
  const makeCookie = (userId) => {
    let header = '';
    createSession(db, userId, { setHeader: (_k, v) => { header = v; } }, { secureCookie: false });
    return header.split(';')[0];
  };
  const cookieX = makeCookie('conta-x');
  const cookieY = makeCookie('conta-y');
  const rawSecrets = [];

  // 1. authorize pelo CIMD -> dispara busca injetada e cacheia
  const authRes = await fetch(
    `${base}/api/oauth/authorize?response_type=code&client_id=${encodeURIComponent(cimdClientId)}&redirect_uri=${encodeURIComponent(cimdRedirect)}&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=st_cimd&scope=${encodeURIComponent('routine:read offline_access')}`,
    { redirect: 'manual' },
  );
  assert.equal(authRes.status, 302);
  assert.equal(cimdFetches, 1);
  const pedidoId = new URL(authRes.headers.get('location'), base).searchParams.get('pedido');

  // 2. X abre pedido -> 200; Y tenta abrir -> 404
  const openX = await fetch(`${base}/api/oauth/requests/${encodeURIComponent(pedidoId)}`, {
    headers: { cookie: cookieX },
  });
  assert.equal(openX.status, 200);
  const openXBody = await openX.json();
  // FROZEN 11.1: client agora inclui kind e verified (claude.ai é IA verificada).
  assert.deepEqual(openXBody.client, { name: 'Claude', kind: 'cimd', verified: true, client_id_host: 'claude.ai' });

  const openY = await fetch(`${base}/api/oauth/requests/${encodeURIComponent(pedidoId)}`, {
    headers: { cookie: cookieY },
  });
  assert.equal(openY.status, 404);
  assert.equal((await openY.json()).code, 'request_not_found');

  // 3. X aprova -> recebe code
  const decX = await fetch(`${base}/api/oauth/requests/${encodeURIComponent(pedidoId)}/decision`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: cookieX,
      'x-praxis-csrf': openXBody.csrf,
    },
    body: JSON.stringify({ approve: true, scopes: ['routine:read', 'offline_access'] }),
  });
  assert.equal(decX.status, 200);
  const code = new URL((await decX.json()).redirect).searchParams.get('code');
  assert.ok(code);
  rawSecrets.push(code);

  // 4. Token (authorization_code) -> access + refresh
  const tok1 = await (await fetch(`${base}/api/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      code_verifier: VERIFIER,
      redirect_uri: cimdRedirect,
      client_id: cimdClientId,
      resource,
    }).toString(),
  })).json();
  assert.match(tok1.access_token, /^pxa_/);
  assert.match(tok1.refresh_token, /^pxr_/);
  rawSecrets.push(tok1.access_token, tok1.refresh_token);

  const verified1 = verifyAccessToken(db, tok1.access_token, { resource });
  assert.ok(verified1);
  assert.equal(verified1.user.id, 'conta-x');
  assert.notEqual(verified1.user.id, 'conta-y');

  // 5. Refresh -> novo par
  const tok2 = await (await fetch(`${base}/api/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: tok1.refresh_token,
      client_id: cimdClientId,
    }).toString(),
  })).json();
  assert.match(tok2.access_token, /^pxa_/);
  assert.match(tok2.refresh_token, /^pxr_/);
  rawSecrets.push(tok2.access_token, tok2.refresh_token);
  assert.ok(verifyAccessToken(db, tok2.access_token, { resource }));

  // 6. Revoke -> derruba família e verifyAccessToken recusa
  const rev = await fetch(`${base}/api/oauth/revoke`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: tok2.access_token }).toString(),
  });
  assert.equal(rev.status, 200);
  assert.equal(verifyAccessToken(db, tok1.access_token, { resource }), null);
  assert.equal(verifyAccessToken(db, tok2.access_token, { resource }), null);

  // 7. Varredura final nas 6 tabelas OAuth: zero segredo/token/código cru
  scanOAuthTablesForRawSecrets(db, rawSecrets);
});
