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
