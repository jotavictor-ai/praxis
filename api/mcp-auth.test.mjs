/**
 * Unidade B1 · Portão Bearer do MCP (/api/mcp):
 * - Authorization: Bearer obrigatório via verifyAccessToken + mcpResource()
 * - 401 com WWW-Authenticate exato (com error="invalid_token" apenas quando veio token)
 * - GET e DELETE respondem 405 com Allow: POST
 * - req.praxisAuth = { type: 'mcp', user, client_id }, nunca session
 * - requestLog registra auth: 'mcp' e client_id, nunca o token
 * - Limite de 120 leituras e 30 escritas por minuto por conta e cliente -> 429 com Retry-After
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import Database from 'better-sqlite3';
import { initAuthSchema, LEGACY_OWNER } from './praxisAuth.js';
import { ensureOAuthTables } from './lib/oauth/schema.js';
import { issueTokenPair } from './lib/oauth/tokens.js';
import { createRequestLog, routeShape } from './lib/requestLog.js';
import { createMcpRouter } from './routes/mcp.js';
import { startTestServer } from './test-support/helpers.mjs';
import { acceptTermsInDb } from './test-support/terms.mjs';

const ORIGIN = 'https://dopraxis.vercel.app';
const RESOURCE = `${ORIGIN}/api/mcp`;
const EXPECTED_METADATA_URL = `${ORIGIN}/.well-known/oauth-protected-resource/api/mcp`;
const CLIENT_A = 'https://ia-a.exemplo/client.json';
const CLIENT_B = 'https://ia-b.exemplo/client.json';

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

async function setupMcpGate(t, { env = {} } = {}) {
  withEnv(t, {
    PRAXIS_MCP: '1',
    PRAXIS_MCP_ACCOUNTS: 'all',
    PRAXIS_PUBLIC_ORIGIN: ORIGIN,
    ...env,
  });

  const controlDb = new Database(':memory:');
  initAuthSchema(controlDb);
  ensureOAuthTables(controlDb);

  controlDb.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('owner-1', 'jota', 'hash-1', 'João Victor', 1, 0);
  controlDb.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('user-2', 'maria', 'hash-2', 'Maria', 0, 0);
  acceptTermsInDb(controlDb, 'user-2'); // conta inserida por SQL nasce sem o aceite (FROZEN 12.10)
  controlDb.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('demo-1', 'visita-abcd1234', 'hash-3', 'Visitante', 0, 1);

  let currentNow = Date.parse('2026-12-11T18:00:00.000Z');
  const now = () => currentNow;
  const setNow = (ms) => { currentNow = ms; };

  const logLines = [];
  const capturedAuth = [];
  const app = express();
  app.use(createRequestLog({ version: 'test-b1', write: (line) => logLines.push(line) }));
  app.use(express.json());
  app.use(
    '/api/mcp',
    createMcpRouter({
      controlDb,
      tenant: null,
      services: {},
      now,
      handlePost: (req, res) => {
        capturedAuth.push({ auth: req.praxisAuth, owner: req.praxisOwner });
        res.set('Cache-Control', 'no-store');
        return res.status(200).json({ ok: true, authType: req.praxisAuth?.type, clientId: req.praxisAuth?.client_id });
      },
    }),
  );

  const server = await startTestServer(app);
  t.after(async () => {
    await server.close();
    controlDb.close();
  });

  const issue = (userId, clientId = CLIENT_A, scope = 'routine:read routine:write', resource = RESOURCE) =>
    issueTokenPair(controlDb, { userId, clientId, scope, resource, now: currentNow });

  const entries = () => logLines.map((line) => JSON.parse(line.replace(/^\[req\] /, '')));

  return {
    base: server.base,
    controlDb,
    now,
    setNow,
    issue,
    logLines,
    entries,
    capturedAuth,
  };
}

test('B1: GET e DELETE em /api/mcp respondem 405 com Allow: POST e Cache-Control: no-store', async (t) => {
  const { base, issue } = await setupMcpGate(t);
  const { access_token: token } = issue('owner-1');

  for (const method of ['GET', 'DELETE']) {
    const anon = await fetch(`${base}/api/mcp`, { method });
    assert.equal(anon.status, 405, `${method} anônimo deveria dar 405`);
    assert.equal(anon.headers.get('allow'), 'POST');
    assert.equal(anon.headers.get('cache-control'), 'no-store');

    const authed = await fetch(`${base}/api/mcp`, {
      method,
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(authed.status, 405, `${method} autenticado deveria dar 405`);
    assert.equal(authed.headers.get('allow'), 'POST');
    assert.equal(authed.headers.get('cache-control'), 'no-store');
  }
});

test('B1: sem Authorization ou esquema não-Bearer dá 401 com WWW-Authenticate sem error=invalid_token', async (t) => {
  const { base } = await setupMcpGate(t);

  const cases = [
    ['sem header', {}],
    ['esquema Basic', { authorization: 'Basic dXNlcjpwYXNz' }],
    ['Bearer vazio', { authorization: 'Bearer   ' }],
  ];

  for (const [label, headers] of cases) {
    const res = await fetch(`${base}/api/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    });
    assert.equal(res.status, 401, label);
    assert.equal(res.headers.get('cache-control'), 'no-store', label);
    assert.equal(
      res.headers.get('www-authenticate'),
      `Bearer resource_metadata="${EXPECTED_METADATA_URL}"`,
      label,
    );
  }
});

test('B1: token inválido, vencido, de outro resource, demo ou conta fora de PRAXIS_MCP_ACCOUNTS dá 401 com error="invalid_token"', async (t) => {
  const { base, issue, setNow, now } = await setupMcpGate(t);

  const expired = issue('owner-1');
  const wrongResource = issue('owner-1', CLIENT_A, 'routine:read', 'https://outro.exemplo/api/mcp');
  const demo = issue('demo-1');
  const member = issue('user-2');

  const expectedHeader = `Bearer resource_metadata="${EXPECTED_METADATA_URL}", error="invalid_token"`;

  // Token desconhecido
  const bogus = await fetch(`${base}/api/mcp`, {
    method: 'POST',
    headers: { authorization: 'Bearer pxa_token_falso_que_nao_existe', 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
  });
  assert.equal(bogus.status, 401);
  assert.equal(bogus.headers.get('www-authenticate'), expectedHeader);
  assert.equal(bogus.headers.get('cache-control'), 'no-store');

  // Resource diferente
  const badRes = await fetch(`${base}/api/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${wrongResource.access_token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
  });
  assert.equal(badRes.status, 401);
  assert.equal(badRes.headers.get('www-authenticate'), expectedHeader);

  // Conta demo
  const demoRes = await fetch(`${base}/api/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${demo.access_token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
  });
  assert.equal(demoRes.status, 401);
  assert.equal(demoRes.headers.get('www-authenticate'), expectedHeader);

  // Conta fora de PRAXIS_MCP_ACCOUNTS
  process.env.PRAXIS_MCP_ACCOUNTS = 'owner';
  const disallowed = await fetch(`${base}/api/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${member.access_token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
  });
  assert.equal(disallowed.status, 401);
  assert.equal(disallowed.headers.get('www-authenticate'), expectedHeader);
  process.env.PRAXIS_MCP_ACCOUNTS = 'all';

  // Token vencido
  setNow(now() + 3600 * 1000);
  const expRes = await fetch(`${base}/api/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${expired.access_token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
  });
  assert.equal(expRes.status, 401);
  assert.equal(expRes.headers.get('www-authenticate'), expectedHeader);
});

test('B1: Bearer válido popula req.praxisAuth={type:"mcp", user, client_id} (nunca session) e requestLog grava client_id sem token', async (t) => {
  const { base, issue, capturedAuth, entries, logLines } = await setupMcpGate(t);
  const ownerTok = issue('owner-1', CLIENT_A);
  const memberTok = issue('user-2', CLIENT_B);

  const resOwner = await fetch(`${base}/api/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${ownerTok.access_token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
  });
  assert.equal(resOwner.status, 200);

  const resMember = await fetch(`${base}/api/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${memberTok.access_token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }),
  });
  assert.equal(resMember.status, 200);

  assert.equal(capturedAuth.length, 2);
  assert.equal(capturedAuth[0].auth.type, 'mcp');
  assert.notEqual(capturedAuth[0].auth.type, 'session');
  assert.equal(capturedAuth[0].auth.user.id, 'owner-1');
  assert.equal(capturedAuth[0].auth.client_id, CLIENT_A);
  assert.equal(capturedAuth[0].owner, LEGACY_OWNER);

  assert.equal(capturedAuth[1].auth.type, 'mcp');
  assert.equal(capturedAuth[1].auth.user.id, 'user-2');
  assert.equal(capturedAuth[1].auth.client_id, CLIENT_B);
  assert.equal(capturedAuth[1].owner, 'user-2');

  const logged = entries();
  assert.equal(logged.length, 2);
  assert.equal(routeShape('/api/mcp'), '/api/mcp');
  assert.equal(logged[0].route, '/api/mcp');
  assert.equal(logged[0].auth, 'mcp');
  assert.equal(logged[0].client_id, CLIENT_A);
  assert.equal(logged[0].scope, 'legacy');
  assert.equal(logged[1].auth, 'mcp');
  assert.equal(logged[1].client_id, CLIENT_B);

  // Nenhum token ou segredo no log
  const rawLogs = logLines.join('\n');
  assert.equal(rawLogs.includes(ownerTok.access_token), false, 'access_token vazou no log');
  assert.equal(rawLogs.includes(memberTok.access_token), false, 'access_token vazou no log');
  assert.equal(rawLogs.includes('pxa_'), false, 'prefixo de token vazou no log');
});

test('B1: limite de 120 leituras e 30 escritas por minuto por conta e cliente devolve 429 com Retry-After', async (t) => {
  const { base, issue, setNow, now } = await setupMcpGate(t);
  const ownerClientA = issue('owner-1', CLIENT_A);
  const ownerClientB = issue('owner-1', CLIENT_B);
  const memberClientA = issue('user-2', CLIENT_A);

  const post = (token, body) =>
    fetch(`${base}/api/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  const readCall = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'praxis.tasks.list', arguments: {} } };
  const writeCall = { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'praxis.tasks.create', arguments: { title: 'Teste' } } };

  // 120 leituras passam; a 121ª dá 429 com Retry-After
  for (let i = 0; i < 120; i += 1) {
    const r = await post(ownerClientA.access_token, readCall);
    assert.equal(r.status, 200, `leitura ${i + 1} deveria passar`);
  }
  const read121 = await post(ownerClientA.access_token, readCall);
  assert.equal(read121.status, 429);
  assert.equal(read121.headers.get('cache-control'), 'no-store');
  const retryRead = Number(read121.headers.get('retry-after'));
  assert.ok(Number.isInteger(retryRead) && retryRead >= 1 && retryRead <= 60, `Retry-After inválido: ${retryRead}`);

  // Escritas da mesma conta+cliente têm cota independente (30 passam; 31ª dá 429)
  for (let i = 0; i < 30; i += 1) {
    const w = await post(ownerClientA.access_token, writeCall);
    assert.equal(w.status, 200, `escrita ${i + 1} deveria passar`);
  }
  const write31 = await post(ownerClientA.access_token, writeCall);
  assert.equal(write31.status, 429);
  const retryWrite = Number(write31.headers.get('retry-after'));
  assert.ok(Number.isInteger(retryWrite) && retryWrite >= 1 && retryWrite <= 60, `Retry-After inválido: ${retryWrite}`);

  // Outro cliente da mesma conta e mesma IA em outra conta não são afetados
  assert.equal((await post(ownerClientB.access_token, readCall)).status, 200);
  assert.equal((await post(ownerClientB.access_token, writeCall)).status, 200);
  assert.equal((await post(memberClientA.access_token, readCall)).status, 200);
  assert.equal((await post(memberClientA.access_token, writeCall)).status, 200);

  // Após 60 segundos, a janela limpa e volta a aceitar
  setNow(now() + 60_000);
  assert.equal((await post(ownerClientA.access_token, readCall)).status, 200);
  assert.equal((await post(ownerClientA.access_token, writeCall)).status, 200);
});
