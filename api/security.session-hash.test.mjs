/**
 * B1 (FROZEN 2.3 e 12.9): nenhuma linha de praxis_sessions guarda o valor do cookie.
 * Grava-se o SHA-256 do token; a migração converte as linhas antigas, é idempotente,
 * reduz a validade para no máximo 7 dias e o cookie antigo continua valendo.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import Database from 'better-sqlite3';
import express from 'express';
import {
  createApiAuthMiddleware,
  createSession,
  describeSessionFailure,
  getSessionFromRequest,
  initAuthSchema,
  registerAuthRoutes,
  revokeSession,
} from './praxisAuth.js';
import { acceptInviteToken, createInvite } from './lib/invites.js';
import { TERMS_VERSION } from './lib/legal.js';
import { startTestServer } from './test-support/helpers.mjs';
import { acceptTermsInDb } from './test-support/terms.mjs';

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const DAY = 24 * 60 * 60 * 1000;

function freshDb(t) {
  const db = new Database(':memory:');
  t.after(() => db.close());
  initAuthSchema(db);
  db.prepare('INSERT INTO praxis_users (id, username, password_hash) VALUES (?, ?, ?)').run('pessoa', 'pessoa', '');
  acceptTermsInDb(db, 'pessoa'); // conta inserida por SQL nasce sem o aceite (FROZEN 12.10)
  return db;
}

function openSession(db, userId = 'pessoa') {
  let header;
  createSession(db, userId, { setHeader(_, value) { header = value; } }, { secureCookie: true });
  const pair = header.split(';')[0];
  return { cookie: pair, token: decodeURIComponent(pair.slice(pair.indexOf('=') + 1)) };
}

/** Procura o valor do cookie em qualquer coluna de qualquer linha da tabela. */
function rowsContaining(db, value) {
  return db.prepare('SELECT * FROM praxis_sessions').all()
    .filter((row) => Object.values(row).some((cell) => typeof cell === 'string' && cell.includes(value)));
}

test('sessão nova grava só o hash do token e o cookie continua abrindo a sessão', (t) => {
  const db = freshDb(t);
  const { cookie, token } = openSession(db);
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.deepEqual(rowsContaining(db, token), [], 'o valor do cookie não pode estar em nenhuma coluna');
  const row = db.prepare('SELECT id, token, token_hash FROM praxis_sessions').get();
  assert.equal(row.token_hash, sha256(token));
  assert.equal(row.token, 'h:' + row.id);
  assert.equal(getSessionFromRequest(db, { headers: { cookie } })?.user_id, 'pessoa');
});

test('quem tem só o hash gravado no banco não abre a sessão com ele', (t) => {
  const db = freshDb(t);
  openSession(db);
  const stored = db.prepare('SELECT token, token_hash FROM praxis_sessions').get();
  for (const forged of [stored.token, stored.token_hash]) {
    assert.equal(getSessionFromRequest(db, { headers: { cookie: 'praxis_sid=' + encodeURIComponent(forged) } }), null);
  }
});

test('revogar, explicar a recusa e sair comparam pelo hash', async (t) => {
  const db = freshDb(t);
  const first = openSession(db);
  const second = openSession(db);
  assert.equal(describeSessionFailure(db, { headers: { cookie: first.cookie } }), 'sessao_expirada');
  revokeSession(db, { headers: { cookie: first.cookie } });
  assert.equal(getSessionFromRequest(db, { headers: { cookie: first.cookie } }), null);
  assert.equal(describeSessionFailure(db, { headers: { cookie: first.cookie } }), 'sessao_desconhecida');

  const app = express();
  app.use(express.json());
  registerAuthRoutes(app, db, { secureCookie: false });
  app.use(createApiAuthMiddleware({ db }));
  app.get('/api/privado', (_req, res) => res.json({ ok: true }));
  const server = await startTestServer(app);
  t.after(server.close);
  const get = (cookie) => fetch(server.base + '/api/privado', { headers: { cookie } }).then((r) => r.status);
  assert.equal(await get(second.cookie), 200);
  const out = await fetch(server.base + '/api/auth/logout', { method: 'POST', headers: { cookie: second.cookie } });
  assert.equal(out.status, 200);
  assert.equal(await get(second.cookie), 401);
  assert.equal(db.prepare('SELECT count(*) FROM praxis_sessions').pluck().get(), 0);
});

test('a sessão nascida no aceite do convite também guarda só o hash', async (t) => {
  const db = freshDb(t);
  const { token: inviteToken } = createInvite(db, { createdBy: 'pessoa' });
  const result = await acceptInviteToken(db, inviteToken, {
    display_name: 'Convidada', username: 'convidada', password: 'senha-longa-de-teste', accept_terms: { version: TERMS_VERSION },
  });
  assert.deepEqual(rowsContaining(db, result.sessionToken), []);
  const cookie = 'praxis_sid=' + result.sessionToken;
  assert.equal(getSessionFromRequest(db, { headers: { cookie } })?.user_id, result.user.id);
});

function legacySessionsDb(t, rows) {
  const db = new Database(':memory:');
  t.after(() => db.close());
  // Esquema como estava em produção antes da B1: só a coluna token, com o valor do cookie.
  db.exec(`
    CREATE TABLE praxis_users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
      display_name TEXT DEFAULT '', created_date TEXT DEFAULT (datetime('now')));
    CREATE TABLE praxis_sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, token TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL, created_date TEXT DEFAULT (datetime('now')), FOREIGN KEY (user_id) REFERENCES praxis_users(id));
  `);
  db.prepare('INSERT INTO praxis_users (id, username, password_hash) VALUES (?, ?, ?)').run('antiga', 'antiga', '');
  const insert = db.prepare('INSERT INTO praxis_sessions (id, user_id, token, expires_at) VALUES (?, ?, ?, ?)');
  for (const row of rows) insert.run(row.id, 'antiga', row.token, row.expires_at);
  return db;
}

test('migração: cookie antigo vale, nenhuma linha guarda o cookie, validade cai para 7 dias e rodar de novo não muda nada', (t) => {
  const longToken = 'a'.repeat(64);
  const shortToken = 'b'.repeat(64);
  const shortExpiry = new Date(Date.now() + 2 * DAY).toISOString();
  const db = legacySessionsDb(t, [
    { id: 's-longa', token: longToken, expires_at: new Date(Date.now() + 30 * DAY).toISOString() },
    { id: 's-curta', token: shortToken, expires_at: shortExpiry },
  ]);
  const before = Date.now();
  initAuthSchema(db);
  const snapshot = () => db.prepare('SELECT id, token, token_hash, expires_at FROM praxis_sessions ORDER BY id').all();
  const first = snapshot();

  for (const value of [longToken, shortToken]) assert.deepEqual(rowsContaining(db, value), []);
  const long = first.find((row) => row.id === 's-longa');
  assert.equal(long.token, 'h:s-longa');
  assert.equal(long.token_hash, sha256(longToken));
  assert.ok(Date.parse(long.expires_at) <= Date.now() + 7 * DAY, 'validade convertida passa de 7 dias');
  assert.ok(Date.parse(long.expires_at) >= before + 7 * DAY - 60_000);
  assert.equal(first.find((row) => row.id === 's-curta').expires_at, shortExpiry, 'validade menor que 7 dias fica como estava');

  assert.equal(getSessionFromRequest(db, { headers: { cookie: 'praxis_sid=' + longToken } })?.user_id, 'antiga');
  assert.equal(getSessionFromRequest(db, { headers: { cookie: 'praxis_sid=' + shortToken } })?.user_id, 'antiga');

  initAuthSchema(db);
  assert.deepEqual(snapshot(), first);
});

test('o banco de controle já migrado só tem a coluna nova e o índice único do hash', (t) => {
  const db = freshDb(t);
  const columns = db.pragma('table_info(praxis_sessions)').map((c) => c.name);
  assert.deepEqual(columns, ['id', 'user_id', 'token', 'expires_at', 'created_date', 'token_hash']);
  const unique = db.pragma('index_list(praxis_sessions)').filter((i) => i.unique)
    .map((i) => db.pragma(`index_info(${i.name})`).map((c) => c.name).join(','));
  assert.ok(unique.includes('token_hash'));
});
