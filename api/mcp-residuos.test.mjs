/**
 * Fase 5 · unidade 5: resíduos do MCP antes de abrir a convidados (FROZEN F5 seção 4 e Argos 8.9 e 8.10).
 * R1 (pedido ainda não aberto), R2 (teto duro de DCR), I-2 (rebusca CIMD em voo), I-3 (vaga mínima por conta),
 * I-4 (userinfo em esquema de app), cota por conta no MCP e "desligar revoga no servidor".
 * Cada um com o teste que o Argos descreveu (reteste2-argos.md). Nada sai para a rede.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import Database from 'better-sqlite3';
import express from 'express';
import { initAuthSchema } from './praxisAuth.js';
import { ensureOAuthTables } from './lib/oauth/schema.js';
import { issueTokenPair } from './lib/oauth/tokens.js';
import { classifyRedirectUri } from './lib/oauth/redirects.js';
import { computeS256Challenge } from './lib/oauth/pkce.js';
import {
  createAuthorizationRequest,
  createDcrVisitorLedger,
  disconnectUserClient,
  registerDcrClient,
  resolveClientWithMeta,
  upsertCimdClient,
} from './lib/oauth/store.js';
import { createOAuthRouter } from './routes/oauth.js';
import { createMcpRouter } from './routes/mcp.js';
import { createMcpIdempotencyStore } from './lib/mcp/idempotency.js';
import { createMcpRateLimiter } from './lib/mcp/auth.js';
import { startTestServer } from './test-support/helpers.mjs';
import { acceptTermsInDb } from './test-support/terms.mjs';

const ORIGIN = 'https://dopraxis.vercel.app';
const RESOURCE = `${ORIGIN}/api/mcp`;
const CHALLENGE = computeS256Challenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk');
const MIN = 60 * 1000;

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
  initAuthSchema(db);
  ensureOAuthTables(db);
  const insert = db.prepare('INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, ?, ?)');
  insert.run('owner-1', 'jota', 'h1', 'João', 1, 0);
  insert.run('member-1', 'maria', 'h2', 'Maria', 0, 0);
  acceptTermsInDb(db, 'member-1');
  t.after(() => db.close());
  return db;
}

async function startOAuth(t, db, options) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const mode = req.headers['x-test-auth'];
    if (typeof mode === 'string' && mode.startsWith('session:')) {
      const user = db.prepare('SELECT id, username, display_name, legacy_owner, is_demo FROM praxis_users WHERE id = ?').get(mode.slice(8));
      if (user) req.praxisAuth = { type: 'session', user: { ...user, legacy_owner: Boolean(user.legacy_owner), is_demo: Boolean(user.is_demo) } };
    }
    next();
  });
  app.use('/api/oauth', createOAuthRouter({ controlDb: db, ...options }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

const publicClient = (db, now, redirect = 'https://chatgpt.com/cb') => registerDcrClient(db, {
  client_name: 'ChatGPT',
  redirect_uris: [redirect],
  token_endpoint_auth_method: 'none',
}, { now: () => now }).client;

test('R1: pedido da vítima ainda não aberto sobrevive a 2x o teto com o mesmo client_id e abre com 200', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN, PRAXIS_MCP_ACCOUNTS: undefined });
  const db = setupDb(t);
  let nowMs = Date.parse('2026-12-15T12:00:00.000Z');
  const client = publicClient(db, nowMs);
  const request = (now) => createAuthorizationRequest(db, {
    clientId: client.client_id, redirectUri: 'https://chatgpt.com/cb', scope: 'routine:read', state: 's',
    codeChallenge: CHALLENGE, resource: RESOURCE, now, maxRequests: 50,
  });
  const victim = request(nowMs);
  for (let i = 0; i < 100; i += 1) request(nowMs + 1000 + i * 10);
  // E clientes rotativos (um cliente novo por pedido) também não empurram a vítima para fora.
  for (let i = 0; i < 20; i += 1) {
    const other = publicClient(db, nowMs, `https://outra-${i}.example/cb`);
    createAuthorizationRequest(db, { clientId: other.client_id, redirectUri: `https://outra-${i}.example/cb`, codeChallenge: CHALLENGE, resource: RESOURCE, now: nowMs + 2000, maxRequests: 50 });
  }
  const base = await startOAuth(t, db, { now: () => nowMs + 90 * 1000 });
  const opened = await fetch(`${base}/api/oauth/requests/${victim.id}`, { headers: { 'x-test-auth': 'session:owner-1' } });
  assert.equal(opened.status, 200);

  // Pedido sem conta com mais de 3 min continua saindo pelo teto (a tabela não cresce para sempre).
  nowMs += 10 * MIN;
  request(nowMs);
  const total = db.prepare('SELECT COUNT(*) FROM praxis_oauth_requests').pluck().get();
  assert.ok(total <= 50, `total ${total}`);
});

test('R2: teto duro cheio não barra cliente com segredo de quem já tem concessão viva com o mesmo retorno', (t) => {
  const db = setupDb(t);
  const nowMs = Date.parse('2026-12-15T12:00:00.000Z');
  const existing = publicClient(db, nowMs - 10 * 24 * 60 * MIN);
  db.prepare('INSERT INTO praxis_oauth_grants (user_id, client_id, scope, redirect_uri, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run('owner-1', existing.client_id, 'routine:read', 'https://chatgpt.com/cb', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z');
  for (let i = 0; i < 20; i += 1) publicClient(db, nowMs, `https://lixo-${i}.example/cb`);
  const heavy = { recentRegistrations: 10 };
  const register = (body) => registerDcrClient(db, body, { now: () => nowMs, hardMaxDcrClients: 20, visitor: heavy });

  const secret = register({ client_name: 'ChatGPT', redirect_uris: ['https://chatgpt.com/cb'], token_endpoint_auth_method: 'client_secret_post' });
  assert.ok(secret.client.client_id, 'concessão viva com o mesmo retorno passa do teto duro');
  assert.throws(
    () => register({ client_name: 'Nova IA', redirect_uris: ['https://nova.example/cb'], token_endpoint_auth_method: 'client_secret_post' }),
    (err) => err.status === 429 && err.retryAfterSeconds === 3600,
  );
});

test('R2: teto duro também por visitante — quem registrou demais leva 429 mesmo com o total folgado; IP novo não fura o total', (t) => {
  const db = setupDb(t);
  const nowMs = Date.parse('2026-12-15T12:00:00.000Z');
  const body = (name) => ({ client_name: name, redirect_uris: [`https://${name}.example/cb`], token_endpoint_auth_method: 'none' });
  const reg = (name, recentRegistrations, hardMaxDcrClients = 100) => registerDcrClient(db, body(name), {
    now: () => nowMs, hardMaxDcrClients, hardMaxDcrClientsPerVisitor: 3, visitor: { recentRegistrations },
  });
  assert.throws(() => reg('atacante', 3), (err) => err.status === 429 && err.retryAfterSeconds === 3600);
  assert.ok(reg('legitima', 0).client.client_id, 'outro visitante registra');
  for (let i = 0; i < 20; i += 1) publicClient(db, nowMs, `https://lixo-${i}.example/cb`);
  assert.throws(() => reg('ip-novo', 0, 20), (err) => err.status === 429, 'total cheio continua barrando IP novo (forjado)');

  const ledger = createDcrVisitorLedger({ now: () => nowMs });
  assert.equal(ledger.recent('1.2.3.4'), 0);
  ledger.record('1.2.3.4');
  ledger.record('1.2.3.4');
  assert.equal(ledger.recent('1.2.3.4'), 2);
  assert.equal(ledger.recent('5.6.7.8'), 0);
});

test('R2 pela rota: o mesmo visitante, depois do teto dele, leva 429; outro visitante registra', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN });
  const db = setupDb(t);
  const nowMs = Date.parse('2026-12-15T12:00:00.000Z');
  const base = await startOAuth(t, db, { now: () => nowMs, hardMaxDcrClientsPerVisitor: 3, limits: { registerPerVisitorMax: 100 } });
  const reg = (ip, name) => fetch(`${base}/api/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': ip },
    body: JSON.stringify({ client_name: name, redirect_uris: [`https://${name}.example/cb`], token_endpoint_auth_method: 'none' }),
  });
  const statuses = [];
  for (let i = 0; i < 5; i += 1) statuses.push((await reg('198.51.100.7', `atacante-${i}`)).status);
  assert.deepEqual(statuses, [201, 201, 201, 429, 429]);
  assert.equal((await reg('198.51.100.99', 'legitima')).status, 201);
});

test('I-2: com rebusca CIMD em voo, o segundo pedido espera a mesma busca e não aceita retorno já tirado do documento', async (t) => {
  const db = setupDb(t);
  let nowMs = Date.parse('2026-12-15T12:00:00.000Z');
  const clientId = 'https://claude.example/client.json';
  upsertCimdClient(db, { client_id: clientId, client_name: 'Claude', client_uri: null, logo_uri: null, redirect_uris: ['https://claude.example/cb', 'https://claude.example/velho'] }, { now: () => nowMs });
  nowMs += 2 * 60 * MIN;
  let release;
  let fetches = 0;
  const fetchCimd = () => {
    fetches += 1;
    return new Promise((resolve) => { release = () => resolve({ client_id: clientId, client_name: 'Claude', redirect_uris: ['https://claude.example/cb'] }); });
  };
  const cooldown = new Set();
  const options = {
    now: () => nowMs,
    fetchCimd,
    checkCimdRefetch: (id) => ({ allowed: !cooldown.has(id) }),
    recordCimdRefetch: (id) => cooldown.add(id),
    checkCimdFailure: () => ({ allowed: true }),
    recordCimdFailure: () => {},
  };
  const first = resolveClientWithMeta(db, clientId, options);
  const second = resolveClientWithMeta(db, clientId, options);
  await new Promise((r) => setImmediate(r));
  release();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(fetches, 1);
  assert.deepEqual(a.client.redirect_uris, ['https://claude.example/cb']);
  assert.deepEqual(b.client.redirect_uris, ['https://claude.example/cb'], 'o segundo não usa a reserva vencida');
});

test('I-3: duas contas lotam a memória e a terceira ainda é atendida (e contada) na janela de repetição e no limitador', async () => {
  const nowMs = Date.parse('2026-12-15T12:00:00.000Z');
  const store = createMcpIdempotencyStore({ maxEntries: 10, maxEntriesPerAccount: 5, reservedPerAccount: 2, now: () => nowMs });
  const ok = (text) => () => ({ content: [{ type: 'text', text }], isError: false });
  for (const acct of ['a', 'b']) {
    for (let i = 0; i < 5; i += 1) await store.run({ userId: acct, clientId: 'c', toolName: 'praxis.tasks.create', input: { title: `${acct}${i}` } }, ok('x'));
  }
  assert.equal(store.size(), 10);
  let executed = 0;
  const run = (title) => store.run({ userId: 'c', clientId: 'c', toolName: 'praxis.tasks.create', input: { title } }, () => { executed += 1; return { content: [{ type: 'text', text: 'c' }], isError: false }; });
  assert.equal((await run('c1')).rejected, undefined);
  assert.equal((await run('c2')).rejected, undefined);
  assert.equal(executed, 2);
  assert.equal((await run('c1')).replayed, true, 'contada: a repetição não executa de novo');
  const third = await run('c3');
  assert.equal(third.rejected, undefined, 'com a vaga usada, a conta expulsa a própria entrada mais antiga (nunca a vizinha)');
  assert.equal(executed, 3);
  assert.equal(store.sizeForAccount('c'), 2);
  assert.equal(store.sizeForAccount('a'), 5);
  assert.equal(store.sizeForAccount('b'), 5);
  assert.ok(store.size() <= 10 + 2);
  // Sem vaga mínima (0), volta a falha fechada da 12.9: conta nova leva 429 e não executa.
  const strict = createMcpIdempotencyStore({ maxEntries: 2, maxEntriesPerAccount: 2, reservedPerAccount: 0, now: () => nowMs });
  for (const title of ['a1', 'a2']) await strict.run({ userId: 'a', clientId: 'c', toolName: 'praxis.tasks.create', input: { title } }, ok('x'));
  assert.equal((await strict.run({ userId: 'c', clientId: 'c', toolName: 'praxis.tasks.create', input: { title: 'n' } }, () => { throw new Error('não executa'); })).status, 429);

  const limiter = createMcpRateLimiter({ maxTrackedKeys: 4, maxTrackedKeysPerAccount: 2, reservedPerAccount: 1, now: () => nowMs });
  const call = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
  for (const acct of ['a', 'b']) for (const cli of ['1', '2']) assert.equal(limiter.consume({ userId: acct, clientId: cli, body: call }).allowed, true);
  assert.equal(limiter.consume({ userId: 'c', clientId: '1', body: call }).allowed, true, 'terceira conta atendida');
  assert.equal(limiter.sizeForAccount('c'), 1, 'e contada');
  assert.equal(limiter.consume({ userId: 'c', clientId: '2', body: call }).allowed, true);
  assert.equal(limiter.sizeForAccount('c'), 1, 'troca a própria vaga');
  assert.equal(limiter.sizeForAccount('a'), 2);
  assert.equal(limiter.sizeForAccount('b'), 2);
  const strictLimiter = createMcpRateLimiter({ maxTrackedKeys: 2, maxTrackedKeysPerAccount: 2, reservedPerAccount: 0, now: () => nowMs });
  strictLimiter.consume({ userId: 'a', clientId: '1', body: call });
  strictLimiter.consume({ userId: 'a', clientId: '2', body: call });
  const capacity = strictLimiter.consume({ userId: 'c', clientId: '1', body: call });
  assert.deepEqual([capacity.allowed, capacity.status, capacity.bucket], [false, 429, 'capacity']);
});

test('I-4: userinfo em esquema de app é recusado; o mesmo esquema sem userinfo segue aceito', () => {
  assert.equal(classifyRedirectUri('com.evil.app://user@chatgpt.com/cb').ok, false);
  assert.equal(classifyRedirectUri('com.evil.app://user:senha@chatgpt.com/cb').ok, false);
  assert.equal(classifyRedirectUri('com.praxis.app://callback').ok, true);
});

test('cota por conta no MCP: vários clientes da mesma conta somam no teto da conta; outra conta não é afetada', () => {
  const nowMs = Date.parse('2026-12-15T12:00:00.000Z');
  const limiter = createMcpRateLimiter({ maxWrites: 2, maxAccountWrites: 3, maxReads: 5, maxAccountReads: 6, now: () => nowMs });
  const write = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'praxis.tasks.create', arguments: { title: 'x' } } };
  const verdicts = ['c1', 'c1', 'c2', 'c2', 'c3'].map((clientId) => limiter.consume({ userId: 'a', clientId, body: write }));
  assert.deepEqual(verdicts.map((v) => v.allowed), [true, true, true, false, false]);
  assert.equal(verdicts[3].bucket, 'account_write');
  assert.equal(verdicts[3].status, 429);
  assert.equal(limiter.consume({ userId: 'b', clientId: 'c1', body: write }).allowed, true);
  const read = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
  const reads = Array.from({ length: 8 }, (_, i) => limiter.consume({ userId: 'r', clientId: `k${i % 4}`, body: read }).allowed);
  assert.deepEqual(reads, [true, true, true, true, true, true, false, false]);
});

test('8.10: depois de desligar a conexão, o token antigo recebe 401 no MCP', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN, PRAXIS_MCP_ACCOUNTS: undefined });
  const db = setupDb(t);
  const nowMs = Date.parse('2026-12-15T12:00:00.000Z');
  const client = publicClient(db, nowMs);
  db.prepare('INSERT INTO praxis_oauth_grants (user_id, client_id, scope, redirect_uri, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run('owner-1', client.client_id, 'routine:read', 'https://chatgpt.com/cb', '2026-12-15T11:00:00.000Z', '2026-12-15T11:00:00.000Z');
  const { access_token: token } = issueTokenPair(db, { userId: 'owner-1', clientId: client.client_id, scope: 'routine:read', resource: RESOURCE, now: nowMs });
  const app = express();
  app.use(express.json());
  app.use('/api/mcp', createMcpRouter({ controlDb: db, tenant: null, services: {}, now: () => nowMs, handlePost: (_req, res) => res.json({ ok: true }) }));
  const srv = await startTestServer(app);
  t.after(() => srv.close());
  const post = () => fetch(`${srv.base}/api/mcp`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
  assert.equal((await post()).status, 200);
  const result = disconnectUserClient(db, 'owner-1', client.client_id, { now: nowMs });
  assert.ok(result.revoked_tokens >= 1);
  assert.equal((await post()).status, 401);
});
