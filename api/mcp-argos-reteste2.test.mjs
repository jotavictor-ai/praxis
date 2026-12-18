/**
 * Unidade 2 · R1, R2, I-2, I-3 e I-4 (reteste2-argos.md):
 * Complementa api/mcp-residuos.test.mjs cobrindo todas as bordas e invariantes pedidas no TASK:
 * - R1: pedido sem conta só sai pelo teto se criado há MAIS de 3 min (<= 3 min sobrevive, > 3 min sai).
 * - R2: isenção do teto duro por concessão viva exige TODOS os redirect_uris com concessão (sem carona maliciosa)
 *       e aceita loopback com mesma rota em porta diferente.
 * - I-2: corrida_reserva na rota real GET /api/oauth/authorize (tanto em cache vencido quanto em forceRefresh em voo).
 * - I-3: teto por conta <= total/(contas+1) na idempotência e no limitador (unidade e roteador real com controlDb).
 * - I-4: paridade servidor (classifyRedirectUri) e tela (isNavigableRedirect) recusando userinfo em esquema de app.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import express from 'express';
import { initAuthSchema } from './praxisAuth.js';
import { ensureOAuthTables } from './lib/oauth/schema.js';
import { computeS256Challenge } from './lib/oauth/pkce.js';
import { classifyRedirectUri } from './lib/oauth/redirects.js';
import {
  createAuthorizationRequest,
  registerDcrClient,
  upsertCimdClient,
} from './lib/oauth/store.js';
import { createOAuthRouter } from './routes/oauth.js';
import { createMcpRouter } from './routes/mcp.js';
import { createMcpRateLimiter } from './lib/mcp/auth.js';
import { createMcpIdempotencyStore } from './lib/mcp/idempotency.js';
import { issueTokenPair } from './lib/oauth/tokens.js';
import { isNavigableRedirect } from '../src/components/connect-ai/consentLogic.js';
import { startTestServer } from './test-support/helpers.mjs';
import { acceptTermsInDb } from './test-support/terms.mjs';

const ORIGIN = 'https://onepraxis.app';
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

function setupDb(t, extraUsers = 0) {
  const db = new Database(':memory:');
  t.after(() => db.close());
  initAuthSchema(db);
  ensureOAuthTables(db);
  const insert = db.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, ?, ?)',
  );
  insert.run('owner-1', 'jota', 'h1', 'João', 1, 0);
  for (let i = 1; i <= extraUsers; i += 1) {
    const id = `user-${i}`;
    insert.run(id, `u${i}`, `h${i}`, `Pessoa ${i}`, 0, 0);
    acceptTermsInDb(db, id);
  }
  return db;
}

test('R1 (borda de 3 min): pedido sem conta com exatos 3 min sobrevive ao teto; com > 3 min é elegível a sair', (t) => {
  const db = setupDb(t);
  const t0 = Date.parse('2026-12-18T12:00:00.000Z');
  const client = registerDcrClient(db, {
    client_name: 'ChatGPT',
    redirect_uris: ['https://chatgpt.com/cb'],
    token_endpoint_auth_method: 'none',
  }, { now: () => t0 }).client;

  const mk = (at) => createAuthorizationRequest(db, {
    clientId: client.client_id,
    redirectUri: 'https://chatgpt.com/cb',
    scope: 'routine:read',
    state: 's',
    codeChallenge: CHALLENGE,
    resource: RESOURCE,
    now: at,
    maxRequests: 5,
  });

  const victim = mk(t0);
  // Aos exatos 3 min (180_000 ms), 10 pedidos do mesmo cliente não podem apagar o da vítima
  for (let i = 0; i < 10; i += 1) mk(t0 + 3 * MIN);
  const atExact3Min = db.prepare('SELECT id FROM praxis_oauth_requests WHERE id = ?').get(victim.id);
  assert.ok(atExact3Min, 'pedido com exatos 3 min ainda não passou de 3 min e deve sobreviver');

  // 1 ms depois (> 3 min), passa a poder sair pelo teto
  mk(t0 + 3 * MIN + 1);
  const after3Min = db.prepare('SELECT id FROM praxis_oauth_requests WHERE id = ?').get(victim.id);
  assert.equal(after3Min, undefined, 'pedido sem conta com mais de 3 min deve sair quando o teto estoura');
});

test('R2 (sem carona maliciosa): isenção do teto duro exige concessão viva para TODOS os redirect_uris do pedido', (t) => {
  const db = setupDb(t);
  const nowMs = Date.parse('2026-12-18T12:00:00.000Z');
  const existing = registerDcrClient(db, {
    client_name: 'ChatGPT',
    redirect_uris: ['https://chatgpt.com/cb'],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs - 10 * 24 * 60 * MIN }).client;
  db.prepare(
    'INSERT INTO praxis_oauth_grants (user_id, client_id, scope, redirect_uri, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('owner-1', existing.client_id, 'routine:read', 'https://chatgpt.com/cb', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z');

  // Concessão viva em loopback também
  const localExisting = registerDcrClient(db, {
    client_name: 'CLI',
    redirect_uris: ['http://127.0.0.1:4100/cb'],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs - 10 * 24 * 60 * MIN }).client;
  db.prepare(
    'INSERT INTO praxis_oauth_grants (user_id, client_id, scope, redirect_uri, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('owner-1', localExisting.client_id, 'routine:read', 'http://127.0.0.1:4100/cb', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z');

  // Enche o teto duro (10 clientes DCR recentes)
  for (let i = 0; i < 10; i += 1) {
    registerDcrClient(db, {
      client_name: `Lixo-${i}`,
      redirect_uris: [`https://lixo-${i}.example/cb`],
      token_endpoint_auth_method: 'none',
    }, { now: () => nowMs });
  }

  const reg = (body) => registerDcrClient(db, body, {
    now: () => nowMs,
    hardMaxDcrClients: 10,
    visitor: { recentRegistrations: 25 },
  });

  // 1. Apenas retorno com concessão viva -> permitido
  const legit = reg({
    client_name: 'ChatGPT',
    redirect_uris: ['https://chatgpt.com/cb'],
    token_endpoint_auth_method: 'client_secret_post',
  });
  assert.ok(legit.client.client_id);

  // 2. Retorno legítimo misturado com retorno malicioso (carona) -> BLOQUEADO com 429!
  assert.throws(
    () => reg({
      client_name: 'ChatGPT',
      redirect_uris: ['https://chatgpt.com/cb', 'https://atacante.example/cb'],
      token_endpoint_auth_method: 'client_secret_post',
    }),
    (err) => err.status === 429 && err.retryAfterSeconds === 3600,
    'retorno malicioso junto de retorno com concessão viva não pode furar o teto duro',
  );

  // 3. Loopback com mesma rota em porta diferente da concessão viva -> permitido (RFC 8252 §7.3)
  const localDiffPort = reg({
    client_name: 'CLI',
    redirect_uris: ['http://127.0.0.1:5200/cb'],
    token_endpoint_auth_method: 'client_secret_post',
  });
  assert.ok(localDiffPort.client.client_id);
});

test('I-2 (rota real /authorize): corrida durante rebusca (cache vencido e forceRefresh) nunca aceita retorno removido', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN });
  const db = setupDb(t);
  let nowMs = Date.parse('2026-12-18T12:00:00.000Z');
  const clientId = 'https://claude.example/client.json';

  upsertCimdClient(db, {
    client_id: clientId,
    client_name: 'Claude',
    client_uri: null,
    logo_uri: null,
    redirect_uris: ['https://claude.example/cb', 'https://claude.example/removido'],
  }, { now: () => nowMs });

  let release;
  let fetchStartedResolve;
  let fetchStarted = new Promise((r) => { fetchStartedResolve = r; });
  let fetchCount = 0;
  let nextDoc = {
    client_id: clientId,
    client_name: 'Claude',
    redirect_uris: ['https://claude.example/cb', 'https://claude.example/novo'],
  };
  const fetchCimd = () => {
    fetchCount += 1;
    return new Promise((resolve) => {
      release = () => resolve(nextDoc);
      fetchStartedResolve();
    });
  };

  const app = express();
  app.use('/api/oauth', createOAuthRouter({
    controlDb: db,
    now: () => nowMs,
    fetchCimd,
  }));
  const srv = await startTestServer(app);
  t.after(() => srv.close());

  const authUrl = (redirectUri) => `${srv.base}/api/oauth/authorize?` + new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    code_challenge: CHALLENGE,
    code_challenge_method: 'S256',
    state: 'st1',
  }).toString();

  // Caso A: cache ainda fresco (< 1h), pedido 1 dispara forceRefresh (pede /novo),
  // pedido 2 chega em paralelo com /removido -> espera a rebusca em voo e recebe 400 (nunca 302 da reserva!)
  const p1 = fetch(authUrl('https://claude.example/novo'), { redirect: 'manual' });
  await fetchStarted;
  const p2 = fetch(authUrl('https://claude.example/removido'), { redirect: 'manual' });
  await new Promise((r) => setTimeout(r, 30));
  release();

  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(fetchCount, 1, 'uma única busca CIMD em voo compartilhada');
  assert.equal(r1.status, 302, 'retorno novo no documento atualizado passa');
  assert.equal(r2.status, 400, 'retorno removido não pode ser aceito durante forceRefresh em voo');

  // Caso B: cache vencido (2h depois), documento agora tira /novo também; corrida entre /cb e /novo
  nowMs += 2 * 60 * MIN;
  fetchStarted = new Promise((r) => { fetchStartedResolve = r; });
  nextDoc = {
    client_id: clientId,
    client_name: 'Claude',
    redirect_uris: ['https://claude.example/cb'],
  };
  const p3 = fetch(authUrl('https://claude.example/cb'), { redirect: 'manual' });
  await fetchStarted;
  const p4 = fetch(authUrl('https://claude.example/novo'), { redirect: 'manual' });
  await new Promise((r) => setTimeout(r, 30));
  release();

  const [r3, r4] = await Promise.all([p3, p4]);
  assert.equal(fetchCount, 2);
  assert.equal(r3.status, 302);
  assert.equal(r4.status, 400, 'reserva vencida durante rebusca em voo nunca aceita retorno tirado do documento');
});

test('I-3 (teto por conta <= total/(contas+1)): idempotência, limitador e roteador real com várias contas', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1', PRAXIS_MCP_ACCOUNTS: 'all', PRAXIS_PUBLIC_ORIGIN: ORIGIN });
  const nowMs = Date.parse('2026-12-18T12:00:00.000Z');

  // 1. Idempotência: total=100, contas=9 -> teto por conta <= floor(100 / (9+1)) = 10
  const store = createMcpIdempotencyStore({
    maxEntries: 100,
    maxEntriesPerAccount: 50,
    reservedPerAccount: 2,
    accountCount: 9,
    now: () => nowMs,
  });
  assert.equal(store.effectivePerAccountLimit(), 10);
  const ok = (text) => () => ({ content: [{ type: 'text', text }], isError: false });
  for (let a = 1; a <= 9; a += 1) {
    for (let i = 0; i < 20; i += 1) {
      const res = await store.run(
        { userId: `acct-${a}`, clientId: 'c1', toolName: 'praxis.tasks.create', input: { title: `${a}-${i}` } },
        ok('ok'),
      );
      assert.equal(res.rejected, undefined);
    }
    assert.ok(store.sizeForAccount(`acct-${a}`) <= 10, `conta ${a} não pode passar de total/(contas+1)=10`);
  }
  assert.ok(store.size() <= 90, `9 contas ocupam no máximo 90 de 100 (atual: ${store.size()})`);
  // 10ª conta entra com folga, dentro do teto total (sem estourar total!)
  const tenth = await store.run(
    { userId: 'acct-10', clientId: 'c1', toolName: 'praxis.tasks.create', input: { title: 'decima' } },
    ok('ok'),
  );
  assert.equal(tenth.rejected, undefined);
  assert.ok(store.size() <= 100);

  // 2. Limitador: total=100, contas=9 -> teto por conta <= 10
  const limiter = createMcpRateLimiter({
    maxTrackedKeys: 100,
    maxTrackedKeysPerAccount: 50,
    reservedPerAccount: 2,
    accountCount: 9,
    maxAccountReads: 1000,
    now: () => nowMs,
  });
  assert.equal(limiter.effectivePerAccountLimit(), 10);
  const readBody = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
  for (let a = 1; a <= 9; a += 1) {
    for (let i = 0; i < 20; i += 1) {
      assert.equal(limiter.consume({ userId: `acct-${a}`, clientId: `cli-${i}`, body: readBody }).allowed, true);
    }
    assert.ok(limiter.sizeForAccount(`acct-${a}`) <= 10);
  }
  assert.ok(limiter.size() <= 90);
  assert.equal(limiter.consume({ userId: 'acct-10', clientId: 'cli-1', body: readBody }).allowed, true);
  assert.ok(limiter.size() <= 100);

  // 3. Roteador real com 11 contas reais em controlDb (owner + 10): total=60 -> floor(60/12)=5 por conta
  const db = setupDb(t, 10); // 11 contas não demo no banco
  const app = express();
  app.use(express.json());
  app.use('/api/mcp', createMcpRouter({
    controlDb: db,
    tenant: null,
    services: {},
    now: () => nowMs,
    rateLimits: { maxTrackedKeys: 60, maxTrackedKeysPerAccount: 50, maxAccountReads: 1000 },
    handlePost: (_req, res) => res.status(200).json({ ok: true }),
  }));
  const srv = await startTestServer(app);
  t.after(() => srv.close());

  // 10 contas fazem 8 chamadas com 8 clientes distintos cada: nenhuma estoura o teto total de 60
  for (let u = 1; u <= 10; u += 1) {
    for (let c = 1; c <= 8; c += 1) {
      const { access_token: tok } = issueTokenPair(db, {
        userId: `user-${u}`,
        clientId: `cli-${c}`,
        scope: 'routine:read',
        resource: RESOURCE,
        now: nowMs,
      });
      const res = await fetch(`${srv.base}/api/mcp`, {
        method: 'POST',
        headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' },
        body: JSON.stringify(readBody),
      });
      assert.equal(res.status, 200);
    }
  }
  // 11ª conta (owner-1) entra com 200 mesmo depois das 10 outras lotarem
  const ownerTok = issueTokenPair(db, {
    userId: 'owner-1',
    clientId: 'cli-owner',
    scope: 'routine:read',
    resource: RESOURCE,
    now: nowMs,
  }).access_token;
  const ownerRes = await fetch(`${srv.base}/api/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${ownerTok}`, 'content-type': 'application/json' },
    body: JSON.stringify(readBody),
  });
  assert.equal(ownerRes.status, 200);
});

test('I-4 (paridade servidor + tela): userinfo em esquema de app é recusado tanto no servidor quanto na tela', () => {
  const forbidden = [
    'com.evil.app://user@chatgpt.com/cb',
    'com.evil.app://user:senha@chatgpt.com/cb',
    'cursor://user@chatgpt.com/cb',
    'vscode://user:123@chatgpt.com/cb',
  ];
  for (const uri of forbidden) {
    assert.equal(classifyRedirectUri(uri).ok, false, `servidor deve recusar: ${uri}`);
    assert.equal(isNavigableRedirect(`${uri}?code=x&state=y`), false, `tela deve recusar: ${uri}`);
  }
  const allowed = [
    'com.praxis.app://callback',
    'cursor://oauth/cb',
  ];
  for (const uri of allowed) {
    assert.equal(classifyRedirectUri(uri).ok, true, `servidor deve aceitar: ${uri}`);
    assert.equal(isNavigableRedirect(`${uri}?code=x&state=y`), true, `tela deve aceitar: ${uri}`);
  }
});
