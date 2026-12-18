/**
 * Unidade B2 · Servidor MCP por pedido (api/lib/mcp/server.js e api/routes/mcp.js):
 * - Cada POST cria McpServer novo + transporte Streamable HTTP sem sessão, resposta JSON
 * - tools/list filtrado estritamente pelos escopos concedidos (e legacy_owner para governance.status)
 * - Ferramenta fora do escopo retorna 403 com WWW-Authenticate error="insufficient_scope", scope="..."
 * - Cada handler roda dentro do próprio tenant.runAs(ownerKeyOf(user), ...)
 * - Duas contas em paralelo (Promise.all intercalado) provam isolamento total sem vazamento
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import Database from 'better-sqlite3';
import { z } from 'zod';
import { initAuthSchema, LEGACY_OWNER } from './praxisAuth.js';
import { createTenantDb } from './lib/tenantDb.js';
import { ensureOAuthTables } from './lib/oauth/schema.js';
import { issueTokenPair } from './lib/oauth/tokens.js';
import { createMcpRouter } from './routes/mcp.js';
import { startTestServer } from './test-support/helpers.mjs';
import { acceptTermsInDb } from './test-support/terms.mjs';

const ORIGIN = 'https://onepraxis.app';
const RESOURCE = `${ORIGIN}/api/mcp`;
const CLIENT_A = 'https://ia-a.exemplo/client.json';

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

async function setupMcpServerTest(t, { tools } = {}) {
  withEnv(t, {
    PRAXIS_MCP: '1',
    PRAXIS_MCP_ACCOUNTS: 'all',
    PRAXIS_PUBLIC_ORIGIN: ORIGIN,
  });

  const controlDb = new Database(':memory:');
  initAuthSchema(controlDb);
  ensureOAuthTables(controlDb);

  controlDb.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('owner-1', 'jota', 'hash-1', 'João Victor', 1, 0);
  controlDb.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('user-2', 'maria', 'hash-2', 'Maria', 0, 0);
  acceptTermsInDb(controlDb, 'user-2'); // conta inserida por SQL nasce sem o aceite (FROZEN 12.10)

  // Dois bancos isolados em memória: um para 'legacy' (owner-1) e outro para 'user-2'
  const legacyDb = new Database(':memory:');
  const user2Db = new Database(':memory:');
  for (const [db, label] of [[legacyDb, 'SEGREDO-CONTA-LEGACY'], [user2Db, 'SEGREDO-CONTA-USER2']]) {
    db.exec('CREATE TABLE items (id TEXT PRIMARY KEY, secret TEXT NOT NULL)');
    db.prepare('INSERT INTO items (id, secret) VALUES (?, ?)').run('row-1', label);
  }

  const tenant = createTenantDb({
    bootDb: legacyDb,
    open: (ownerKey) => {
      if (ownerKey === LEGACY_OWNER) return legacyDb;
      if (ownerKey === 'user-2') return user2Db;
      throw new Error(`Conta desconhecida: ${ownerKey}`);
    },
  });
  tenant.seal();

  const currentNow = Date.parse('2026-12-11T18:00:00.000Z');
  const app = express();
  app.use(express.json());
  app.use(
    '/api/mcp',
    createMcpRouter({
      controlDb,
      tenant,
      services: {},
      now: () => currentNow,
      ...(tools ? { tools } : {}),
    }),
  );

  const server = await startTestServer(app);
  t.after(async () => {
    await server.close();
    tenant.closeAll();
    legacyDb.close();
    user2Db.close();
    controlDb.close();
  });

  const issue = (userId, scope) =>
    issueTokenPair(controlDb, {
      userId,
      clientId: CLIENT_A,
      scope,
      resource: RESOURCE,
      now: currentNow,
    }).access_token;

  const rpc = async (token, payload) => {
    const res = await fetch(`${server.base}/api/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* corpo não JSON */ }
    return { status: res.status, headers: res.headers, json, text };
  };

  return { tenant, issue, rpc };
}

test('B2: initialize + tools/list sem sessão retorna JSON filtrado pelos escopos concedidos e legacy_owner', async (t) => {
  const { issue, rpc } = await setupMcpServerTest(t);

  const ownerRoutineOnly = issue('owner-1', 'routine:read');
  const ownerAll = issue(
    'owner-1',
    'routine:read routine:write finance:read finance:write business:read business:write crm:read governance:read',
  );
  const memberWithGov = issue('user-2', 'routine:read governance:read');

  // initialize funciona em modo stateless (sem Mcp-Session-Id) e devolve JSON
  const initRes = await rpc(ownerRoutineOnly, {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'teste-b2', version: '1.0.0' },
    },
  });
  assert.equal(initRes.status, 200, initRes.text);
  assert.match(initRes.headers.get('content-type') || '', /application\/json/i);
  assert.equal(initRes.headers.get('mcp-session-id'), null, 'transporte deve ser sem sessão');
  assert.equal(initRes.headers.get('cache-control'), 'no-store');
  assert.equal(initRes.json?.result?.serverInfo?.name, 'praxis');

  // tools/list com apenas routine:read -> exatamente as 10 leituras de rotina
  const listRoutine = await rpc(ownerRoutineOnly, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
  assert.equal(listRoutine.status, 200, listRoutine.text);
  assert.deepEqual(
    listRoutine.json.result.tools.map((tool) => tool.name).sort(),
    [
      'praxis.agenda.read',
      'praxis.focus.summary',
      'praxis.goals.list',
      'praxis.habits.list',
      'praxis.ideas.list',
      'praxis.projects.list',
      'praxis.purchases.list',
      'praxis.review.summary',
      'praxis.tasks.list',
      'praxis.today.summary',
    ],
  );

  // tools/list do titular com todos os escopos -> todas as 35 ferramentas
  const listAll = await rpc(ownerAll, { jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} });
  assert.equal(listAll.status, 200, listAll.text);
  assert.equal(listAll.json.result.tools.length, 35);
  assert.ok(listAll.json.result.tools.some((tool) => tool.name === 'praxis.governance.status'));

  // conta não titular NÃO vê praxis.governance.status mesmo se o token trouxesse governance:read
  const listMember = await rpc(memberWithGov, { jsonrpc: '2.0', id: 4, method: 'tools/list', params: {} });
  assert.equal(listMember.status, 200, listMember.text);
  assert.equal(
    listMember.json.result.tools.some((tool) => tool.name === 'praxis.governance.status'),
    false,
    'governance.status só existe para legacy_owner',
  );
});

test('B2: chamar ferramenta fora do escopo retorna 403 insufficient_scope com WWW-Authenticate exato', async (t) => {
  const { issue, rpc } = await setupMcpServerTest(t);
  const routineOnlyToken = issue('owner-1', 'routine:read');
  const memberGovToken = issue('user-2', 'routine:read governance:read');

  // Chamar ferramenta de finance:read tendo apenas routine:read
  const finCall = await rpc(routineOnlyToken, {
    jsonrpc: '2.0',
    id: 10,
    method: 'tools/call',
    params: { name: 'praxis.finance.overview', arguments: {} },
  });
  assert.equal(finCall.status, 403, finCall.text);
  assert.equal(finCall.headers.get('cache-control'), 'no-store');
  assert.equal(
    finCall.headers.get('www-authenticate'),
    'Bearer error="insufficient_scope", scope="finance:read"',
  );
  assert.equal(finCall.json?.error, 'insufficient_scope');
  assert.equal(finCall.json?.scope, 'finance:read');

  // Chamar escrita tendo apenas leitura
  const writeCall = await rpc(routineOnlyToken, {
    jsonrpc: '2.0',
    id: 11,
    method: 'tools/call',
    params: { name: 'praxis.tasks.create', arguments: { title: 'Não autorizado' } },
  });
  assert.equal(writeCall.status, 403, writeCall.text);
  assert.equal(
    writeCall.headers.get('www-authenticate'),
    'Bearer error="insufficient_scope", scope="routine:write"',
  );
  assert.equal(writeCall.json?.error, 'insufficient_scope');

  // Conta não titular tentando chamar praxis.governance.status recebe 403 insufficient_scope
  const govMemberCall = await rpc(memberGovToken, {
    jsonrpc: '2.0',
    id: 12,
    method: 'tools/call',
    params: { name: 'praxis.governance.status', arguments: {} },
  });
  assert.equal(govMemberCall.status, 403, govMemberCall.text);
  assert.equal(
    govMemberCall.headers.get('www-authenticate'),
    'Bearer error="insufficient_scope", scope="governance:read"',
  );
  assert.equal(govMemberCall.json?.error, 'insufficient_scope');
});

test('B2: duas contas em paralelo com chamadas intercaladas em Promise.all não vazam contexto nem dados', async (t) => {
  // Ferramenta de prova com pausas assíncronas intercaladas para forçar troca de contexto entre contas
  const probeTool = {
    name: 'praxis.tasks.list',
    description: 'Ferramenta de prova de isolamento por conta',
    scope: 'routine:read',
    kind: 'read',
    inputSchema: z.object({
      delay_ms: z.number().int().min(0).max(200).optional(),
      tag: z.string().optional(),
    }).strict(),
    handler: async (args, { tenant, ownerKey, auth }) => {
      const beforeOwner = tenant.currentUserId();
      const beforeRow = tenant.db.prepare('SELECT secret FROM items WHERE id = ?').get('row-1');
      await new Promise((resolve) => setTimeout(resolve, args.delay_ms ?? 0));
      const midOwner = tenant.currentUserId();
      await Promise.resolve();
      const afterRow = tenant.db.prepare('SELECT secret FROM items WHERE id = ?').get('row-1');
      const afterOwner = tenant.currentUserId();
      return {
        tag: args.tag ?? null,
        userId: auth.user.id,
        ownerKey,
        beforeOwner,
        midOwner,
        afterOwner,
        beforeSecret: beforeRow.secret,
        afterSecret: afterRow.secret,
      };
    },
  };

  const { issue, rpc } = await setupMcpServerTest(t, { tools: [probeTool] });
  const tokenLegacy = issue('owner-1', 'routine:read');
  const tokenUser2 = issue('user-2', 'routine:read');

  // 20 chamadas intercaladas em paralelo com atrasos alternados
  const calls = [];
  for (let i = 0; i < 20; i += 1) {
    const isLegacy = i % 2 === 0;
    const token = isLegacy ? tokenLegacy : tokenUser2;
    const delayMs = isLegacy ? (25 - (i % 5) * 4) : ((i % 5) * 5);
    calls.push(
      rpc(token, {
        jsonrpc: '2.0',
        id: 100 + i,
        method: 'tools/call',
        params: {
          name: 'praxis.tasks.list',
          arguments: { delay_ms: delayMs, tag: `${isLegacy ? 'legacy' : 'user2'}-${i}` },
        },
      }).then((res) => ({ isLegacy, i, res })),
    );
  }

  const results = await Promise.all(calls);
  for (const { isLegacy, i, res } of results) {
    assert.equal(res.status, 200, `chamada ${i} falhou: ${res.text}`);
    assert.equal(res.json?.result?.isError, undefined, `chamada ${i} retornou erro: ${res.text}`);
    const payload = JSON.parse(res.json.result.content[0].text);
    const expectedOwner = isLegacy ? LEGACY_OWNER : 'user-2';
    const expectedSecret = isLegacy ? 'SEGREDO-CONTA-LEGACY' : 'SEGREDO-CONTA-USER2';

    assert.equal(payload.ownerKey, expectedOwner, `ownerKey trocado em ${i}`);
    assert.equal(payload.beforeOwner, expectedOwner, `beforeOwner vazou em ${i}`);
    assert.equal(payload.midOwner, expectedOwner, `midOwner vazou em ${i}`);
    assert.equal(payload.afterOwner, expectedOwner, `afterOwner vazou em ${i}`);
    assert.equal(payload.beforeSecret, expectedSecret, `beforeSecret vazou em ${i}`);
    assert.equal(payload.afterSecret, expectedSecret, `afterSecret vazou em ${i}`);
  }
});
