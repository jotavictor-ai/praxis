/**
 * Unidade 1 · A5-1 do Argos:
 * (a) Teto diário de ESCRITA por conta no MCP (além dos 60/min):
 *     padrão 500 escritas/dia por conta, configurável por PRAXIS_MCP_DAILY_WRITES,
 *     contado no banco (sobrevive a reinício), resposta de erro clara em português com quando volta.
 * (b) No limite de cadastro de cliente (DCR) e authorize por visitante,
 *     IPv6 agrupado por /64 e IPv4 por endereço, com 1000 endereços na mesma /64 contando como um visitante.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import express from 'express';
import { initAuthSchema } from './praxisAuth.js';
import { ensureOAuthTables } from './lib/oauth/schema.js';
import { issueTokenPair } from './lib/oauth/tokens.js';
import { createMcpRouter } from './routes/mcp.js';
import { createOAuthRouter } from './routes/oauth.js';
import {
  DEFAULT_MCP_DAILY_WRITE_LIMIT,
  mcpDailyWriteLimit,
} from './lib/mcp/auth.js';
import { normalizeVisitorIpKey, visitorKeyFromRequest } from './lib/portaLimits.js';
import { startTestServer } from './test-support/helpers.mjs';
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

function seedControlDb(db) {
  initAuthSchema(db);
  ensureOAuthTables(db);
  const insert = db.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, ?, ?)',
  );
  insert.run('owner-1', 'jota', 'h1', 'João', 1, 0);
  insert.run('user-2', 'maria', 'h2', 'Maria', 0, 0);
  acceptTermsInDb(db, 'user-2');
}

function makeWriteBody(title = 'Tarefa teste') {
  return {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'praxis.tasks.create', arguments: { title } },
  };
}

function makeReadBody() {
  return {
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: 'praxis.tasks.list', arguments: {} },
  };
}

test('A5-1(a): mcpDailyWriteLimit usa padrão 500, aceita PRAXIS_MCP_DAILY_WRITES e rejeita valores inválidos', () => {
  assert.equal(DEFAULT_MCP_DAILY_WRITE_LIMIT, 500);
  assert.equal(mcpDailyWriteLimit({}), 500);
  assert.equal(mcpDailyWriteLimit({ PRAXIS_MCP_DAILY_WRITES: '' }), 500);
  assert.equal(mcpDailyWriteLimit({ PRAXIS_MCP_DAILY_WRITES: '120' }), 120);
  assert.equal(mcpDailyWriteLimit({ PRAXIS_MCP_DAILY_WRITES: '0' }), 0);
  assert.equal(mcpDailyWriteLimit({ PRAXIS_MCP_DAILY_WRITES: '-5' }), 500);
  assert.equal(mcpDailyWriteLimit({ PRAXIS_MCP_DAILY_WRITES: 'abc' }), 500);
  assert.equal(mcpDailyWriteLimit({ PRAXIS_MCP_DAILY_WRITES: '12.5' }), 500);
});

test('A5-1(a): padrão 500 escritas/dia por conta — 500 passam, 501ª dá 429 em português com quando volta; leituras e outra conta seguem', async (t) => {
  withEnv(t, {
    PRAXIS_MCP: '1',
    PRAXIS_MCP_ACCOUNTS: 'all',
    PRAXIS_PUBLIC_ORIGIN: ORIGIN,
    PRAXIS_MCP_DAILY_WRITES: undefined,
  });

  const db = new Database(':memory:');
  t.after(() => db.close());
  seedControlDb(db);

  // 2026-12-18 22:00 Fortaleza = 2026-12-19T01:00:00.000Z (meia-noite Fortaleza = 2026-12-19T03:00:00.000Z, dia 19/12/2026)
  let currentNow = Date.parse('2026-12-19T01:00:00.000Z');
  const now = () => currentNow;

  const app = express();
  app.use(express.json());
  app.use('/api/mcp', createMcpRouter({
    controlDb: db,
    tenant: null,
    services: {},
    now,
    rateLimits: { maxWrites: 1000, maxAccountWrites: 1000, maxReads: 1000, maxAccountReads: 1000 },
    handlePost: (_req, res) => res.status(200).json({ ok: true }),
  }));

  const srv = await startTestServer(app);
  t.after(() => srv.close());

  const tokOwnerA = issueTokenPair(db, { userId: 'owner-1', clientId: 'cli-a', scope: 'routine:read routine:write', resource: RESOURCE, now: currentNow }).access_token;
  const tokOwnerB = issueTokenPair(db, { userId: 'owner-1', clientId: 'cli-b', scope: 'routine:read routine:write', resource: RESOURCE, now: currentNow }).access_token;
  const tokMaria = issueTokenPair(db, { userId: 'user-2', clientId: 'cli-a', scope: 'routine:read routine:write', resource: RESOURCE, now: currentNow }).access_token;

  const post = (token, body) => fetch(`${srv.base}/api/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

  // Alterna entre dois clientes da mesma conta: somam juntos no teto diário de 500
  for (let i = 0; i < 500; i += 1) {
    const token = i % 2 === 0 ? tokOwnerA : tokOwnerB;
    const res = await post(token, makeWriteBody(`t-${i}`));
    assert.equal(res.status, 200, `escrita ${i + 1} deveria passar`);
  }

  // 501ª escrita: 429 claro em português com quando volta
  const blocked = await post(tokOwnerB, makeWriteBody('t-501'));
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('cache-control'), 'no-store');
  const retryAfter = Number(blocked.headers.get('retry-after'));
  assert.equal(retryAfter, 7200, 'faltam 2h (7200s) até 00:00 em Fortaleza');
  const body = await blocked.json();
  assert.equal(body.error, 'daily_write_limit_exceeded');
  assert.equal(body.code, 'daily_write_limit_exceeded');
  assert.equal(body.limit, 500);
  assert.equal(body.used, 500);
  assert.equal(body.resets_at, '2026-12-19T03:00:00.000Z');
  assert.equal(body.retry_after, 7200);
  assert.match(body.message, /500/);
  assert.match(body.message, /00:00/);
  assert.match(body.message, /19\/12\/2026/);
  assert.doesNotMatch(body.message, /[\u2014\u2013]/);

  // Leituras da mesma conta continuam liberadas
  assert.equal((await post(tokOwnerA, makeReadBody())).status, 200);

  // Outra conta continua liberada
  assert.equal((await post(tokMaria, makeWriteBody('maria-1'))).status, 200);

  // Após a meia-noite de Fortaleza (2026-12-19T03:00:00.000Z), volta a aceitar (novo token porque o anterior dura 1 h)
  currentNow = Date.parse('2026-12-19T03:00:01.000Z');
  const tokNextDay = issueTokenPair(db, {
    userId: 'owner-1',
    clientId: 'cli-a',
    scope: 'routine:read routine:write',
    resource: RESOURCE,
    now: currentNow,
  }).access_token;
  assert.equal((await post(tokNextDay, makeWriteBody('dia-seguinte'))).status, 200);
});

test('A5-1(a): contador diário sobrevive a reinício do processo e respeita PRAXIS_MCP_DAILY_WRITES + lote atômico', async (t) => {
  withEnv(t, {
    PRAXIS_MCP: '1',
    PRAXIS_MCP_ACCOUNTS: 'all',
    PRAXIS_PUBLIC_ORIGIN: ORIGIN,
    PRAXIS_MCP_DAILY_WRITES: '4',
  });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-a51-restart-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbPath = path.join(dir, 'control.db');

  const nowMs = Date.parse('2026-12-18T15:00:00.000Z');
  const now = () => nowMs;

  // Processo 1: abre o arquivo SQLite, grava 2 escritas e encerra
  const db1 = new Database(dbPath);
  seedControlDb(db1);
  const { access_token: token } = issueTokenPair(db1, {
    userId: 'user-2',
    clientId: 'cli-1',
    scope: 'routine:read routine:write',
    resource: RESOURCE,
    now: nowMs,
  });

  const app1 = express();
  app1.use(express.json());
  app1.use('/api/mcp', createMcpRouter({
    controlDb: db1,
    tenant: null,
    services: {},
    now,
    handlePost: (_req, res) => res.status(200).json({ ok: true }),
  }));
  const srv1 = await startTestServer(app1);

  for (let i = 0; i < 2; i += 1) {
    const res = await fetch(`${srv1.base}/api/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(makeWriteBody(`before-${i}`)),
    });
    assert.equal(res.status, 200);
  }
  await srv1.close();
  db1.close();

  // Processo 2 (reinício): reabre o mesmo SQLite com estado de memória zerado
  const db2 = new Database(dbPath);
  t.after(() => db2.close());
  const app2 = express();
  app2.use(express.json());
  app2.use('/api/mcp', createMcpRouter({
    controlDb: db2,
    tenant: null,
    services: {},
    now,
    handlePost: (_req, res) => res.status(200).json({ ok: true }),
  }));
  const srv2 = await startTestServer(app2);
  t.after(() => srv2.close());

  const post2 = (body) => fetch(`${srv2.base}/api/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

  // Lote com 3 escritas quando só restam 2 (2/4 usados antes do reinício): rejeita 429 sem queimar as 2 vagas
  const batchTooBig = await post2([makeWriteBody('b1'), makeWriteBody('b2'), makeWriteBody('b3')]);
  assert.equal(batchTooBig.status, 429);

  // As 2 vagas restantes ainda funcionam depois do reinício
  assert.equal((await post2(makeWriteBody('after-1'))).status, 200);
  assert.equal((await post2(makeWriteBody('after-2'))).status, 200);

  // 5ª escrita no dia (2 antes + 2 depois = 4): bloqueada com 429
  const fifth = await post2(makeWriteBody('after-3'));
  assert.equal(fifth.status, 429);
  const fifthJson = await fifth.json();
  assert.equal(fifthJson.limit, 4);
  assert.equal(fifthJson.used, 4);

  // PRAXIS_MCP_DAILY_WRITES=0 bloqueia mesmo sem uso anterior
  process.env.PRAXIS_MCP_DAILY_WRITES = '0';
  const tokOwner = issueTokenPair(db2, {
    userId: 'owner-1',
    clientId: 'cli-1',
    scope: 'routine:write',
    resource: RESOURCE,
    now: nowMs,
  }).access_token;
  const zeroRes = await fetch(`${srv2.base}/api/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${tokOwner}`, 'content-type': 'application/json' },
    body: JSON.stringify(makeWriteBody('blocked-zero')),
  });
  assert.equal(zeroRes.status, 429);
});

test('A5-1(b): normalizeVisitorIpKey agrupa IPv6 por /64, mantém IPv4 por endereço e desembrulha IPv4-mapped IPv6', () => {
  // IPv4 por endereço
  assert.equal(normalizeVisitorIpKey('198.51.100.7'), '198.51.100.7');
  assert.equal(normalizeVisitorIpKey('198.51.100.8'), '198.51.100.8');
  assert.equal(normalizeVisitorIpKey('198.51.100.7:54321'), '198.51.100.7');

  // IPv4-mapped IPv6 NÃO cai no mesmo /64 — vira o próprio IPv4
  assert.equal(normalizeVisitorIpKey('::ffff:198.51.100.7'), '198.51.100.7');
  assert.equal(normalizeVisitorIpKey('::ffff:198.51.100.8'), '198.51.100.8');
  assert.equal(normalizeVisitorIpKey('::ffff:c633:6407'), '198.51.100.7');
  assert.equal(normalizeVisitorIpKey('0:0:0:0:0:FFFF:198.51.100.7'), '198.51.100.7');

  // IPv6 agrupado por /64 (comprimido, maiúsculas, zeros à esquerda, colchetes e zona)
  const expectedPrefix = '2001:0db8:cafe:0001::/64';
  assert.equal(normalizeVisitorIpKey('2001:db8:cafe:1::1'), expectedPrefix);
  assert.equal(normalizeVisitorIpKey('2001:0DB8:CAFE:0001:ffff:ffff:ffff:ffff'), expectedPrefix);
  assert.equal(normalizeVisitorIpKey('[2001:db8:cafe:1::42]:443'), expectedPrefix);
  assert.equal(normalizeVisitorIpKey('2001:db8:cafe:1::99%eth0'), expectedPrefix);

  // Outro /64 vira outro visitante
  assert.equal(normalizeVisitorIpKey('2001:db8:cafe:2::1'), '2001:0db8:cafe:0002::/64');
  assert.notEqual(
    normalizeVisitorIpKey('2001:db8:cafe:1::1'),
    normalizeVisitorIpKey('2001:db8:cafe:2::1'),
  );

  // 1000 endereços IPv6 na mesma /64 geram exatamente 1 chave de visitante
  const keys = new Set();
  for (let i = 1; i <= 1000; i += 1) {
    const a = ((i * 7919) & 0xffff).toString(16);
    const b = ((i * 104729) & 0xffff).toString(16);
    const ip = `2001:db8:abcd:ef01:${a}:${b}::${i.toString(16)}`;
    keys.add(visitorKeyFromRequest({ headers: { 'x-vercel-forwarded-for': ip } }));
  }
  assert.equal(keys.size, 1);
  assert.equal([...keys][0], '2001:0db8:abcd:ef01::/64');
});

test('A5-1(b): 1000 registros DCR vindos de 1000 IPs IPv6 na mesma /64 contam como um visitante (limite por hora e teto R2 de 20/6h)', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN });

  // Parte 1: teto por hora padrão (10/h) — 1000 IPs na mesma /64 -> 10 passam, 990 recebem 429
  const db1 = new Database(':memory:');
  t.after(() => db1.close());
  seedControlDb(db1);
  const nowMs = Date.parse('2026-12-18T12:00:00.000Z');

  const app1 = express();
  app1.use(express.json());
  app1.use('/api/oauth', createOAuthRouter({ controlDb: db1, now: () => nowMs }));
  const srv1 = await startTestServer(app1);
  t.after(() => srv1.close());

  const register = (base, ip, idx) => fetch(`${base}/api/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': ip },
    body: JSON.stringify({
      client_name: `IA-${idx}`,
      redirect_uris: [`https://ia-${idx}.example/cb`],
      token_endpoint_auth_method: 'none',
    }),
  });

  let created1 = 0;
  let limited1 = 0;
  for (let i = 0; i < 1000; i += 1) {
    const ip = `2001:db8:1111:2222:${(i >> 8).toString(16)}::${(i & 0xff).toString(16)}`;
    const res = await register(srv1.base, ip, i);
    if (res.status === 201) created1 += 1;
    else if (res.status === 429) limited1 += 1;
    else assert.fail(`status inesperado ${res.status} na tentativa ${i}`);
  }
  assert.equal(created1, 10, 'apenas os 10 primeiros registros na mesma /64 podem passar');
  assert.equal(limited1, 990, 'os outros 990 IPs da mesma /64 devem receber 429');

  // Outra faixa /64 e um IPv4 continuam registrando normalmente
  assert.equal((await register(srv1.base, '2001:db8:1111:2223::1', 2001)).status, 201);
  assert.equal((await register(srv1.base, '198.51.100.10', 2002)).status, 201);
  assert.equal((await register(srv1.base, '198.51.100.11', 2003)).status, 201);

  // Parte 2: cenário do Argos — teto R2 de 20 por visitante em 6h (mesmo com teto por hora folgado)
  const db2 = new Database(':memory:');
  t.after(() => db2.close());
  seedControlDb(db2);
  const app2 = express();
  app2.use(express.json());
  app2.use('/api/oauth', createOAuthRouter({
    controlDb: db2,
    now: () => nowMs,
    limits: { registerPerVisitorMax: 1000 },
  }));
  const srv2 = await startTestServer(app2);
  t.after(() => srv2.close());

  const statuses = [];
  for (let i = 0; i < 25; i += 1) {
    const ip = `2001:db8:9999:aaaa::${(i + 1).toString(16)}`;
    statuses.push((await register(srv2.base, ip, i)).status);
  }
  assert.deepEqual(
    statuses,
    [...Array(20).fill(201), ...Array(5).fill(429)],
    '25 IPs na mesma /64 devem levar 429 a partir do 21º',
  );
  // Visitante de outra /64 ainda registra
  assert.equal((await register(srv2.base, '2001:db8:9999:aaab::1', 99)).status, 201);
});

test('A5-1(b): /authorize também agrupa IPv6 por /64 no limite por visitante', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN });
  const db = new Database(':memory:');
  t.after(() => db.close());
  seedControlDb(db);
  const nowMs = Date.parse('2026-12-18T12:00:00.000Z');

  const app = express();
  app.use(express.json());
  app.use('/api/oauth', createOAuthRouter({
    controlDb: db,
    now: () => nowMs,
    limits: { authorizePerVisitorMax: 5 },
  }));
  const srv = await startTestServer(app);
  t.after(() => srv.close());

  const callAuth = (ip) => fetch(`${srv.base}/api/oauth/authorize?client_id=inexistente&redirect_uri=https://chatgpt.com/cb`, {
    redirect: 'manual',
    headers: { 'x-vercel-forwarded-for': ip },
  });

  const statuses = [];
  for (let i = 1; i <= 7; i += 1) {
    statuses.push((await callAuth(`2001:db8:4444:5555::${i.toString(16)}`)).status);
  }
  assert.deepEqual(statuses, [400, 400, 400, 400, 400, 429, 429]);
  assert.equal((await callAuth('2001:db8:4444:5556::1')).status, 400, 'outra /64 não é barrada');
});
