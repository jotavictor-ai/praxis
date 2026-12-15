/**
 * Unidade D5 · Memória por conta no MCP (FROZEN 11.8, achado I4):
 * - Janela de repetição (idempotência) e limitador MCP têm teto de 500 entradas por conta,
 *   além do teto total (5000).
 * - Uma conta que cria 600 entradas nunca expulsa a entrada de outra conta e fica com no máximo 500.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import express from 'express';
import { initAuthSchema } from './praxisAuth.js';
import { ensureOAuthTables } from './lib/oauth/schema.js';
import { issueTokenPair } from './lib/oauth/tokens.js';
import { createMcpRouter } from './routes/mcp.js';
import { startTestServer } from './test-support/helpers.mjs';
import {
  createMcpIdempotencyStore,
  DEFAULT_MAX_IDEMPOTENCY_ENTRIES,
  DEFAULT_MAX_IDEMPOTENCY_ENTRIES_PER_ACCOUNT,
} from './lib/mcp/idempotency.js';
import {
  createMcpRateLimiter,
  DEFAULT_MCP_MAX_TRACKED_KEYS,
  DEFAULT_MCP_MAX_TRACKED_KEYS_PER_ACCOUNT,
} from './lib/mcp/auth.js';
import { acceptTermsInDb } from './test-support/terms.mjs';

test('D5 idempotência (FROZEN 11.8, I4): conta com 600 entradas fica em no máximo 500 e nunca expulsa outra conta', async () => {
  assert.equal(DEFAULT_MAX_IDEMPOTENCY_ENTRIES, 5000);
  assert.equal(DEFAULT_MAX_IDEMPOTENCY_ENTRIES_PER_ACCOUNT, 500);

  let nowMs = Date.parse('2026-12-11T18:00:00.000Z');
  const store = createMcpIdempotencyStore({ now: () => nowMs });

  // Conta B grava uma entrada que precisa sobreviver
  let victimExecutions = 0;
  const victimInput = { text: 'captura protegida da conta B' };
  const firstB = await store.run(
    { userId: 'conta-b', clientId: 'client-1', toolName: 'praxis.captures.add_text', input: victimInput },
    () => {
      victimExecutions += 1;
      return { content: [{ type: 'text', text: `cap-b-${victimExecutions}` }], isError: false };
    },
  );
  assert.equal(firstB.replayed, false);
  assert.equal(victimExecutions, 1);

  // Conta A cria 600 entradas distintas dentro da janela de 120 s
  let attackerExecutions = 0;
  for (let i = 0; i < 600; i += 1) {
    nowMs += 10;
    const res = await store.run(
      { userId: 'conta-a', clientId: 'client-1', toolName: 'praxis.captures.add_text', input: { text: `flood-${i}` } },
      () => {
        attackerExecutions += 1;
        return { content: [{ type: 'text', text: `cap-a-${i}` }], isError: false };
      },
    );
    assert.equal(res.replayed, false);
  }
  assert.equal(attackerExecutions, 600);

  // Conta A fica com no máximo 500 entradas; conta B mantém a sua
  assert.equal(store.sizeForAccount('conta-a'), 500);
  assert.equal(store.sizeForAccount('conta-b'), 1);

  // Entrada da conta B continua no cache (replay sem reexecutar!)
  const replayB = await store.run(
    { userId: 'conta-b', clientId: 'client-1', toolName: 'praxis.captures.add_text', input: victimInput },
    () => {
      victimExecutions += 1;
      return { content: [{ type: 'text', text: 'nao-deveria-rodar' }], isError: false };
    },
  );
  assert.equal(replayB.replayed, true, 'conta A não pode ter expulsado a entrada da conta B');
  assert.equal(victimExecutions, 1);

  // As 100 entradas mais antigas da conta A (0..99) foram expulsas, e a mais recente (599) continuou
  const evictedA = await store.run(
    { userId: 'conta-a', clientId: 'client-1', toolName: 'praxis.captures.add_text', input: { text: 'flood-0' } },
    () => ({ content: [{ type: 'text', text: 'reexecutado' }], isError: false }),
  );
  assert.equal(evictedA.replayed, false, 'a entrada mais antiga da própria conta A deveria ter saído');

  const keptA = await store.run(
    { userId: 'conta-a', clientId: 'client-1', toolName: 'praxis.captures.add_text', input: { text: 'flood-599' } },
    () => ({ content: [{ type: 'text', text: 'nao-deveria-rodar' }], isError: false }),
  );
  assert.equal(keptA.replayed, true, 'entradas recentes da conta A dentro das 500 permanecem');
  assert.equal(store.sizeForAccount('conta-a'), 500);
});

test('D5 limitador MCP (FROZEN 11.8, I4): conta com 600 entradas fica em no máximo 500 e nunca expulsa outra conta', () => {
  assert.equal(DEFAULT_MCP_MAX_TRACKED_KEYS, 5000);
  assert.equal(DEFAULT_MCP_MAX_TRACKED_KEYS_PER_ACCOUNT, 500);

  let nowMs = Date.parse('2026-12-11T18:00:00.000Z');
  // Só a memória aqui: a cota por conta (Fase 5) barraria as 600 chamadas antes; ela tem teste próprio em mcp-residuos.
  const limiter = createMcpRateLimiter({
    maxReads: 2,
    maxWrites: 2,
    maxAccountReads: Infinity,
    maxAccountWrites: Infinity,
    now: () => nowMs,
  });

  const readCall = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'praxis.tasks.list', arguments: {} } };
  const writeCall = { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'praxis.tasks.create', arguments: {} } };

  // Conta B esgota sua cota de 2 leituras no client-b
  assert.equal(limiter.consume({ userId: 'conta-b', clientId: 'client-b', body: readCall }).allowed, true);
  assert.equal(limiter.consume({ userId: 'conta-b', clientId: 'client-b', body: readCall }).allowed, true);
  assert.equal(limiter.consume({ userId: 'conta-b', clientId: 'client-b', body: readCall }).allowed, false);

  // Conta A cria 600 entradas (300 leituras + 300 escritas em 600 clientIds diferentes)
  for (let i = 0; i < 600; i += 1) {
    nowMs += 10;
    const body = i % 2 === 0 ? readCall : writeCall;
    const res = limiter.consume({ userId: 'conta-a', clientId: `cli-${i}`, body });
    assert.equal(res.allowed, true);
  }

  // Conta A fica com no máximo 500 entradas; conta B mantém a sua e segue limitada
  assert.equal(limiter.sizeForAccount('conta-a'), 500);
  assert.equal(limiter.sizeForAccount('conta-b'), 1);
  assert.equal(
    limiter.consume({ userId: 'conta-b', clientId: 'client-b', body: readCall }).allowed,
    false,
    'o histórico de limite da conta B não pode ter sido expulso pela conta A',
  );
});

test('D5 memória por conta: mesmo com teto global apertado, conta A expulsa a própria entrada e preserva conta B', async () => {
  const nowMs = Date.parse('2026-12-11T18:00:00.000Z');
  // Sem a vaga mínima por conta da Fase 5 (I-3): aqui o teto total é o que está em prova.
  const store = createMcpIdempotencyStore({ maxEntries: 5, maxEntriesPerAccount: 5, reservedPerAccount: 0, now: () => nowMs });

  await store.run(
    { userId: 'conta-b', clientId: 'c1', toolName: 'praxis.captures.add_text', input: { text: 'b' } },
    () => ({ content: [{ type: 'text', text: 'ok-b' }], isError: false }),
  );
  for (let i = 0; i < 10; i += 1) {
    await store.run(
      { userId: 'conta-a', clientId: 'c1', toolName: 'praxis.captures.add_text', input: { text: `a-${i}` } },
      () => ({ content: [{ type: 'text', text: `ok-a-${i}` }], isError: false }),
    );
  }

  assert.equal(store.sizeForAccount('conta-b'), 1);
  assert.ok(store.sizeForAccount('conta-a') <= 4);
  const replayB = await store.run(
    { userId: 'conta-b', clientId: 'c1', toolName: 'praxis.captures.add_text', input: { text: 'b' } },
    () => ({ content: [{ type: 'text', text: 'nao' }], isError: false }),
  );
  assert.equal(replayB.replayed, true);
});

test('F6 memória cheia no limitador MCP (FROZEN 12.9, achado N9): conta nova sem entrada recebe 429 rate_limited retryable e não passa sem contar', async (t) => {
  const prevMcp = process.env.PRAXIS_MCP;
  const prevAccounts = process.env.PRAXIS_MCP_ACCOUNTS;
  const prevOrigin = process.env.PRAXIS_PUBLIC_ORIGIN;
  process.env.PRAXIS_MCP = '1';
  process.env.PRAXIS_MCP_ACCOUNTS = 'all';
  process.env.PRAXIS_PUBLIC_ORIGIN = 'https://dopraxis.vercel.app';
  t.after(() => {
    if (prevMcp === undefined) delete process.env.PRAXIS_MCP;
    else process.env.PRAXIS_MCP = prevMcp;
    if (prevAccounts === undefined) delete process.env.PRAXIS_MCP_ACCOUNTS;
    else process.env.PRAXIS_MCP_ACCOUNTS = prevAccounts;
    if (prevOrigin === undefined) delete process.env.PRAXIS_PUBLIC_ORIGIN;
    else process.env.PRAXIS_PUBLIC_ORIGIN = prevOrigin;
  });

  let nowMs = Date.parse('2026-12-12T10:00:00.000Z');
  const writeCall = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'praxis.tasks.create', arguments: { title: 'X' } } };

  // 1. Unidade direta do limitador com tetos pequenos: 2 entradas totais, ocupadas pela conta-a
  const limiter = createMcpRateLimiter({
    maxReads: 2,
    maxWrites: 2,
    maxTrackedKeys: 2,
    maxTrackedKeysPerAccount: 2,
    reservedPerAccount: 0, // falha fechada sem a vaga mínima da Fase 5 (I-3 tem teste próprio em mcp-residuos)
    now: () => nowMs,
  });
  assert.equal(limiter.consume({ userId: 'conta-a', clientId: 'cli-1', body: writeCall }).allowed, true);
  assert.equal(limiter.consume({ userId: 'conta-a', clientId: 'cli-2', body: writeCall }).allowed, true);
  assert.equal(limiter.size(), 2);

  // Ataque N9: conta nova sem entrada tenta 6 escritas -> TODAS negadas com 429 rate_limited retryable: true
  for (let i = 0; i < 6; i += 1) {
    const verdict = limiter.consume({ userId: 'conta-nova', clientId: 'cli-nova', body: writeCall });
    assert.equal(verdict.allowed, false, `chamada ${i + 1} da conta nova não pode passar sem contar`);
    assert.equal(verdict.status, 429);
    assert.equal(verdict.code, 'rate_limited');
    assert.equal(verdict.retryable, true);
    assert.ok(Number.isInteger(verdict.retryAfterSeconds) && verdict.retryAfterSeconds >= 1);
  }
  // Conta A não foi expulsa
  assert.equal(limiter.sizeForAccount('conta-a'), 2);
  assert.equal(limiter.sizeForAccount('conta-nova'), 0);

  // Após expirar a janela (60 s), conta nova passa normalmente e volta a respeitar o limite de 2 escritas
  nowMs += 60_000;
  assert.equal(limiter.consume({ userId: 'conta-nova', clientId: 'cli-nova', body: writeCall }).allowed, true);
  assert.equal(limiter.consume({ userId: 'conta-nova', clientId: 'cli-nova', body: writeCall }).allowed, true);
  assert.equal(limiter.consume({ userId: 'conta-nova', clientId: 'cli-nova', body: writeCall }).allowed, false);

  // 2. Via rota HTTP POST /api/mcp com tetos pequenos: conta nova recebe 429 e handler NÃO executa
  const controlDb = new Database(':memory:');
  initAuthSchema(controlDb);
  ensureOAuthTables(controlDb);
  controlDb.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('conta-a', 'ana', 'h1', 'Ana', 1, 0);
  controlDb.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('conta-nova', 'bruno', 'h2', 'Bruno', 0, 0);
  acceptTermsInDb(controlDb, 'conta-nova'); // conta inserida por SQL nasce sem o aceite (FROZEN 12.10)

  let handledNova = 0;
  const app = express();
  app.use(express.json());
  app.use('/api/mcp', createMcpRouter({
    controlDb,
    tenant: null,
    services: {},
    now: () => nowMs,
    rateLimits: { maxTrackedKeys: 2, maxTrackedKeysPerAccount: 2, maxWrites: 2, reservedPerAccount: 0 },
    handlePost: (req, res) => {
      if (req.mcpAuth.user.id === 'conta-nova') handledNova += 1;
      return res.status(200).json({ ok: true });
    },
  }));
  const srv = await startTestServer(app);
  t.after(async () => {
    await srv.close();
    controlDb.close();
  });

  const resource = 'https://dopraxis.vercel.app/api/mcp';
  const tokA1 = issueTokenPair(controlDb, { userId: 'conta-a', clientId: 'c1', scope: 'routine:write', resource, now: nowMs }).access_token;
  const tokA2 = issueTokenPair(controlDb, { userId: 'conta-a', clientId: 'c2', scope: 'routine:write', resource, now: nowMs }).access_token;
  const tokNova = issueTokenPair(controlDb, { userId: 'conta-nova', clientId: 'c1', scope: 'routine:write', resource, now: nowMs }).access_token;

  const postMcp = (token) => fetch(`${srv.base}/api/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(writeCall),
  });

  assert.equal((await postMcp(tokA1)).status, 200);
  assert.equal((await postMcp(tokA2)).status, 200);

  const deniedHttp = await postMcp(tokNova);
  assert.equal(deniedHttp.status, 429, 'conta nova com memória do limitador cheia deve receber 429');
  assert.ok(Number(deniedHttp.headers.get('retry-after')) >= 1);
  assert.equal(handledNova, 0, 'chamada recusada por memória cheia não pode executar');
});

test('F6 memória cheia na janela de repetição (FROZEN 12.9, achado N9): conta nova recebe 429 rate_limited retryable, não executa e mesma criação nunca executa duas vezes', async (t) => {
  const prevMcp = process.env.PRAXIS_MCP;
  const prevAccounts = process.env.PRAXIS_MCP_ACCOUNTS;
  const prevOrigin = process.env.PRAXIS_PUBLIC_ORIGIN;
  process.env.PRAXIS_MCP = '1';
  process.env.PRAXIS_MCP_ACCOUNTS = 'all';
  process.env.PRAXIS_PUBLIC_ORIGIN = 'https://dopraxis.vercel.app';
  t.after(() => {
    if (prevMcp === undefined) delete process.env.PRAXIS_MCP;
    else process.env.PRAXIS_MCP = prevMcp;
    if (prevAccounts === undefined) delete process.env.PRAXIS_MCP_ACCOUNTS;
    else process.env.PRAXIS_MCP_ACCOUNTS = prevAccounts;
    if (prevOrigin === undefined) delete process.env.PRAXIS_PUBLIC_ORIGIN;
    else process.env.PRAXIS_PUBLIC_ORIGIN = prevOrigin;
  });

  let nowMs = Date.parse('2026-12-12T10:00:00.000Z');
  const store = createMcpIdempotencyStore({
    maxEntries: 2,
    maxEntriesPerAccount: 2,
    reservedPerAccount: 0, // falha fechada sem a vaga mínima da Fase 5 (I-3 tem teste próprio em mcp-residuos)
    now: () => nowMs,
  });

  // Conta A ocupa todo o teto total (2 entradas)
  await store.run(
    { userId: 'conta-a', clientId: 'c1', toolName: 'praxis.tasks.create', input: { title: 'A1' } },
    () => ({ content: [{ type: 'text', text: '{"id":"a1"}' }], isError: false }),
  );
  await store.run(
    { userId: 'conta-a', clientId: 'c1', toolName: 'praxis.tasks.create', input: { title: 'A2' } },
    () => ({ content: [{ type: 'text', text: '{"id":"a2"}' }], isError: false }),
  );
  assert.equal(store.size(), 2);

  // Conta nova sem entrada tenta criar duas vezes a mesma tarefa com a memória cheia:
  // recebe 429 rate_limited retryable: true e NÃO executa nenhuma vez (nunca duplica!)
  let novaExecutions = 0;
  const createInput = { title: 'Tarefa Unica' };
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const out = await store.run(
      { userId: 'conta-nova', clientId: 'c1', toolName: 'praxis.tasks.create', input: createInput },
      () => {
        novaExecutions += 1;
        return { content: [{ type: 'text', text: `{"id":"n-${novaExecutions}"}` }], isError: false };
      },
    );
    assert.equal(novaExecutions, 0, `tentativa ${attempt} não pode executar com janela de repetição cheia`);
    assert.equal(out.replayed, false);
    assert.equal(out.status, 429);
    assert.equal(out.error?.code, 'rate_limited');
    assert.equal(out.error?.retryable, true);
    assert.equal(out.result?.isError, true);
    const parsedToolErr = JSON.parse(out.result.content[0].text);
    assert.equal(parsedToolErr.error.code, 'rate_limited');
    assert.equal(parsedToolErr.error.retryable, true);
  }

  // Entradas da conta A seguem intactas
  assert.equal(store.sizeForAccount('conta-a'), 2);
  const replayA = await store.run(
    { userId: 'conta-a', clientId: 'c1', toolName: 'praxis.tasks.create', input: { title: 'A1' } },
    () => { throw new Error('não deveria reexecutar entrada da conta A'); },
  );
  assert.equal(replayA.replayed, true);

  // Depois que o TTL (120 s) vence, a conta nova cria 1 vez e a repetição devolve replay (nunca executa 2x)
  nowMs += 120_000;
  const firstOk = await store.run(
    { userId: 'conta-nova', clientId: 'c1', toolName: 'praxis.tasks.create', input: createInput },
    () => {
      novaExecutions += 1;
      return { content: [{ type: 'text', text: `{"id":"n-${novaExecutions}"}` }], isError: false };
    },
  );
  assert.equal(firstOk.replayed, false);
  assert.equal(firstOk.result.isError, false);
  assert.equal(novaExecutions, 1);

  const secondReplay = await store.run(
    { userId: 'conta-nova', clientId: 'c1', toolName: 'praxis.tasks.create', input: createInput },
    () => {
      novaExecutions += 1;
      return { content: [{ type: 'text', text: '{"id":"duplicada"}' }], isError: false };
    },
  );
  assert.equal(secondReplay.replayed, true);
  assert.equal(novaExecutions, 1, 'a mesma criação nunca pode executar duas vezes');

  // Integração pelo roteador MCP real (handleMcpHttpRequest + server.js) com janela de repetição pequena
  const controlDb = new Database(':memory:');
  initAuthSchema(controlDb);
  ensureOAuthTables(controlDb);
  controlDb.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('conta-a', 'ana', 'h1', 'Ana', 1, 0);
  controlDb.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('conta-nova', 'bruno', 'h2', 'Bruno', 0, 0);
  acceptTermsInDb(controlDb, 'conta-nova'); // conta inserida por SQL nasce sem o aceite (FROZEN 12.10)

  const idempHttp = createMcpIdempotencyStore({ maxEntries: 1, maxEntriesPerAccount: 1, reservedPerAccount: 0, now: () => nowMs });
  let toolExecNova = 0;
  const customTool = {
    name: 'praxis.captures.add_text',
    description: 'Teste N9',
    scope: 'routine:write',
    idempotent: true,
    inputSchema: {},
    handler: (_args, ctx) => {
      if (ctx.auth.user.id === 'conta-nova') toolExecNova += 1;
      return { ok: true, owner: ctx.ownerKey };
    },
  };
  const tenant = { runAs: (_owner, fn) => fn() };
  const app = express();
  app.use(express.json());
  app.use('/api/mcp', createMcpRouter({
    controlDb,
    tenant,
    services: {},
    tools: [customTool],
    idempotency: idempHttp,
    now: () => nowMs,
  }));
  const srv = await startTestServer(app);
  t.after(async () => {
    await srv.close();
    controlDb.close();
  });

  const resource = 'https://dopraxis.vercel.app/api/mcp';
  const tokA = issueTokenPair(controlDb, { userId: 'conta-a', clientId: 'c1', scope: 'routine:write', resource, now: nowMs }).access_token;
  const tokNova = issueTokenPair(controlDb, { userId: 'conta-nova', clientId: 'c1', scope: 'routine:write', resource, now: nowMs }).access_token;
  const callCapture = async (token) => {
    const res = await fetch(`${srv.base}/api/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'praxis.captures.add_text', arguments: {} },
      }),
    });
    const json = await res.json();
    return { status: res.status, json };
  };

  // Conta A preenche a única vaga da janela de repetição
  const okA = await callCapture(tokA);
  assert.equal(okA.status, 200);
  assert.equal(Boolean(okA.json?.result?.isError), false);

  // Conta nova chama 2x: nunca executa o handler e recebe erro MCP rate_limited com retryable: true
  for (let i = 0; i < 2; i += 1) {
    const blocked = await callCapture(tokNova);
    assert.equal(toolExecNova, 0, 'handler da escrita idempotente não pode executar com memória cheia');
    assert.equal(blocked.json?.result?.isError, true);
    const payload = JSON.parse(blocked.json.result.content[0].text);
    assert.equal(payload.error.code, 'rate_limited');
    assert.equal(payload.error.retryable, true);
  }
});
