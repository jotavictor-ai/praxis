import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import Database from 'better-sqlite3';
import express from 'express';
import { initAuthSchema } from './praxisAuth.js';
import { ensureOAuthTables } from './lib/oauth/schema.js';
import { issueTokenPair, verifyAccessToken } from './lib/oauth/tokens.js';
import { upsertCimdClient, registerDcrClient } from './lib/oauth/store.js';
import { createOAuthRouter } from './routes/oauth.js';

const ORIGIN = 'https://dopraxis.vercel.app';
const RESOURCE = `${ORIGIN}/api/mcp`;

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
  ).run('demo-1', 'visita-9999', 'h3', 'Demo', 0, 1);
  return db;
}

async function startConnApp(t, { controlDb, now } = {}) {
  const app = express();
  app.use(express.json());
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
  app.use('/api/oauth', createOAuthRouter({ controlDb, now }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();
  return `http://127.0.0.1:${port}`;
}

test('A6 connections: exige sessão (403 needs_session, demo_account, mcp_not_enabled) e responde formato FROZEN §3', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN, PRAXIS_MCP_ACCOUNTS: 'owner' });
  const db = setupDb(t);
  let nowMs = Date.parse('2026-12-11T18:00:00.000Z');
  const base = await startConnApp(t, { controlDb: db, now: () => nowMs });

  // Chave de agente -> 403 needs_session (GET e DELETE)
  const byKey = await fetch(`${base}/api/oauth/connections`, { headers: { 'x-test-auth': 'api_key' } });
  assert.equal(byKey.status, 403);
  assert.equal(byKey.headers.get('cache-control'), 'no-store');
  assert.equal((await byKey.json()).code, 'needs_session');

  const delByKey = await fetch(`${base}/api/oauth/connections/pxc_qualquer`, {
    method: 'DELETE',
    headers: { 'x-test-auth': 'api_key' },
  });
  assert.equal(delByKey.status, 403);
  assert.equal((await delByKey.json()).code, 'needs_session');

  // Demo -> 403 demo_account
  const byDemo = await fetch(`${base}/api/oauth/connections`, { headers: { 'x-test-auth': 'session:demo-1' } });
  assert.equal(byDemo.status, 403);
  assert.equal((await byDemo.json()).code, 'demo_account');

  // Conta não liberada -> 403 mcp_not_enabled
  const byMember = await fetch(`${base}/api/oauth/connections`, { headers: { 'x-test-auth': 'session:member-1' } });
  assert.equal(byMember.status, 403);
  assert.equal((await byMember.json()).code, 'mcp_not_enabled');

  // Titular sem conexões -> lista vazia e endpoint = mcpResource()
  const emptyRes = await fetch(`${base}/api/oauth/connections`, { headers: { 'x-test-auth': 'session:owner-1' } });
  assert.equal(emptyRes.status, 200);
  assert.equal(emptyRes.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await emptyRes.json(), { endpoint: RESOURCE, connections: [] });
});

test('A6 connections: lista por conta com last_used_at isolado e DELETE revoga tokens (verifyAccessToken recusado)', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN, PRAXIS_MCP_ACCOUNTS: 'all' });
  const db = setupDb(t);
  let nowMs = Date.parse('2026-12-11T18:00:00.000Z');
  const base = await startConnApp(t, { controlDb: db, now: () => nowMs });

  const cimdId = 'https://chatgpt.com/.well-known/oauth-client.json';
  upsertCimdClient(db, {
    client_id: cimdId,
    client_name: 'ChatGPT',
    client_uri: null,
    logo_uri: null,
    redirect_uris: ['https://chatgpt.com/cb'],
  }, { now: () => nowMs });

  const { client: dcrClient } = registerDcrClient(db, {
    client_name: 'Claude Local',
    redirect_uris: ['http://127.0.0.1/cb'],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs });

  const tCreated = new Date(nowMs).toISOString();
  db.prepare(
    'INSERT INTO praxis_oauth_grants (user_id, client_id, scope, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
  ).run('owner-1', cimdId, 'routine:read routine:write offline_access', tCreated, tCreated);
  db.prepare(
    'INSERT INTO praxis_oauth_grants (user_id, client_id, scope, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
  ).run('owner-1', dcrClient.client_id, 'routine:read', tCreated, tCreated);
  db.prepare(
    'INSERT INTO praxis_oauth_grants (user_id, client_id, scope, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
  ).run('member-1', cimdId, 'routine:read', tCreated, tCreated);

  const ownerCimdPair = issueTokenPair(db, {
    userId: 'owner-1',
    clientId: cimdId,
    scope: 'routine:read routine:write offline_access',
    resource: RESOURCE,
    now: nowMs,
  });
  const memberCimdPair = issueTokenPair(db, {
    userId: 'member-1',
    clientId: cimdId,
    scope: 'routine:read',
    resource: RESOURCE,
    now: nowMs,
  });

  // Uso do token do titular atualiza last_used_at apenas para owner-1, nunca para member-1
  const tUsedMs = nowMs + 120_000;
  assert.ok(verifyAccessToken(db, ownerCimdPair.access_token, { resource: RESOURCE, now: tUsedMs }));
  assert.ok(verifyAccessToken(db, memberCimdPair.access_token, { resource: RESOURCE, now: nowMs + 60_000 }));

  const ownerList = await (await fetch(`${base}/api/oauth/connections`, {
    headers: { 'x-test-auth': 'session:owner-1' },
  })).json();
  assert.equal(ownerList.endpoint, RESOURCE);
  assert.equal(ownerList.connections.length, 2);

  const cimdEntry = ownerList.connections.find((c) => c.client_id === cimdId);
  const dcrEntry = ownerList.connections.find((c) => c.client_id === dcrClient.client_id);
  // FROZEN 11.1: cada conexão inclui host e verified além dos campos originais.
  assert.deepEqual(
    Object.keys(cimdEntry).sort(),
    ['client_id', 'created_at', 'host', 'last_used_at', 'name', 'scopes', 'verified'],
  );
  assert.equal(cimdEntry.name, 'ChatGPT');
  assert.equal(cimdEntry.host, 'chatgpt.com');
  assert.equal(cimdEntry.verified, true);
  assert.deepEqual(cimdEntry.scopes, ['routine:read', 'routine:write', 'offline_access']);
  assert.equal(cimdEntry.last_used_at, new Date(tUsedMs).toISOString());
  assert.equal(dcrEntry.name, 'Claude Local');
  assert.equal(dcrEntry.host, null);
  assert.equal(dcrEntry.verified, false);
  assert.deepEqual(dcrEntry.scopes, ['routine:read']);
  assert.equal(dcrEntry.last_used_at, null);

  // DELETE pelo titular usando client_id CIMD codificado na URL
  const delRes = await fetch(`${base}/api/oauth/connections/${encodeURIComponent(cimdId)}`, {
    method: 'DELETE',
    headers: { 'x-test-auth': 'session:owner-1' },
  });
  assert.equal(delRes.status, 200);
  assert.equal(delRes.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await delRes.json(), { ok: true });

  // Token antigo do titular não passa mais em verifyAccessToken!
  assert.equal(
    verifyAccessToken(db, ownerCimdPair.access_token, { resource: RESOURCE, now: tUsedMs + 1000 }),
    null,
  );
  // Concessão sumiu da lista do titular
  const afterDel = await (await fetch(`${base}/api/oauth/connections`, {
    headers: { 'x-test-auth': 'session:owner-1' },
  })).json();
  assert.deepEqual(afterDel.connections.map((c) => c.client_id), [dcrClient.client_id]);

  // Token e conexão da outra conta (member-1) para o MESMO cliente continuam intactos!
  assert.ok(verifyAccessToken(db, memberCimdPair.access_token, { resource: RESOURCE, now: tUsedMs + 1000 }));
  const memberList = await (await fetch(`${base}/api/oauth/connections`, {
    headers: { 'x-test-auth': 'session:member-1' },
  })).json();
  assert.equal(memberList.connections.length, 1);
  assert.equal(memberList.connections[0].client_id, cimdId);

  // Reconexão do mesmo cliente pelo titular após desconectar volta com last_used_at=null (sem herdar uso antigo)
  const tReconnect = new Date(tUsedMs + 60_000).toISOString();
  db.prepare(
    'INSERT INTO praxis_oauth_grants (user_id, client_id, scope, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
  ).run('owner-1', cimdId, 'routine:read', tReconnect, tReconnect);
  const reconnectedList = await (await fetch(`${base}/api/oauth/connections`, {
    headers: { 'x-test-auth': 'session:owner-1' },
  })).json();
  const reconnectedCimd = reconnectedList.connections.find((c) => c.client_id === cimdId);
  assert.equal(reconnectedCimd.last_used_at, null, 'reconexão não deve herdar last_used_at de token revogado anterior');
});

test('D2 connections (FROZEN 11.1, achado A1): DCR aprovado em evil.example mostra host evil.example e verified false; CIMD claude.ai mostra Claude e verified true', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN, PRAXIS_MCP_ACCOUNTS: 'all' });
  const db = setupDb(t);
  const nowMs = Date.parse('2026-12-11T18:00:00.000Z');
  const base = await startConnApp(t, { controlDb: db, now: () => nowMs });

  const { client: dcrSpoof } = registerDcrClient(db, {
    client_name: 'ChatGPT',
    redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect', 'https://evil.example/cb'],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs });

  const claudeCimdId = 'https://claude.ai/.well-known/oauth-client.json';
  upsertCimdClient(db, {
    client_id: claudeCimdId,
    client_name: 'Qualquer Nome Declarado',
    client_uri: null,
    logo_uri: null,
    redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
  }, { now: () => nowMs });

  const nowIso = new Date(nowMs).toISOString();
  db.prepare(
    'INSERT INTO praxis_oauth_grants (user_id, client_id, scope, redirect_uri, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('owner-1', dcrSpoof.client_id, 'routine:read', 'https://evil.example/cb', nowIso, nowIso);
  db.prepare(
    'INSERT INTO praxis_oauth_grants (user_id, client_id, scope, redirect_uri, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('owner-1', claudeCimdId, 'routine:read', 'https://claude.ai/api/mcp/auth_callback', nowIso, nowIso);

  const list = await (await fetch(`${base}/api/oauth/connections`, {
    headers: { 'x-test-auth': 'session:owner-1' },
  })).json();

  const evilConn = list.connections.find((c) => c.client_id === dcrSpoof.client_id);
  const claudeConn = list.connections.find((c) => c.client_id === claudeCimdId);
  assert.ok(evilConn && claudeConn);
  assert.equal(evilConn.name, 'ChatGPT');
  assert.equal(evilConn.host, 'evil.example');
  assert.equal(evilConn.verified, false);
  assert.equal(claudeConn.name, 'Claude');
  assert.equal(claudeConn.host, 'claude.ai');
  assert.equal(claudeConn.verified, true);
});
