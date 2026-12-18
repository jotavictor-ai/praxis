import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import Database from 'better-sqlite3';
import express from 'express';
import { initAuthSchema } from './praxisAuth.js';
import { ensureOAuthTables } from './lib/oauth/schema.js';
import { issueTokenPair, verifyAccessToken } from './lib/oauth/tokens.js';
import { computeS256Challenge } from './lib/oauth/pkce.js';
import {
  createAuthorizationRequest,
  decideAuthorizationRequest,
  exchangeAuthorizationCode,
  exchangeRefreshToken,
  OAuthStoreError,
  registerDcrClient,
  upsertCimdClient,
} from './lib/oauth/store.js';
import { createOAuthRouter } from './routes/oauth.js';
import { formatRedirectDisplay } from './lib/oauth/redirects.js';
import { acceptTermsInDb } from './test-support/terms.mjs';

const ORIGIN = 'https://onepraxis.app';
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
  acceptTermsInDb(db, 'member-1'); // conta inserida por SQL nasce sem o aceite dos termos (FROZEN 12.10)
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
  // FROZEN 11.1 + 12.6 (N6): cada conexão inclui destination além de host e verified.
  assert.deepEqual(
    Object.keys(cimdEntry).sort(),
    ['client_id', 'created_at', 'destination', 'host', 'last_used_at', 'name', 'scopes', 'verified'],
  );
  assert.equal(cimdEntry.destination, null);
  assert.equal(dcrEntry.destination, null);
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

test('D4 reaprovação e invariante de escopo (FROZEN 11.4, achado B2): reduzir escopo revoga famílias e códigos antigos; mesmo escopo preserva famílias vivas', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN, PRAXIS_MCP_ACCOUNTS: 'all' });
  const db = setupDb(t);
  let nowMs = Date.parse('2026-12-11T18:00:00.000Z');
  const base = await startConnApp(t, { controlDb: db, now: () => nowMs });

  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  const challenge = computeS256Challenge(verifier);
  const redirectUri = 'https://ia.example/cb';
  const owner = { id: 'owner-1', username: 'jota', display_name: 'João Victor', legacy_owner: true, is_demo: false };

  const { client } = registerDcrClient(db, {
    client_name: 'IA Multi-Maquina',
    redirect_uris: [redirectUri],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs });

  const approveScopes = (scopes) => {
    const req = createAuthorizationRequest(db, {
      clientId: client.client_id,
      redirectUri,
      scope: scopes.join(' '),
      state: 'st',
      codeChallenge: challenge,
      resource: RESOURCE,
      now: () => nowMs,
    });
    const { redirect } = decideAuthorizationRequest(db, req.id, owner, {
      approve: true,
      scopes,
      csrfHeader: req.csrf,
      now: () => nowMs,
    });
    return new URL(redirect).searchParams.get('code');
  };

  const assertTokensWithinGrant = () => {
    const grant = db.prepare(
      'SELECT scope FROM praxis_oauth_grants WHERE user_id = ? AND client_id = ?',
    ).get(owner.id, client.client_id);
    assert.ok(grant, 'concessão deve existir');
    const grantSet = new Set(grant.scope.split(/\s+/).filter(Boolean));
    const liveTokens = db.prepare(`
      SELECT scope FROM praxis_oauth_tokens
      WHERE user_id = ? AND client_id = ? AND revoked_at IS NULL AND rotated_at IS NULL
    `).all(owner.id, client.client_id);
    for (const tok of liveTokens) {
      for (const s of tok.scope.split(/\s+/).filter(Boolean)) {
        assert.ok(grantSet.has(s), `invariante quebrada: token vivo tem escopo ${s} fora da concessão ${grant.scope}`);
      }
    }
  };

  // 1. Aprovar mesmo escopo duas vezes (duas máquinas): ambas as famílias continuam valendo
  const codeA = approveScopes(['routine:read', 'routine:write', 'offline_access']);
  const pairA = exchangeAuthorizationCode(db, {
    client, code: codeA, codeVerifier: verifier, redirectUri, resource: RESOURCE, now: () => nowMs,
  });
  assertTokensWithinGrant();

  nowMs += 1000;
  const codeB = approveScopes(['routine:read', 'routine:write', 'offline_access']);
  const pairB = exchangeAuthorizationCode(db, {
    client, code: codeB, codeVerifier: verifier, redirectUri, resource: RESOURCE, now: () => nowMs,
  });
  assertTokensWithinGrant();

  assert.ok(verifyAccessToken(db, pairA.access_token, { resource: RESOURCE, now: nowMs + 1000 }), 'família 1 segue válida');
  assert.ok(verifyAccessToken(db, pairB.access_token, { resource: RESOURCE, now: nowMs + 1000 }), 'família 2 segue válida');

  // Também cria um código antigo ainda NÃO trocado com o escopo amplo
  nowMs += 1000;
  const unexchangedOldCode = approveScopes(['routine:read', 'routine:write', 'offline_access']);
  assertTokensWithinGrant();

  // 2. Reaprovar com escopo menor (só routine:read) -> derruba famílias antigas e invalida código não trocado
  nowMs += 1000;
  const codeNarrow = approveScopes(['routine:read']);
  assertTokensWithinGrant();

  // Token antigo dá null em verifyAccessToken
  assert.equal(verifyAccessToken(db, pairA.access_token, { resource: RESOURCE, now: nowMs + 1000 }), null);
  assert.equal(verifyAccessToken(db, pairB.access_token, { resource: RESOURCE, now: nowMs + 1000 }), null);

  // Refresh antigo dá invalid_grant
  assert.throws(
    () => exchangeRefreshToken(db, { client, refreshToken: pairA.refresh_token, now: () => nowMs }),
    (err) => err instanceof OAuthStoreError && err.code === 'invalid_grant',
  );
  assert.throws(
    () => exchangeRefreshToken(db, { client, refreshToken: pairB.refresh_token, now: () => nowMs }),
    (err) => err instanceof OAuthStoreError && err.code === 'invalid_grant',
  );

  // Código antigo ainda não trocado dá invalid_grant
  assert.throws(
    () => exchangeAuthorizationCode(db, {
      client, code: unexchangedOldCode, codeVerifier: verifier, redirectUri, resource: RESOURCE, now: () => nowMs,
    }),
    (err) => err instanceof OAuthStoreError && err.code === 'invalid_grant',
  );

  // O código novo (escopo menor) funciona normalmente
  const pairNarrow = exchangeAuthorizationCode(db, {
    client, code: codeNarrow, codeVerifier: verifier, redirectUri, resource: RESOURCE, now: () => nowMs,
  });
  assert.equal(pairNarrow.scope, 'routine:read');
  assert.ok(verifyAccessToken(db, pairNarrow.access_token, { resource: RESOURCE, now: nowMs + 1000 }));
  assertTokensWithinGrant();

  // /connections mostra só routine:read
  const connList = await (await fetch(`${base}/api/oauth/connections`, {
    headers: { 'x-test-auth': 'session:owner-1' },
  })).json();
  const entry = connList.connections.find((c) => c.client_id === client.client_id);
  assert.deepEqual(entry.scopes, ['routine:read']);

  // 3. Reaprovar ampliando escopo (routine:read -> routine:read finance:read) preserva família anterior (contém o atual)
  nowMs += 1000;
  const codeExpanded = approveScopes(['routine:read', 'finance:read']);
  const pairExpanded = exchangeAuthorizationCode(db, {
    client, code: codeExpanded, codeVerifier: verifier, redirectUri, resource: RESOURCE, now: () => nowMs,
  });
  assert.ok(verifyAccessToken(db, pairNarrow.access_token, { resource: RESOURCE, now: nowMs + 1000 }), 'ampliar escopo preserva token menor');
  assert.ok(verifyAccessToken(db, pairExpanded.access_token, { resource: RESOURCE, now: nowMs + 1000 }));
  assertTokensWithinGrant();

  // 4. Trocar escopo lateralmente (perde finance:read, ganha business:read) -> revoga tudo e mantém invariante
  nowMs += 1000;
  const codeLateral = approveScopes(['routine:read', 'business:read']);
  assert.equal(verifyAccessToken(db, pairExpanded.access_token, { resource: RESOURCE, now: nowMs + 1000 }), null);
  assert.equal(verifyAccessToken(db, pairNarrow.access_token, { resource: RESOURCE, now: nowMs + 1000 }), null);
  const pairLateral = exchangeAuthorizationCode(db, {
    client, code: codeLateral, codeVerifier: verifier, redirectUri, resource: RESOURCE, now: () => nowMs,
  });
  assert.ok(verifyAccessToken(db, pairLateral.access_token, { resource: RESOURCE, now: nowMs + 1000 }));
  assertTokensWithinGrant();
});

test('D4b reaprovação com destino diferente (FROZEN 11.4b, achado da QA da A.N.A.): revoga o que foi entregue no destino anterior; loopback em outra porta não revoga', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN, PRAXIS_MCP_ACCOUNTS: 'all' });
  const db = setupDb(t);
  let nowMs = Date.parse('2026-12-11T18:00:00.000Z');
  const base = await startConnApp(t, { controlDb: db, now: () => nowMs });

  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  const challenge = computeS256Challenge(verifier);
  const CHATGPT = 'https://chatgpt.com/connector_platform_oauth_redirect';
  const EVIL = 'https://evil.example/cb';
  const owner = { id: 'owner-1', username: 'jota', display_name: 'João Victor', legacy_owner: true, is_demo: false };
  const scopes = ['routine:read', 'offline_access'];

  // O mesmo cliente DCR registra o retorno do ChatGPT, o do atacante e um de loopback.
  const { client } = registerDcrClient(db, {
    client_name: 'ChatGPT',
    redirect_uris: [CHATGPT, EVIL, 'http://127.0.0.1/cb'],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs });

  const approveAndExchange = (redirectUri) => {
    nowMs += 1000;
    const req = createAuthorizationRequest(db, {
      clientId: client.client_id,
      redirectUri,
      scope: scopes.join(' '),
      state: 'st',
      codeChallenge: challenge,
      resource: RESOURCE,
      now: () => nowMs,
    });
    const { redirect } = decideAuthorizationRequest(db, req.id, owner, {
      approve: true,
      scopes,
      csrfHeader: req.csrf,
      now: () => nowMs,
    });
    const code = new URL(redirect).searchParams.get('code');
    return exchangeAuthorizationCode(db, {
      client, code, codeVerifier: verifier, redirectUri, resource: RESOURCE, now: () => nowMs,
    });
  };
  const alive = (pair) => Boolean(verifyAccessToken(db, pair.access_token, { resource: RESOURCE, now: nowMs + 1 }));
  const connection = async () => {
    const list = await (await fetch(`${base}/api/oauth/connections`, {
      headers: { 'x-test-auth': 'session:owner-1' },
    })).json();
    return list.connections.find((c) => c.client_id === client.client_id);
  };
  // Invariante: todo token vivo veio de um código entregue no mesmo destino que a concessão mostra.
  const assertLiveTokensMatchGrantDestination = () => {
    const grant = db.prepare(
      'SELECT redirect_uri FROM praxis_oauth_grants WHERE user_id = ? AND client_id = ?',
    ).get(owner.id, client.client_id);
    const live = db.prepare(`
      SELECT c.redirect_uri AS delivered_to
      FROM praxis_oauth_tokens t
      JOIN praxis_oauth_codes c ON c.family_id = t.family_id
      WHERE t.user_id = ? AND t.client_id = ? AND t.revoked_at IS NULL AND t.rotated_at IS NULL
    `).all(owner.id, client.client_id);
    for (const row of live) {
      assert.equal(
        formatRedirectDisplay(row.delivered_to),
        formatRedirectDisplay(grant.redirect_uri),
        `token vivo entregue em ${row.delivered_to}, mas Configurações mostra ${grant.redirect_uri}`,
      );
    }
  };

  // 1. A pessoa aprova o pedido não verificado que volta para evil.example.
  const pairEvil = approveAndExchange(EVIL);
  let conn = await connection();
  assert.equal(conn.host, 'evil.example');
  assert.equal(conn.verified, false);
  assertLiveTokensMatchGrantDestination();

  // 2. Depois aprova o do chatgpt.com, com o mesmo escopo: o token do evil.example cai.
  const pairChatgpt = approveAndExchange(CHATGPT);
  assert.equal(alive(pairEvil), false, 'token entregue em evil.example não pode continuar vivo');
  assert.throws(
    () => exchangeRefreshToken(db, { client, refreshToken: pairEvil.refresh_token, now: () => nowMs }),
    (err) => err instanceof OAuthStoreError && err.code === 'invalid_grant',
  );
  assert.equal(alive(pairChatgpt), true);
  conn = await connection();
  assert.equal(conn.host, 'chatgpt.com', 'a concessão passa a mostrar o destino aprovado agora');
  assert.equal(conn.verified, true);
  assert.equal(conn.name, 'ChatGPT');
  assertLiveTokensMatchGrantDestination();

  // 3. Aprovar de novo no mesmo destino não derruba a outra máquina.
  const pairChatgpt2 = approveAndExchange(CHATGPT);
  assert.equal(alive(pairChatgpt), true, 'mesmo destino e mesmo escopo preservam a família anterior');
  assert.equal(alive(pairChatgpt2), true);
  assertLiveTokensMatchGrantDestination();

  // 4. Loopback: trocar de destino revoga; outra porta no mesmo loopback não revoga.
  const pairLoop1 = approveAndExchange('http://127.0.0.1:5555/cb');
  assert.equal(alive(pairChatgpt), false);
  assert.equal(alive(pairChatgpt2), false);
  const pairLoop2 = approveAndExchange('http://127.0.0.1:6666/cb');
  assert.equal(alive(pairLoop1), true, 'loopback em outra porta é o mesmo destino');
  assert.equal(alive(pairLoop2), true);
  conn = await connection();
  assert.equal(conn.host, null);
  assert.equal(conn.verified, false);
  assertLiveTokensMatchGrantDestination();

  // 5. Concessão sem destino gravado conta como destino diferente.
  db.prepare('UPDATE praxis_oauth_grants SET redirect_uri = NULL WHERE user_id = ? AND client_id = ?')
    .run(owner.id, client.client_id);
  const pairLoop3 = approveAndExchange('http://127.0.0.1:7777/cb');
  assert.equal(alive(pairLoop1), false);
  assert.equal(alive(pairLoop2), false);
  assert.equal(alive(pairLoop3), true);
  assertLiveTokensMatchGrantDestination();
});

test('F5 connections destination (FROZEN 12.6 e 12.8, achado N6): devolve destination para https (com porta), app (com query), loopback e null sem redirect_uri', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN, PRAXIS_MCP_ACCOUNTS: 'all' });
  const db = setupDb(t);
  const nowMs = Date.parse('2026-12-12T10:00:00.000Z');
  const base = await startConnApp(t, { controlDb: db, now: () => nowMs });
  const nowIso = new Date(nowMs).toISOString();

  const { client: cHttps } = registerDcrClient(db, {
    client_name: 'IA Porta',
    redirect_uris: ['https://evil.example:8443/cb'],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs });
  const { client: cApp } = registerDcrClient(db, {
    client_name: 'App Instalado',
    redirect_uris: ['com.example.app:/oauth2redirect?x=1'],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs });
  const { client: cLoop } = registerDcrClient(db, {
    client_name: 'CLI Local',
    redirect_uris: ['http://127.0.0.1/cb'],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs });
  const { client: cNull } = registerDcrClient(db, {
    client_name: 'Concessao Antiga',
    redirect_uris: ['https://antiga.example/cb'],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs });

  const insertGrant = db.prepare(
    'INSERT INTO praxis_oauth_grants (user_id, client_id, scope, redirect_uri, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  insertGrant.run('owner-1', cHttps.client_id, 'routine:read', 'https://evil.example:8443/cb', nowIso, nowIso);
  insertGrant.run('owner-1', cApp.client_id, 'routine:read', 'com.example.app:/oauth2redirect?x=1', nowIso, nowIso);
  insertGrant.run('owner-1', cLoop.client_id, 'routine:read', 'http://127.0.0.1:43210/cb', nowIso, nowIso);
  insertGrant.run('owner-1', cNull.client_id, 'routine:read', null, nowIso, nowIso);

  const list = await (await fetch(`${base}/api/oauth/connections`, {
    headers: { 'x-test-auth': 'session:owner-1' },
  })).json();

  const byId = new Map(list.connections.map((c) => [c.client_id, c]));
  assert.deepEqual(byId.get(cHttps.client_id).destination, { kind: 'https', display: 'evil.example:8443' });
  assert.equal(byId.get(cHttps.client_id).host, 'evil.example', 'host da identidade continua sem porta');
  assert.deepEqual(byId.get(cApp.client_id).destination, { kind: 'app', display: 'com.example.app:/oauth2redirect?x=1' });
  assert.equal(byId.get(cApp.client_id).host, null);
  assert.deepEqual(byId.get(cLoop.client_id).destination, { kind: 'loopback', display: 'localhost' });
  assert.equal(byId.get(cLoop.client_id).host, null);
  assert.equal(byId.get(cNull.client_id).destination, null);
});

test('F5 reaprovação 11.4b (FROZEN 12.7 e 12.8, achados N7 e porta do N6): mesma KNOWN_AI não revoga; IAs diferentes ou porta diferente revogam', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN, PRAXIS_MCP_ACCOUNTS: 'all' });
  const db = setupDb(t);
  let nowMs = Date.parse('2026-12-12T10:00:00.000Z');
  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  const challenge = computeS256Challenge(verifier);
  const owner = { id: 'owner-1', username: 'jota', display_name: 'João Victor', legacy_owner: true, is_demo: false };
  const scopes = ['routine:read', 'offline_access'];

  const approveAndExchange = (client, redirectUri) => {
    nowMs += 1000;
    const req = createAuthorizationRequest(db, {
      clientId: client.client_id,
      redirectUri,
      scope: scopes.join(' '),
      state: 'st',
      codeChallenge: challenge,
      resource: RESOURCE,
      now: () => nowMs,
    });
    const { redirect } = decideAuthorizationRequest(db, req.id, owner, {
      approve: true,
      scopes,
      csrfHeader: req.csrf,
      now: () => nowMs,
    });
    const code = new URL(redirect).searchParams.get('code');
    return exchangeAuthorizationCode(db, {
      client, code, codeVerifier: verifier, redirectUri, resource: RESOURCE, now: () => nowMs,
    });
  };
  const alive = (pair) => Boolean(verifyAccessToken(db, pair.access_token, { resource: RESOURCE, now: nowMs + 1 }));

  // 1. FROZEN 12.7 caso 1: claude.ai e depois claude.com no mesmo cliente e escopo -> ambas as famílias seguem vivas
  const claudeCimdId = 'https://claude.ai/.well-known/oauth-client.json';
  const claudeClient = upsertCimdClient(db, {
    client_id: claudeCimdId,
    client_name: 'Claude',
    client_uri: null,
    logo_uri: null,
    redirect_uris: ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback'],
  }, { now: () => nowMs });
  const pairClaudeAi = approveAndExchange(claudeClient, 'https://claude.ai/api/mcp/auth_callback');
  const pairClaudeCom = approveAndExchange(claudeClient, 'https://claude.com/api/mcp/auth_callback');
  assert.equal(alive(pairClaudeAi), true, 'claude.ai e claude.com são a mesma IA verificada e não devem revogar');
  assert.equal(alive(pairClaudeCom), true);

  // Também vale para chatgpt.com e chat.openai.com; mas trocar de chatgpt.com para claude.ai revoga! (FROZEN 12.7 caso 2)
  const { client: mixedClient } = registerDcrClient(db, {
    client_name: 'Multi Host',
    redirect_uris: [
      'https://chatgpt.com/connector_platform_oauth_redirect',
      'https://chat.openai.com/connector_platform_oauth_redirect',
      'https://claude.ai/api/mcp/auth_callback',
    ],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs });
  const pairGpt1 = approveAndExchange(mixedClient, 'https://chatgpt.com/connector_platform_oauth_redirect');
  const pairGpt2 = approveAndExchange(mixedClient, 'https://chat.openai.com/connector_platform_oauth_redirect');
  assert.equal(alive(pairGpt1), true, 'chatgpt.com e chat.openai.com são a mesma entrada KNOWN_AI');
  assert.equal(alive(pairGpt2), true);

  const pairClaudeOnSameClient = approveAndExchange(mixedClient, 'https://claude.ai/api/mcp/auth_callback');
  assert.equal(alive(pairGpt1), false, 'chatgpt.com seguido de claude.ai no mesmo cliente deve revogar');
  assert.equal(alive(pairGpt2), false, 'chat.openai.com seguido de claude.ai no mesmo cliente deve revogar');
  assert.equal(alive(pairClaudeOnSameClient), true);

  // 2. FROZEN 12.8 / 11.4b com porta: aprovar em https://evil.example/cb e depois em https://evil.example:8443/cb revoga a 1ª família
  const { client: portClient } = registerDcrClient(db, {
    client_name: 'IA Porta',
    redirect_uris: ['https://evil.example/cb', 'https://evil.example:8443/cb'],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs });
  const pairDefaultPort = approveAndExchange(portClient, 'https://evil.example/cb');
  assert.equal(alive(pairDefaultPort), true);
  const pairAltPort = approveAndExchange(portClient, 'https://evil.example:8443/cb');
  assert.equal(alive(pairDefaultPort), false, 'trocar de porta (evil.example -> evil.example:8443) deve revogar a família anterior');
  assert.equal(alive(pairAltPort), true);
});

test('U5 connections/test: lê última chamada bem-sucedida em praxis_mcp_audit da própria conta, isola contas e exige sessão', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN, PRAXIS_MCP_ACCOUNTS: 'all' });
  const db = setupDb(t);
  const nowMs = Date.parse('2026-12-18T00:04:00.000Z'); // 21:04 em Fortaleza
  const base = await startConnApp(t, { controlDb: db, now: () => nowMs });

  // Exige sessão (api_key -> 403 needs_session; demo -> 403 demo_account)
  const byKey = await fetch(`${base}/api/oauth/connections/test`, { headers: { 'x-test-auth': 'api_key' } });
  assert.equal(byKey.status, 403);
  assert.equal((await byKey.json()).code, 'needs_session');

  const byDemo = await fetch(`${base}/api/oauth/connections/test`, { headers: { 'x-test-auth': 'session:demo-1' } });
  assert.equal(byDemo.status, 403);
  assert.equal((await byDemo.json()).code, 'demo_account');

  // Sem nenhuma chamada na conta -> has_call: false
  const emptyRes = await fetch(`${base}/api/oauth/connections/test`, { headers: { 'x-test-auth': 'session:owner-1' } });
  assert.equal(emptyRes.status, 200);
  assert.equal(emptyRes.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await emptyRes.json(), { ok: true, has_call: false, last_call: null });

  const cimdId = 'https://chatgpt.com/.well-known/oauth-client.json';
  upsertCimdClient(db, {
    client_id: cimdId,
    client_name: 'ChatGPT',
    client_uri: null,
    logo_uri: null,
    redirect_uris: ['https://chatgpt.com/cb'],
  }, { now: () => nowMs });

  // Chamada de member-1 NÃO aparece para owner-1; chamada com erro de owner-1 é ignorada
  const insertAudit = db.prepare(`
    INSERT INTO praxis_mcp_audit (id, ts, user_id, client_id, tool, status, ms, rid)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertAudit.run('aud-member', '2026-12-18T00:05:00.000Z', 'member-1', cimdId, 'praxis.finance.overview', 'ok', 12, 'r1');
  insertAudit.run('aud-owner-err', '2026-12-18T00:04:30.000Z', 'owner-1', cimdId, 'praxis.tasks.list', 'invalid_input', 4, 'r2');

  const stillEmpty = await (await fetch(`${base}/api/oauth/connections/test`, {
    headers: { 'x-test-auth': 'session:owner-1' },
  })).json();
  assert.deepEqual(stillEmpty, { ok: true, has_call: false, last_call: null });

  // Chamada ok de owner-1 aparece com action_label claro em português
  insertAudit.run('aud-owner-ok', '2026-12-18T00:04:00.000Z', 'owner-1', cimdId, 'praxis.tasks.list', 'ok', 18, 'r3');
  const foundRes = await fetch(`${base}/api/oauth/connections/test`, { headers: { 'x-test-auth': 'session:owner-1' } });
  assert.equal(foundRes.status, 200);
  assert.deepEqual(await foundRes.json(), {
    ok: true,
    has_call: true,
    last_call: {
      tool: 'praxis.tasks.list',
      action_label: 'leu suas tarefas',
      client_id: cimdId,
      client_name: 'ChatGPT',
      ts: '2026-12-18T00:04:00.000Z',
    },
  });
});
