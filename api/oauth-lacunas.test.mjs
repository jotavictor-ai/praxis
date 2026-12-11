// Lacunas achadas na sabotagem da Frente A: cada teste trava uma regra do OAuth que, se sumisse do código,
// nenhum outro teste perceberia. Chama o store direto, com banco em memória.
import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import { initAuthSchema } from './praxisAuth.js';
import { ensureOAuthTables } from './lib/oauth/schema.js';
import { verifyAccessToken } from './lib/oauth/tokens.js';
import { computeS256Challenge } from './lib/oauth/pkce.js';
import {
  createAuthorizationRequest,
  decideAuthorizationRequest,
  exchangeAuthorizationCode,
  exchangeRefreshToken,
  OAuthStoreError,
  registerDcrClient,
  revokeTokenByValue,
} from './lib/oauth/store.js';

const ORIGIN = 'https://dopraxis.vercel.app';
const RESOURCE = `${ORIGIN}/api/mcp`;
const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const CHALLENGE = computeS256Challenge(VERIFIER);
const REDIRECT = 'https://ia.exemplo/cb';
const NOW = () => Date.parse('2026-12-11T18:00:00.000Z');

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

function setup(t) {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN, PRAXIS_MCP_ACCOUNTS: 'all' });
  const db = new Database(':memory:');
  t.after(() => db.close());
  initAuthSchema(db);
  ensureOAuthTables(db);
  const insert = db.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, ?, ?)',
  );
  insert.run('owner-1', 'jota', 'h1', 'João Victor', 1, 0);
  insert.run('member-1', 'maria', 'h2', 'Maria', 0, 0);
  const register = (name) => registerDcrClient(db, {
    client_name: name,
    redirect_uris: [REDIRECT],
    token_endpoint_auth_method: 'none',
  }, { now: NOW }).client;
  return { db, iaA: register('IA A'), iaB: register('IA B') };
}

function issueCode(db, { clientId, userId = 'owner-1', scopes }) {
  const user = db.prepare('SELECT id, username, display_name, legacy_owner, is_demo FROM praxis_users WHERE id = ?').get(userId);
  const req = createAuthorizationRequest(db, {
    clientId,
    redirectUri: REDIRECT,
    scope: scopes.join(' '),
    state: 'st',
    codeChallenge: CHALLENGE,
    resource: RESOURCE,
    now: NOW,
  });
  const { redirect } = decideAuthorizationRequest(db, req.id, {
    ...user,
    legacy_owner: Boolean(user.legacy_owner),
    is_demo: Boolean(user.is_demo),
  }, { approve: true, scopes, csrfHeader: req.csrf, now: NOW });
  return new URL(redirect).searchParams.get('code');
}

const exchange = (db, client, code) => exchangeAuthorizationCode(db, {
  client, code, codeVerifier: VERIFIER, redirectUri: REDIRECT, resource: RESOURCE, now: NOW,
});

function assertOAuthError(fn, code) {
  assert.throws(fn, (err) => err instanceof OAuthStoreError && err.code === code, `esperava ${code}`);
}

test('lacuna: código emitido para uma IA não serve para outra, mesmo com o verificador certo', (t) => {
  const { db, iaA, iaB } = setup(t);
  const code = issueCode(db, { clientId: iaA.client_id, scopes: ['routine:read'] });
  assertOAuthError(() => exchange(db, iaB, code), 'invalid_grant');
  // A tentativa da outra IA não queima o código: a dona continua trocando
  assert.match(exchange(db, iaA, code).access_token, /^pxa_/);
});

test('lacuna: conta tirada da lista entre a aprovação e a troca não recebe token', (t) => {
  const { db, iaA } = setup(t);
  const code = issueCode(db, { clientId: iaA.client_id, userId: 'member-1', scopes: ['routine:read'] });
  process.env.PRAXIS_MCP_ACCOUNTS = 'owner';
  assertOAuthError(() => exchange(db, iaA, code), 'invalid_grant');
});

test('lacuna: refresh emitido para uma IA não serve para outra', (t) => {
  const { db, iaA, iaB } = setup(t);
  const pair = exchange(db, iaA, issueCode(db, { clientId: iaA.client_id, scopes: ['routine:read', 'offline_access'] }));
  assertOAuthError(() => exchangeRefreshToken(db, { client: iaB, refreshToken: pair.refresh_token, now: NOW }), 'invalid_grant');
  // A tentativa não gira o refresh: ele segue valendo para a dona
  assert.match(exchangeRefreshToken(db, { client: iaA, refreshToken: pair.refresh_token, now: NOW }).access_token, /^pxa_/);
});

test('lacuna: refresh nunca amplia o escopo concedido, só reduz', (t) => {
  const { db, iaA } = setup(t);
  const pair = exchange(db, iaA, issueCode(db, { clientId: iaA.client_id, scopes: ['routine:read', 'offline_access'] }));
  const refresh = (scope) => exchangeRefreshToken(db, { client: iaA, refreshToken: pair.refresh_token, scope, now: NOW });
  assertOAuthError(() => refresh('routine:read routine:write'), 'invalid_scope');
  assertOAuthError(() => refresh('governance:read'), 'invalid_scope');
  assertOAuthError(() => refresh('routine:read finance:read offline_access'), 'invalid_scope');
  // Pedir menos pode, e as recusas acima não giraram o refresh
  assert.equal(refresh('routine:read').scope, 'routine:read');
});

test('lacuna: revogar com a identidade de outra IA não derruba o token', (t) => {
  const { db, iaA, iaB } = setup(t);
  const pair = exchange(db, iaA, issueCode(db, { clientId: iaA.client_id, scopes: ['routine:read', 'offline_access'] }));
  const valid = () => verifyAccessToken(db, pair.access_token, { resource: RESOURCE, now: NOW });
  assert.equal(revokeTokenByValue(db, pair.access_token, { expectedClientId: iaB.client_id, now: NOW }), 0);
  assert.ok(valid(), 'o token da IA A segue válido');
  assert.ok(revokeTokenByValue(db, pair.access_token, { expectedClientId: iaA.client_id, now: NOW }) > 0);
  assert.equal(valid(), null, 'a própria IA A revoga');
});
