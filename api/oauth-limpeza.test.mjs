// Limpeza do OAuth: pedidos, códigos e tokens vencidos há mais de 1 dia somem (no máximo 1x por hora),
// sem tocar no que ainda vale. Sem isso, /authorize e a rotação de refresh fariam as tabelas crescerem para sempre.
import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import { initAuthSchema } from './praxisAuth.js';
import { ensureOAuthTables } from './lib/oauth/schema.js';
import { computeS256Challenge } from './lib/oauth/pkce.js';
import {
  createAuthorizationRequest,
  decideAuthorizationRequest,
  exchangeAuthorizationCode,
  exchangeRefreshToken,
  pruneExpiredOAuthRows,
  registerDcrClient,
  upsertCimdClient,
} from './lib/oauth/store.js';

const ORIGIN = 'https://dopraxis.vercel.app';
const RESOURCE = `${ORIGIN}/api/mcp`;
const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const CHALLENGE = computeS256Challenge(VERIFIER);
const REDIRECT = 'https://ia.exemplo/cb';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2026-12-01T12:00:00.000Z');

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

test('limpeza: vencidos há mais de 1 dia somem, no máximo 1x por hora, e o refresh que ainda vale fica', (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN, PRAXIS_MCP_ACCOUNTS: 'all' });
  const db = new Database(':memory:');
  t.after(() => db.close());
  initAuthSchema(db);
  ensureOAuthTables(db);
  db.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('owner-1', 'jota', 'h1', 'João Victor', 1, 0);
  const owner = { id: 'owner-1', username: 'jota', display_name: 'João Victor', legacy_owner: true, is_demo: false };
  const at = (ms) => () => ms;
  const count = (table) => db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get();
  const { client } = registerDcrClient(db, {
    client_name: 'IA', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none',
  }, { now: at(T0) });

  // T0: um pedido abandonado e uma conexão completa (pedido aprovado, código usado, acesso e refresh)
  createAuthorizationRequest(db, {
    clientId: client.client_id, redirectUri: REDIRECT, scope: 'routine:read', state: 's0',
    codeChallenge: CHALLENGE, resource: RESOURCE, now: at(T0),
  });
  const req = createAuthorizationRequest(db, {
    clientId: client.client_id, redirectUri: REDIRECT, scope: 'routine:read offline_access', state: 's1',
    codeChallenge: CHALLENGE, resource: RESOURCE, now: at(T0),
  });
  const { redirect } = decideAuthorizationRequest(db, req.id, owner, {
    approve: true, scopes: ['routine:read', 'offline_access'], csrfHeader: req.csrf, now: at(T0),
  });
  const pair = exchangeAuthorizationCode(db, {
    client, code: new URL(redirect).searchParams.get('code'), codeVerifier: VERIFIER,
    redirectUri: REDIRECT, resource: RESOURCE, now: at(T0),
  });
  assert.deepEqual([count('praxis_oauth_requests'), count('praxis_oauth_codes'), count('praxis_oauth_tokens')], [2, 1, 2]);

  // T0 + 2 dias: abrir um pedido novo já dispara a limpeza (o /authorize é público e é por onde mais cresce).
  // Pedidos (10 min), código (5 min) e acesso (1 h) venceram há mais de 1 dia; o refresh (30 dias) fica.
  createAuthorizationRequest(db, {
    clientId: client.client_id, redirectUri: REDIRECT, scope: 'routine:read', state: 's2',
    codeChallenge: CHALLENGE, resource: RESOURCE, now: at(T0 + 2 * DAY),
  });
  assert.deepEqual([count('praxis_oauth_requests'), count('praxis_oauth_codes'), count('praxis_oauth_tokens')], [1, 0, 1]);
  assert.equal(db.prepare('SELECT kind FROM praxis_oauth_tokens').pluck().get(), 'refresh');

  // No máximo 1x por hora
  assert.equal(pruneExpiredOAuthRows(db, { now: at(T0 + 2 * DAY + HOUR - 1) }), null);

  // O refresh que ficou continua girando normalmente
  const rotated = exchangeRefreshToken(db, { client, refreshToken: pair.refresh_token, now: at(T0 + 2 * DAY + 2 * HOUR) });
  assert.match(rotated.access_token, /^pxa_/);

  // Vencido há menos de 1 dia ainda não some: em T0 + 30 dias + 12 h o refresh girado (vence em T0 + 30 d) fica
  pruneExpiredOAuthRows(db, { now: at(T0 + 30 * DAY + 12 * HOUR) });
  assert.equal(db.prepare('SELECT COUNT(*) FROM praxis_oauth_tokens WHERE token_hash IS NOT NULL AND rotated_at IS NOT NULL').pluck().get(), 1);

  // Em T0 + 34 dias tudo daquela conexão já venceu há mais de 1 dia (o refresh novo venceu em T0 + 32 d + 2 h) e some
  pruneExpiredOAuthRows(db, { now: at(T0 + 34 * DAY) });
  assert.equal(count('praxis_oauth_tokens'), 0);
});

test('D3 limpeza (FROZEN 11.3, M3/B1): apaga DCR e CIMD sem concessão e sem pedido após 24 h e mantém os que têm concessão', (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN, PRAXIS_MCP_ACCOUNTS: 'all' });
  const db = new Database(':memory:');
  t.after(() => db.close());
  initAuthSchema(db);
  ensureOAuthTables(db);
  db.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('owner-1', 'jota', 'h1', 'João Victor', 1, 0);
  const owner = { id: 'owner-1', username: 'jota', display_name: 'João Victor', legacy_owner: true, is_demo: false };
  const at = (ms) => () => ms;
  const hasClient = (id) => Boolean(db.prepare('SELECT 1 FROM praxis_oauth_clients WHERE client_id = ?').get(id));

  // Clientes criados/buscados em T0
  const { client: dcrUnused } = registerDcrClient(db, {
    client_name: 'DCR Sem Uso', redirect_uris: ['https://unused-dcr.example/cb'], token_endpoint_auth_method: 'none',
  }, { now: at(T0) });
  const { client: dcrWithGrant } = registerDcrClient(db, {
    client_name: 'DCR Com Concessão', redirect_uris: ['https://grant-dcr.example/cb'], token_endpoint_auth_method: 'none',
  }, { now: at(T0) });
  const { client: dcrWithActiveReq } = registerDcrClient(db, {
    client_name: 'DCR Com Pedido Recente', redirect_uris: ['https://req-dcr.example/cb'], token_endpoint_auth_method: 'none',
  }, { now: at(T0) });

  const cimdUnusedId = 'https://unused-cimd.example/client.json';
  const cimdWithGrantId = 'https://grant-cimd.example/client.json';
  upsertCimdClient(db, {
    client_id: cimdUnusedId, client_name: 'CIMD Sem Uso', client_uri: null, logo_uri: null,
    redirect_uris: ['https://unused-cimd.example/cb'],
  }, { now: at(T0) });
  upsertCimdClient(db, {
    client_id: cimdWithGrantId, client_name: 'CIMD Com Concessão', client_uri: null, logo_uri: null,
    redirect_uris: ['https://grant-cimd.example/cb'],
  }, { now: at(T0) });

  // Concessões para dcrWithGrant e cimdWithGrant
  for (const [cid, redir] of [
    [dcrWithGrant.client_id, 'https://grant-dcr.example/cb'],
    [cimdWithGrantId, 'https://grant-cimd.example/cb'],
  ]) {
    const req = createAuthorizationRequest(db, {
      clientId: cid, redirectUri: redir, scope: 'routine:read', state: 'st',
      codeChallenge: CHALLENGE, resource: RESOURCE, now: at(T0),
    });
    decideAuthorizationRequest(db, req.id, owner, {
      approve: true, scopes: ['routine:read'], csrfHeader: req.csrf, now: at(T0),
    });
  }

  // Pedido criado em T0 + 23 h para dcrWithActiveReq (ainda dentro da janela de retenção de 24 h)
  createAuthorizationRequest(db, {
    clientId: dcrWithActiveReq.client_id, redirectUri: 'https://req-dcr.example/cb',
    scope: 'routine:read', state: 'st-recent', codeChallenge: CHALLENGE, resource: RESOURCE,
    now: at(T0 + 23 * HOUR),
  });

  // Em T0 + 25 h (> 24 h da criação em T0 e > 1 h desde o prune em T0 + 23 h):
  // dcrUnused e cimdUnused somem; clientes com concessão e o que tem pedido recente ficam.
  const stats = pruneExpiredOAuthRows(db, { now: at(T0 + 25 * HOUR) });
  assert.ok(stats && stats.clients === 2, `limpeza deveria apagar exatamente 2 clientes sem uso, apagou ${stats?.clients}`);
  assert.equal(hasClient(dcrUnused.client_id), false, 'DCR sem concessão e sem pedido > 24 h deve sumir');
  assert.equal(hasClient(cimdUnusedId), false, 'CIMD sem concessão e sem pedido > 24 h deve sumir');
  assert.equal(hasClient(dcrWithGrant.client_id), true, 'DCR com concessão nunca pode ser apagado');
  assert.equal(hasClient(cimdWithGrantId), true, 'CIMD com concessão nunca pode ser apagado');
  assert.equal(hasClient(dcrWithActiveReq.client_id), true, 'DCR com pedido ainda presente não deve ser apagado');
});
