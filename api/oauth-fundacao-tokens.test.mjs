import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import Database from 'better-sqlite3';
import { initAuthSchema } from './praxisAuth.js';
import { ensureOAuthTables } from './lib/oauth/schema.js';
import {
  constantTimeEqual,
  hashToken,
  issueTokenPair,
  revokeFamily,
  revokeUserClient,
  verifyAccessToken,
} from './lib/oauth/tokens.js';

const RESOURCE = 'https://dopraxis.vercel.app/api/mcp';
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

function setupDb(t) {
  const db = new Database(':memory:');
  t.after(() => db.close());
  initAuthSchema(db);
  ensureOAuthTables(db);
  db.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('owner-1', 'jota', 'hash-1', 'João Victor', 1, 0);
  db.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('user-2', 'maria', 'hash-2', 'Maria', 0, 0);
  db.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('demo-1', 'visita-12345678', 'hash-3', 'Alex', 0, 1);
  return db;
}

test('hashToken calcula SHA-256 em hex e constantTimeEqual compara sem atalho', () => {
  const expected = crypto.createHash('sha256').update('pxa_teste').digest('hex');
  assert.equal(hashToken('pxa_teste'), expected);
  assert.equal(hashToken('pxa_teste').length, 64);

  assert.equal(constantTimeEqual('segredo-1', 'segredo-1'), true);
  assert.equal(constantTimeEqual('segredo-1', 'segredo-2'), false);
  assert.equal(constantTimeEqual('curto', 'muito-mais-longo'), false);
  assert.equal(constantTimeEqual(null, 'segredo-1'), false);
});

test('issueTokenPair grava acesso (3600s) e refresh (30d) sem nunca guardar token cru no banco e verifyAccessToken valida', (t) => {
  withEnv(t, { PRAXIS_MCP_ACCOUNTS: 'owner', PRAXIS_PUBLIC_ORIGIN: 'https://dopraxis.vercel.app' });
  const db = setupDb(t);
  const t0 = Date.parse('2026-12-11T18:00:00.000Z');

  const pair = issueTokenPair(db, {
    userId: 'owner-1',
    clientId: CLIENT_A,
    scope: 'routine:read routine:write offline_access',
    resource: RESOURCE,
    now: t0,
  });

  assert.match(pair.access_token, /^pxa_[A-Za-z0-9_-]{43}$/);
  assert.match(pair.refresh_token, /^pxr_[A-Za-z0-9_-]{43}$/);
  assert.equal(pair.expires_in, 3600);
  assert.equal(pair.scope, 'routine:read routine:write offline_access');
  assert.ok(pair.family_id && typeof pair.family_id === 'string');

  // Conferir prazos e hashes no banco; nenhuma coluna pode conter o token cru.
  const rows = db.prepare('SELECT * FROM praxis_oauth_tokens').all();
  assert.equal(rows.length, 2);
  for (const row of rows) {
    for (const [col, val] of Object.entries(row)) {
      if (val === null || val === undefined) continue;
      const text = String(val);
      assert.equal(text.includes(pair.access_token), false, `access_token cru vazou na coluna ${col}`);
      assert.equal(text.includes(pair.refresh_token), false, `refresh_token cru vazou na coluna ${col}`);
    }
  }

  const accessRow = rows.find((r) => r.kind === 'access');
  const refreshRow = rows.find((r) => r.kind === 'refresh');
  assert.equal(accessRow.token_hash, hashToken(pair.access_token));
  assert.equal(refreshRow.token_hash, hashToken(pair.refresh_token));
  assert.equal(accessRow.family_id, pair.family_id);
  assert.equal(refreshRow.family_id, pair.family_id);
  assert.equal(Date.parse(accessRow.expires_at) - t0, 3600 * 1000);
  assert.equal(Date.parse(refreshRow.expires_at) - t0, 30 * 24 * 60 * 60 * 1000);

  // Verificação válida
  const verified = verifyAccessToken(db, pair.access_token, { resource: RESOURCE, now: t0 + 1000 });
  assert.ok(verified);
  assert.equal(verified.clientId, CLIENT_A);
  assert.deepEqual(verified.scopes, ['routine:read', 'routine:write', 'offline_access']);
  assert.equal(verified.user.id, 'owner-1');
  assert.equal(verified.user.username, 'jota');
  assert.equal(verified.user.legacy_owner, true);
  assert.equal(verified.user.is_demo, false);

  // Refresh token nunca passa como access token
  assert.equal(verifyAccessToken(db, pair.refresh_token, { resource: RESOURCE, now: t0 + 1000 }), null);
});

test('verifyAccessToken devolve null para resource diferente, vencido, revogado, demo, apagada e fora de PRAXIS_MCP_ACCOUNTS', (t) => {
  withEnv(t, { PRAXIS_MCP_ACCOUNTS: 'all', PRAXIS_PUBLIC_ORIGIN: 'https://dopraxis.vercel.app' });
  const db = setupDb(t);
  const t0 = Date.parse('2026-12-11T18:00:00.000Z');

  const ownerPair = issueTokenPair(db, {
    userId: 'owner-1',
    clientId: CLIENT_A,
    scope: 'routine:read',
    resource: RESOURCE,
    now: t0,
  });

  // Resource diferente
  assert.equal(
    verifyAccessToken(db, ownerPair.access_token, { resource: 'https://outro.exemplo/api/mcp', now: t0 + 1000 }),
    null,
  );

  // Vencido (exatamente no limite e depois)
  assert.equal(
    verifyAccessToken(db, ownerPair.access_token, { resource: RESOURCE, now: t0 + 3600 * 1000 }),
    null,
  );
  assert.equal(
    verifyAccessToken(db, ownerPair.access_token, { resource: RESOURCE, now: t0 + 3601 * 1000 }),
    null,
  );

  // Conta fora de PRAXIS_MCP_ACCOUNTS
  const memberPair = issueTokenPair(db, {
    userId: 'user-2',
    clientId: CLIENT_A,
    scope: 'routine:read',
    resource: RESOURCE,
    now: t0,
  });
  assert.ok(verifyAccessToken(db, memberPair.access_token, { resource: RESOURCE, now: t0 + 1000 }));
  process.env.PRAXIS_MCP_ACCOUNTS = 'owner';
  assert.equal(verifyAccessToken(db, memberPair.access_token, { resource: RESOURCE, now: t0 + 1000 }), null);
  process.env.PRAXIS_MCP_ACCOUNTS = 'all';

  // Conta demo (mesmo se um token fosse gravado para ela)
  const demoPair = issueTokenPair(db, {
    userId: 'demo-1',
    clientId: CLIENT_A,
    scope: 'routine:read',
    resource: RESOURCE,
    now: t0,
  });
  assert.equal(verifyAccessToken(db, demoPair.access_token, { resource: RESOURCE, now: t0 + 1000 }), null);

  // Conta apagada depois da emissão
  db.prepare('DELETE FROM praxis_users WHERE id = ?').run('user-2');
  assert.equal(verifyAccessToken(db, memberPair.access_token, { resource: RESOURCE, now: t0 + 1000 }), null);

  // Token revogado
  revokeFamily(db, ownerPair.family_id);
  assert.equal(verifyAccessToken(db, ownerPair.access_token, { resource: RESOURCE, now: t0 + 1000 }), null);
});

test('revokeFamily e revokeUserClient revogam apenas o alvo correto', (t) => {
  withEnv(t, { PRAXIS_MCP_ACCOUNTS: 'all' });
  const db = setupDb(t);
  const t0 = Date.parse('2026-12-11T18:00:00.000Z');

  // Mesma família com 2 pares (simulando rotação)
  const fam1a = issueTokenPair(db, {
    userId: 'owner-1',
    clientId: CLIENT_A,
    scope: 'routine:read',
    resource: RESOURCE,
    now: t0,
  });
  const fam1b = issueTokenPair(db, {
    userId: 'owner-1',
    clientId: CLIENT_A,
    scope: 'routine:read',
    resource: RESOURCE,
    familyId: fam1a.family_id,
    now: t0 + 10_000,
  });
  const fam2 = issueTokenPair(db, {
    userId: 'owner-1',
    clientId: CLIENT_A,
    scope: 'routine:read',
    resource: RESOURCE,
    now: t0,
  });
  const otherClient = issueTokenPair(db, {
    userId: 'owner-1',
    clientId: CLIENT_B,
    scope: 'routine:read',
    resource: RESOURCE,
    now: t0,
  });
  const otherUser = issueTokenPair(db, {
    userId: 'user-2',
    clientId: CLIENT_A,
    scope: 'routine:read',
    resource: RESOURCE,
    now: t0,
  });

  // Revogar família 1 derruba fam1a e fam1b, mas mantém fam2, otherClient e otherUser
  revokeFamily(db, fam1a.family_id);
  assert.equal(verifyAccessToken(db, fam1a.access_token, { resource: RESOURCE, now: t0 + 20_000 }), null);
  assert.equal(verifyAccessToken(db, fam1b.access_token, { resource: RESOURCE, now: t0 + 20_000 }), null);
  assert.ok(verifyAccessToken(db, fam2.access_token, { resource: RESOURCE, now: t0 + 20_000 }));
  assert.ok(verifyAccessToken(db, otherClient.access_token, { resource: RESOURCE, now: t0 + 20_000 }));
  assert.ok(verifyAccessToken(db, otherUser.access_token, { resource: RESOURCE, now: t0 + 20_000 }));

  // Todos os 4 registros (2 access + 2 refresh) da família 1 marcados como revogados
  const fam1Active = db
    .prepare('SELECT COUNT(*) FROM praxis_oauth_tokens WHERE family_id = ? AND revoked_at IS NULL')
    .pluck()
    .get(fam1a.family_id);
  assert.equal(fam1Active, 0);

  // Revogar por (owner-1, CLIENT_A) derruba fam2, mas mantém (owner-1, CLIENT_B) e (user-2, CLIENT_A)
  revokeUserClient(db, 'owner-1', CLIENT_A);
  assert.equal(verifyAccessToken(db, fam2.access_token, { resource: RESOURCE, now: t0 + 20_000 }), null);
  assert.ok(verifyAccessToken(db, otherClient.access_token, { resource: RESOURCE, now: t0 + 20_000 }));
  assert.ok(verifyAccessToken(db, otherUser.access_token, { resource: RESOURCE, now: t0 + 20_000 }));

  const ownerClientAActive = db
    .prepare('SELECT COUNT(*) FROM praxis_oauth_tokens WHERE user_id = ? AND client_id = ? AND revoked_at IS NULL')
    .pluck()
    .get('owner-1', CLIENT_A);
  assert.equal(ownerClientAActive, 0);
});
