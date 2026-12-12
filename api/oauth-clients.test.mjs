import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import Database from 'better-sqlite3';
import express from 'express';
import { ensureOAuthTables } from './lib/oauth/schema.js';
import { hashToken } from './lib/oauth/tokens.js';
import {
  createSafeLookup,
  fetchCimdDocument,
  isBlockedIp,
  isCimdClientId,
  validateCimdDocument,
} from './lib/oauth/cimd.js';
import {
  createAuthorizationRequest,
  DEFAULT_MAX_UNUSED_DCR_CLIENTS,
  formatClientForScreen,
  KNOWN_AI,
  registerDcrClient,
  resolveClient,
  sanitizeClientDisplayName,
} from './lib/oauth/store.js';
import * as oauthStore from './lib/oauth/store.js';
import { createOAuthLimiters, OAUTH_LIMIT_DEFAULTS } from './lib/oauth/limits.js';
import { createOAuthRouter } from './routes/oauth.js';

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
  ensureOAuthTables(db);
  return db;
}

async function startOAuthApp(t, { controlDb, now, fetchCimd, limiters, limits, maxUnusedDcrClients, hardMaxDcrClients, maxStoredRequests } = {}) {
  const app = express();
  app.use(express.json());
  app.use('/api/oauth', createOAuthRouter({
    controlDb,
    now,
    fetchCimd,
    limiters,
    limits,
    maxUnusedDcrClients,
    hardMaxDcrClients,
    maxStoredRequests,
  }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();
  return `http://127.0.0.1:${port}`;
}

test('A3 CIMD: trava de IP com lookup real recusa 127.0.0.1, 10.0.0.1, 169.254.169.254, ::1 e ::ffff:127.0.0.1', async () => {
  // Conferência direta das faixas privadas/reservadas/mapeadas e de IPs públicos válidos
  for (const blocked of [
    '127.0.0.1',
    '10.0.0.1',
    '172.16.0.1',
    '192.168.1.10',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '240.0.0.1',
    '::1',
    '::',
    'fc00::1',
    'fd00::1',
    'fe80::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:10.0.0.1',
    '::ffff:169.254.169.254',
    '2001:db8::1',
  ]) {
    assert.equal(isBlockedIp(blocked), true, `deveria bloquear ${blocked}`);
  }

  for (const allowed of ['93.184.216.34', '1.1.1.1', '2606:2800:220:1:248:1893:25c8:1946']) {
    assert.equal(isBlockedIp(allowed), false, `deveria liberar IP público ${allowed}`);
  }

  // Lookup real do SO (node:dns lookup padrão) envolvido por createSafeLookup
  const safeLookup = createSafeLookup();
  for (const host of ['127.0.0.1', '10.0.0.1', '169.254.169.254', '::1', '::ffff:127.0.0.1']) {
    await assert.rejects(
      () => new Promise((resolve, reject) => {
        safeLookup(host, { all: true }, (err, res) => (err ? reject(err) : resolve(res)));
      }),
      (err) => err && err.code === 'CIMD_BLOCKED_IP',
      `safeLookup real deveria bloquear ${host}`,
    );
    await assert.rejects(
      () => new Promise((resolve, reject) => {
        safeLookup(host, {}, (err, addr, fam) => (err ? reject(err) : resolve({ addr, fam })));
      }),
      (err) => err && err.code === 'CIMD_BLOCKED_IP',
      `safeLookup real (all=false) deveria bloquear ${host}`,
    );
  }

  // Conexão real via fetchCimdDocument com hostname localhost usa safeLookup real e bloqueia antes de conectar
  await assert.rejects(
    () => fetchCimdDocument('https://localhost/client.json'),
    (err) => err && err.code === 'CIMD_BLOCKED_IP',
  );
  await assert.rejects(
    () => fetchCimdDocument('https://127.0.0.1/client.json'),
    (err) => err && err.code === 'CIMD_BLOCKED_IP',
  );
  await assert.rejects(
    () => fetchCimdDocument('https://[::ffff:127.0.0.1]/client.json'),
    (err) => err && err.code === 'CIMD_BLOCKED_IP',
  );
});

test('A3 CIMD: exige https na porta 443, não segue redirecionamento, limita 64 KB e timeout de 3 s', async (t) => {
  assert.equal(isCimdClientId('https://chatgpt.com/.well-known/oauth-client.json'), true);
  assert.equal(isCimdClientId('pxc_abc123'), false);

  // Porta diferente de 443 e esquema não-https recusados
  await assert.rejects(
    () => fetchCimdDocument('https://chatgpt.com:8443/client.json'),
    (err) => err && err.code === 'CIMD_INVALID_URL',
  );
  await assert.rejects(
    () => fetchCimdDocument('http://chatgpt.com/client.json'),
    (err) => err && err.code === 'CIMD_INVALID_URL',
  );
  await assert.rejects(
    () => fetchCimdDocument('https://chatgpt.com/client.json#frag'),
    (err) => err && err.code === 'CIMD_INVALID_URL',
  );

  // Servidor HTTP local real para testar 302 (sem seguir), >64 KB e timeout
  let redirectTargetHits = 0;
  const localServer = http.createServer((req, res) => {
    if (req.url === '/redirect.json') {
      res.writeHead(302, { Location: 'https://ia.exemplo/destino.json' });
      res.end();
      return;
    }
    if (req.url === '/destino.json') {
      redirectTargetHits += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        client_id: 'https://ia.exemplo/redirect.json',
        client_name: 'Redirecionada',
        redirect_uris: ['https://ia.exemplo/cb'],
      }));
      return;
    }
    if (req.url === '/grande.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        client_id: 'https://ia.exemplo/grande.json',
        client_name: 'Grande',
        redirect_uris: ['https://ia.exemplo/cb'],
        padding: 'x'.repeat(70 * 1024),
      }));
      return;
    }
    if (req.url === '/lento.json') {
      // Nunca responde dentro do timeout de teste
      return;
    }
    if (req.url === '/ok.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        client_id: 'https://ia.exemplo/ok.json',
        client_name: 'IA Exemplo',
        redirect_uris: ['https://ia.exemplo/cb'],
      }));
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise((resolve) => localServer.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => localServer.close(resolve)));
  const { port } = localServer.address();

  const seenRequestOpts = [];
  const localTransport = (url, opts, cb) => {
    seenRequestOpts.push(opts);
    return http.request(
      {
        host: '127.0.0.1',
        port,
        path: `${url.pathname}${url.search}`,
        method: opts.method,
        headers: opts.headers,
        timeout: opts.timeout,
        signal: opts.signal,
      },
      cb,
    );
  };

  // Não segue redirecionamento
  await assert.rejects(
    () => fetchCimdDocument('https://ia.exemplo/redirect.json', { requestImpl: localTransport }),
    (err) => err && err.code === 'CIMD_REDIRECT_FORBIDDEN',
  );
  assert.equal(redirectTargetHits, 0, 'nunca pode seguir o destino do redirecionamento');
  assert.equal(seenRequestOpts[0].agent, false, 'CIMD deve desativar pool keep-alive (agent: false) para sempre passar pelo lookup');

  // Tamanho > 64 KB
  await assert.rejects(
    () => fetchCimdDocument('https://ia.exemplo/grande.json', { requestImpl: localTransport }),
    (err) => err && err.code === 'CIMD_TOO_LARGE',
  );

  // Timeout (testado com 150 ms injetado; padrão é 3000 ms)
  await assert.rejects(
    () => fetchCimdDocument('https://ia.exemplo/lento.json', { requestImpl: localTransport, timeoutMs: 150 }),
    (err) => err && err.code === 'CIMD_TIMEOUT',
  );

  // Sucesso com documento válido
  const doc = await fetchCimdDocument('https://ia.exemplo/ok.json', { requestImpl: localTransport });
  assert.equal(doc.client_id, 'https://ia.exemplo/ok.json');
  assert.equal(doc.client_name, 'IA Exemplo');
});

test('A3/D5 CIMD: valida client_id igual à URL, redirect_uris obrigatório e cacheia por 1 h em praxis_oauth_clients (FROZEN 11.7)', async (t) => {
  const db = setupDb(t);
  let nowMs = Date.parse('2026-12-11T18:00:00.000Z');
  const clientId = 'https://chatgpt.com/.well-known/oauth-client.json';

  // client_id divergente falha
  assert.throws(
    () => validateCimdDocument(clientId, {
      client_id: 'https://outro.exemplo/client.json',
      client_name: 'Falso',
      redirect_uris: ['https://chatgpt.com/cb'],
    }),
    (err) => err && err.code === 'CIMD_INVALID_DOCUMENT',
  );

  // redirect_uris vazio ou com esquema proibido falha
  assert.throws(
    () => validateCimdDocument(clientId, { client_id: clientId, redirect_uris: [] }),
    (err) => err && err.code === 'CIMD_INVALID_DOCUMENT',
  );
  assert.throws(
    () => validateCimdDocument(clientId, { client_id: clientId, redirect_uris: ['javascript:alert(1)'] }),
    (err) => err && err.code === 'CIMD_INVALID_DOCUMENT',
  );
  // client_uri / logo_uri com esquema perigoso falha
  assert.throws(
    () => validateCimdDocument(clientId, {
      client_id: clientId,
      redirect_uris: ['https://chatgpt.com/cb'],
      client_uri: 'javascript:alert(1)',
    }),
    (err) => err && err.code === 'CIMD_INVALID_DOCUMENT',
  );
  assert.throws(
    () => validateCimdDocument(clientId, {
      client_id: clientId,
      redirect_uris: ['https://chatgpt.com/cb'],
      logo_uri: 'data:image/svg+xml,<svg/>',
    }),
    (err) => err && err.code === 'CIMD_INVALID_DOCUMENT',
  );

  let fetchCalls = 0;
  const fetchCimd = async (url) => {
    fetchCalls += 1;
    return {
      client_id: url,
      client_name: `ChatGPT\u0007 v${fetchCalls} ${'A'.repeat(80)}`,
      redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
    };
  };

  // Primeira busca popula o cache
  const c1 = await resolveClient(db, clientId, { now: () => nowMs, fetchCimd });
  assert.equal(fetchCalls, 1);
  assert.equal(c1.kind, 'cimd');
  assert.equal(c1.client_id, clientId);
  const screen1 = formatClientForScreen(c1);
  // FROZEN 11.1: chatgpt.com é IA verificada em KNOWN_AI, então a tela exibe "ChatGPT" e verified: true;
  // a sanitização/corte em 60 continua aplicada ao nome gravado em c1.name.
  assert.equal(c1.name.length, 60);
  assert.equal(/[\u0000-\u001F\u007F-\u009F]/.test(c1.name), false);
  assert.deepEqual(screen1, {
    name: 'ChatGPT',
    kind: 'cimd',
    verified: true,
    client_id_host: 'chatgpt.com',
  });

  // FROZEN 11.7: validade do cache CIMD caiu de 24 h para 1 h (59 min usa cache; 61 min busca de novo).
  nowMs += 59 * 60 * 1000;
  const c2 = await resolveClient(db, clientId, { now: () => nowMs, fetchCimd });
  assert.equal(fetchCalls, 1);
  assert.equal(c2.name, c1.name);

  // 61 min depois: refaz a busca e atualiza fetched_at
  nowMs += 2 * 60 * 1000;
  const c3 = await resolveClient(db, clientId, { now: () => nowMs, fetchCimd });
  assert.equal(fetchCalls, 2);
  assert.match(c3.name, /^ChatGPT v2/);
});

test('A3 DCR (POST /api/oauth/register): registra public/confidential, guarda só hash do segredo, valida campos e aplica limites', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1' });
  const db = setupDb(t);
  let nowMs = Date.parse('2026-12-11T18:00:00.000Z');
  const base = await startOAuthApp(t, { controlDb: db, now: () => nowMs });

  // 1. Cliente público (none): sem segredo
  const resPublic = await fetch(`${base}/api/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '203.0.113.10' },
    body: JSON.stringify({
      client_name: 'Minha\u0000 IA\n ' + 'B'.repeat(70),
      redirect_uris: ['https://app.exemplo.com/oauth/cb', 'http://127.0.0.1/cb'],
      token_endpoint_auth_method: 'none',
    }),
  });
  assert.equal(resPublic.status, 201);
  assert.equal(resPublic.headers.get('cache-control'), 'no-store');
  const pubBody = await resPublic.json();
  assert.match(pubBody.client_id, /^pxc_[A-Za-z0-9_-]+$/);
  assert.equal(pubBody.client_secret, undefined);
  assert.equal(pubBody.token_endpoint_auth_method, 'none');

  const pubClient = await resolveClient(db, pubBody.client_id, { now: () => nowMs });
  // FROZEN 11.1: identidade DCR sai do redirect_uri do pedido (nunca do 1º registrado).
  const pubScreen = formatClientForScreen(pubClient, 'https://app.exemplo.com/oauth/cb');
  assert.equal(pubScreen.name.length, 60);
  assert.equal(/[\u0000-\u001F\u007F-\u009F]/.test(pubScreen.name), false);
  assert.equal(pubScreen.client_id_host, 'app.exemplo.com');
  assert.equal(pubScreen.kind, 'dcr');
  assert.equal(pubScreen.verified, false);
  assert.equal(formatClientForScreen(pubClient).client_id_host, null);

  // 2. Cliente confidencial (client_secret_post): devolve segredo uma vez, guarda só hash
  const resPost = await fetch(`${base}/api/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '203.0.113.10' },
    body: JSON.stringify({
      client_name: 'Cliente Post',
      redirect_uris: ['cursor://oauth/callback'],
      token_endpoint_auth_method: 'client_secret_post',
    }),
  });
  assert.equal(resPost.status, 201);
  const postBody = await resPost.json();
  assert.ok(typeof postBody.client_secret === 'string' && postBody.client_secret.length >= 32);
  assert.equal(postBody.client_secret_expires_at, 0);

  const rowPost = db.prepare('SELECT * FROM praxis_oauth_clients WHERE client_id = ?').get(postBody.client_id);
  assert.equal(rowPost.client_secret_hash, hashToken(postBody.client_secret));
  for (const [col, val] of Object.entries(rowPost)) {
    if (val == null) continue;
    assert.equal(String(val).includes(postBody.client_secret), false, `segredo cru vazou em ${col}`);
  }

  // Sem retorno https -> client_id_host nulo
  const postScreen = formatClientForScreen(await resolveClient(db, postBody.client_id, { now: () => nowMs }));
  assert.equal(postScreen.client_id_host, null);

  // 3. Cliente confidencial (client_secret_basic)
  const resBasic = await fetch(`${base}/api/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '203.0.113.10' },
    body: JSON.stringify({
      client_name: 'Cliente Basic',
      redirect_uris: ['https://basic.exemplo/cb'],
      token_endpoint_auth_method: 'client_secret_basic',
    }),
  });
  assert.equal(resBasic.status, 201);
  const basicBody = await resBasic.json();
  assert.ok(typeof basicBody.client_secret === 'string' && basicBody.client_secret.length >= 32);

  // 4. Validações: redirect_uri inválido, auth method inválido, client_name > 100
  const badRedirect = await fetch(`${base}/api/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '203.0.113.11' },
    body: JSON.stringify({ client_name: 'Ruim', redirect_uris: ['http://evil.com/cb'] }),
  });
  assert.equal(badRedirect.status, 400);
  assert.equal((await badRedirect.json()).error, 'invalid_redirect_uri');

  const badMethod = await fetch(`${base}/api/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '203.0.113.11' },
    body: JSON.stringify({
      client_name: 'Ruim',
      redirect_uris: ['https://ok.exemplo/cb'],
      token_endpoint_auth_method: 'private_key_jwt',
    }),
  });
  assert.equal(badMethod.status, 400);
  assert.equal((await badMethod.json()).error, 'invalid_client_metadata');

  const longName = await fetch(`${base}/api/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '203.0.113.11' },
    body: JSON.stringify({
      client_name: 'X'.repeat(101),
      redirect_uris: ['https://ok.exemplo/cb'],
    }),
  });
  assert.equal(longName.status, 400);
  assert.equal((await longName.json()).error, 'invalid_client_metadata');

  // 5. Limite por visitante: 10 por hora -> 11ª dá 429 com Retry-After
  for (let i = 0; i < 10; i += 1) {
    const r = await fetch(`${base}/api/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '198.51.100.77' },
      body: JSON.stringify({ client_name: `Bot ${i}`, redirect_uris: ['https://bot.exemplo/cb'] }),
    });
    assert.equal(r.status, 201, `requisição ${i + 1} deveria passar`);
  }
  const rateLimited = await fetch(`${base}/api/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '198.51.100.77' },
    body: JSON.stringify({ client_name: 'Bot 11', redirect_uris: ['https://bot.exemplo/cb'] }),
  });
  assert.equal(rateLimited.status, 429);
  assert.equal(rateLimited.headers.get('cache-control'), 'no-store');
  const retryAfter = Number(rateLimited.headers.get('retry-after'));
  assert.ok(Number.isFinite(retryAfter) && retryAfter >= 1);

  // Depois de 1 hora, o mesmo visitante volta a registrar
  nowMs += 60 * 60 * 1000 + 1000;
  const afterWindow = await fetch(`${base}/api/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '198.51.100.77' },
    body: JSON.stringify({ client_name: 'Bot depois', redirect_uris: ['https://bot.exemplo/cb'] }),
  });
  assert.equal(afterWindow.status, 201);

  assert.equal(sanitizeClientDisplayName('\u0000\u001F\t  ', 'fallback.com'), 'fallback.com');
});

// FROZEN 11.3 (achado M3): o teto global de 200 registros/dia saiu porque virava arma de negação de serviço.
// Em seu lugar ficam: limite por visitante (10/h), dedupe de registro público idêntico e teto de 1000 DCR sem uso.
test('D3 limites (FROZEN 11.3, achado M3): 205 registros distintos de visitantes diferentes entram, e o legítimo seguinte também entra', async (t) => {
  assert.equal(OAUTH_LIMIT_DEFAULTS.registerPerVisitorMax, 10);
  assert.equal(OAUTH_LIMIT_DEFAULTS.authorizePerVisitorMax, 30);
  // FROZEN 12.4 (achado N1): primeira busca CIMD sobe para 300/10 min global e ganha 5/10 min por visitante + cache negativo de 5 min.
  assert.equal(OAUTH_LIMIT_DEFAULTS.cimdFetchGlobalMax, 300);
  assert.equal(OAUTH_LIMIT_DEFAULTS.cimdFirstFetchPerVisitorMax, 5);
  assert.equal(OAUTH_LIMIT_DEFAULTS.cimdFailureCacheTtlMs, 5 * 60 * 1000);
  assert.equal(OAUTH_LIMIT_DEFAULTS.tokenFailurePerVisitorMax, 60);
  assert.equal(OAUTH_LIMIT_DEFAULTS.tokenSuccessPerAccountClientMax, 30);
  assert.equal(OAUTH_LIMIT_DEFAULTS.revokePerVisitorMax, 60);

  // Confirma que os tetos são injetáveis em createOAuthLimiters
  const custom = createOAuthLimiters({ registerPerVisitorMax: 2 });
  assert.equal(custom.consumeRegister({ headers: { 'x-vercel-forwarded-for': '203.0.113.1' } }).allowed, true);
  assert.equal(custom.consumeRegister({ headers: { 'x-vercel-forwarded-for': '203.0.113.1' } }).allowed, true);
  assert.equal(custom.consumeRegister({ headers: { 'x-vercel-forwarded-for': '203.0.113.1' } }).allowed, false);

  withEnv(t, { PRAXIS_MCP: '1' });
  const db = setupDb(t);
  const nowMs = Date.parse('2026-12-11T18:00:00.000Z');
  const base = await startOAuthApp(t, { controlDb: db, now: () => nowMs });

  for (let i = 0; i < 205; i += 1) {
    const ip = `203.0.${Math.floor(i / 200) + 1}.${(i % 200) + 1}`;
    const res = await fetch(`${base}/api/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': ip },
      body: JSON.stringify({
        client_name: `Anônimo ${i}`,
        redirect_uris: [`https://bot-${i}.example/cb`],
        token_endpoint_auth_method: 'none',
      }),
    });
    assert.equal(res.status, 201, `registro ${i + 1} deveria entrar (201)`);
  }

  const legitimate = await fetch(`${base}/api/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '198.51.100.250' },
    body: JSON.stringify({
      client_name: 'Claude',
      redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
      token_endpoint_auth_method: 'none',
    }),
  });
  assert.equal(legitimate.status, 201, 'registro legítimo depois de 205 anônimos deve entrar');
});

test('D3 DCR (FROZEN 11.3, M3/B1): dedupe público sem gastar balde, teto de 1000 sem uso com evicção FIFO e proteção de clientes com concessão', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1' });
  assert.equal(DEFAULT_MAX_UNUSED_DCR_CLIENTS, 1000, 'padrão de clientes DCR sem uso deve ser 1000');

  const db = setupDb(t);
  let nowMs = Date.parse('2026-12-11T18:00:00.000Z');
  const base = await startOAuthApp(t, {
    controlDb: db,
    now: () => nowMs,
    maxUnusedDcrClients: 5,
  });

  // 1. Registro público idêntico devolve o mesmo client_id (201), não grava linha nova e não gasta o balde (10/h)
  const payload = {
    client_name: 'ChatGPT Repetido',
    redirect_uris: ['https://chatgpt.com/cb', 'http://127.0.0.1/cb'],
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'],
  };
  const firstRes = await fetch(`${base}/api/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '198.51.100.10' },
    body: JSON.stringify(payload),
  });
  assert.equal(firstRes.status, 201);
  const firstBody = await firstRes.json();

  for (let i = 0; i < 12; i += 1) {
    const dupRes = await fetch(`${base}/api/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '198.51.100.10' },
      body: JSON.stringify(payload),
    });
    assert.equal(dupRes.status, 201, `repetição idêntica ${i + 1} não pode gastar o balde nem dar 429`);
    const dupBody = await dupRes.json();
    assert.equal(dupBody.client_id, firstBody.client_id);
  }
  assert.equal(db.prepare('SELECT COUNT(*) FROM praxis_oauth_clients').pluck().get(), 1);

  // Ordem diferente de redirect_uris NÃO é idêntica -> cria linha nova
  const reorderedRes = await fetch(`${base}/api/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '198.51.100.10' },
    body: JSON.stringify({
      ...payload,
      redirect_uris: ['http://127.0.0.1/cb', 'https://chatgpt.com/cb'],
    }),
  });
  assert.equal(reorderedRes.status, 201);
  assert.notEqual((await reorderedRes.json()).client_id, firstBody.client_id);

  // 2. Cliente DCR com concessão nunca é apagado pela evicção
  const nowIso = new Date(nowMs).toISOString();
  db.prepare(
    'INSERT INTO praxis_oauth_grants (user_id, client_id, scope, redirect_uri, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('owner-1', firstBody.client_id, 'routine:read', 'https://chatgpt.com/cb', nowIso, nowIso);

  // 3. FROZEN 12.3 (achado N3): evicção só pega clientes DCR criados há mais de 6 h sem concessão nem pedido nas últimas 6 h.
  // Semeia 8 clientes descartáveis e avança > 6 h antes do registro que dispara a evicção para validar FIFO sem apagar recentes.
  const createdIds = [];
  for (let i = 0; i < 8; i += 1) {
    nowMs += 1000;
    const { client } = registerDcrClient(db, {
      client_name: `Descartavel ${i}`,
      redirect_uris: [`https://evict-${i}.example/cb`],
      token_endpoint_auth_method: 'none',
    }, { now: () => nowMs, maxUnusedDcrClients: 5 });
    createdIds.push(client.client_id);
  }
  // Antes de passar 6 h, nenhum dos 8 recentes pode ter sido apagado
  for (const id of createdIds) {
    assert.ok(
      db.prepare('SELECT client_id FROM praxis_oauth_clients WHERE client_id = ?').get(id),
      'cliente DCR recente (< 6 h) não pode ser apagado pela evicção',
    );
  }
  // Passadas > 6 h, um novo registro evicta os excedentes mais antigos (> 6 h sem uso) até voltar ao teto 5
  nowMs += 6 * 60 * 60 * 1000 + 60_000;
  const { client: triggerClient } = registerDcrClient(db, {
    client_name: 'Disparador apos 6h',
    redirect_uris: ['https://evict-trigger.example/cb'],
    token_endpoint_auth_method: 'none',
  }, { now: () => nowMs, maxUnusedDcrClients: 5 });
  const unusedCount = db.prepare(`
    SELECT COUNT(*) FROM praxis_oauth_clients c
    WHERE c.kind = 'dcr'
      AND NOT EXISTS (SELECT 1 FROM praxis_oauth_grants g WHERE g.client_id = c.client_id)
  `).pluck().get();
  assert.equal(unusedCount, 5, 'clientes DCR sem uso (> 6 h) devem ser reduzidos ao teto 5');

  // O cliente com concessão sobreviveu intacto; os 4 mais antigos + o reordered (> 6 h) saíram e os 4 mais novos + disparador ficaram
  assert.ok(
    db.prepare('SELECT client_id FROM praxis_oauth_clients WHERE client_id = ?').get(firstBody.client_id),
    'cliente DCR com concessão nunca pode ser apagado pela evicção',
  );
  for (const oldest of createdIds.slice(0, 4)) {
    assert.equal(
      db.prepare('SELECT client_id FROM praxis_oauth_clients WHERE client_id = ?').get(oldest),
      undefined,
      'cliente DCR sem uso (> 6 h) mais antigo deveria ter sido removido',
    );
  }
  for (const newest of [...createdIds.slice(-4), triggerClient.client_id]) {
    assert.ok(
      db.prepare('SELECT client_id FROM praxis_oauth_clients WHERE client_id = ?').get(newest),
      'os 5 clientes DCR mais recentes devem permanecer',
    );
  }
});

test('F3 DCR (FROZEN 12.3, achado N3): registros em massa não apagam cliente de 1 min; cliente de 7 h sem uso sai; teto duro dá 429 com Retry-After 3600 e idêntico dá 201', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1' });
  const db = setupDb(t);
  let nowMs = Date.parse('2026-12-12T10:00:00.000Z');
  const HOUR = 60 * 60 * 1000;
  const base = await startOAuthApp(t, {
    controlDb: db,
    now: () => nowMs,
    maxUnusedDcrClients: 3,
    hardMaxDcrClients: 6,
  });

  const postReg = (body, ip) => fetch(`${base}/api/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': ip },
    body: JSON.stringify(body),
  });

  // 1. Semeia em T0 dois clientes que terão 7 h quando o ataque chegar:
  //    - oldUnused: sem concessão e sem pedido -> deve sair
  //    - oldWithRecentReq: terá pedido 4 h antes (dentro das últimas 6 h) -> deve ficar
  const oldUnused = await (await postReg({
    client_name: 'Velho Sem Uso',
    redirect_uris: ['https://old-unused.example/cb'],
    token_endpoint_auth_method: 'none',
  }, '198.51.100.1')).json();
  const oldWithRecentReq = await (await postReg({
    client_name: 'Velho Com Pedido',
    redirect_uris: ['https://old-req.example/cb'],
    token_endpoint_auth_method: 'none',
  }, '198.51.100.2')).json();

  // Em T0 + 3 h (4 h antes de T0 + 7 h), oldWithRecentReq recebe um pedido
  nowMs += 3 * HOUR;
  createAuthorizationRequest(db, {
    clientId: oldWithRecentReq.client_id,
    redirectUri: 'https://old-req.example/cb',
    scope: 'routine:read',
    state: 'st-keep',
    codeChallenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    resource: 'https://dopraxis.vercel.app/api/mcp',
    now: () => nowMs,
  });

  // Em T0 + 7 h - 1 min: registra cliente recente da vítima (terá 1 minuto quando o ataque acontecer)
  nowMs += 4 * HOUR - 60_000;
  const victimPayload = {
    client_name: 'Vitima Recente',
    redirect_uris: ['https://vitima-recente.example/cb'],
    token_endpoint_auth_method: 'none',
  };
  const victimRes = await postReg(victimPayload, '198.51.100.3');
  assert.equal(victimRes.status, 201);
  const victimBody = await victimRes.json();

  // Em T0 + 7 h: ataque cria 5 registros novos distintos (passando do teto mole 3 e chegando ao teto duro 6 = 1 vítima + 5 novos)
  nowMs += 60_000;
  for (let i = 1; i <= 5; i += 1) {
    const r = await postReg({
      client_name: `Massa ${i}`,
      redirect_uris: [`https://massa-${i}.example/cb`],
      token_endpoint_auth_method: 'none',
    }, `203.0.113.${i}`);
    assert.equal(r.status, 201, `registro de massa ${i} dentro do teto duro 6 deveria entrar`);
  }

  // Verificações pós-evicção:
  // - cliente de 1 min sobreviveu!
  // - cliente de 7 h sem uso saiu!
  // - cliente de 7 h com pedido nas últimas 6 h sobreviveu!
  assert.ok(
    db.prepare('SELECT client_id FROM praxis_oauth_clients WHERE client_id = ?').get(victimBody.client_id),
    'registros em massa não podem apagar cliente criado há 1 minuto',
  );
  assert.equal(
    db.prepare('SELECT client_id FROM praxis_oauth_clients WHERE client_id = ?').get(oldUnused.client_id),
    undefined,
    'cliente criado há 7 h sem concessão e sem pedido nas últimas 6 h deve sair',
  );
  assert.ok(
    db.prepare('SELECT client_id FROM praxis_oauth_clients WHERE client_id = ?').get(oldWithRecentReq.client_id),
    'cliente com pedido nas últimas 6 h não pode sair pela evicção',
  );

  // 2. Agora há 6 clientes DCR sem concessão criados nas últimas 6 h (= teto duro 6).
  //    Registro novo e não idêntico (de IP novo!) -> 429 com Retry-After: 3600
  const hardBlocked = await postReg({
    client_name: 'Acima Do Teto Duro',
    redirect_uris: ['https://bloqueado.example/cb'],
    token_endpoint_auth_method: 'none',
  }, '198.51.100.99');
  assert.equal(hardBlocked.status, 429, 'acima do teto duro o registro novo deve receber 429');
  assert.equal(hardBlocked.headers.get('retry-after'), '3600');
  assert.equal(hardBlocked.headers.get('cache-control'), 'no-store');
  assert.equal((await hardBlocked.json()).error, 'too_many_requests');

  // 3. Mesmo acima do teto duro, registro público idêntico devolve 201 com o mesmo client_id
  const identicalRes = await postReg(victimPayload, '198.51.100.100');
  assert.equal(identicalRes.status, 201, 'registro idêntico deve continuar devolvendo 201 mesmo no teto duro');
  const identicalBody = await identicalRes.json();
  assert.equal(identicalBody.client_id, victimBody.client_id);

  // 4. Padrões exportados: 1000 (mole) e 5000 (duro)
  assert.equal(DEFAULT_MAX_UNUSED_DCR_CLIENTS, 1000);
  assert.equal(oauthStore.DEFAULT_HARD_MAX_DCR_CLIENTS, 5000);
});

test('D1 DCR (FROZEN 11.2, achado M1): registro com esquema recusado devolve 400 invalid_redirect_uri', async (t) => {
  withEnv(t, { PRAXIS_MCP: '1' });
  const db = setupDb(t);
  const nowMs = Date.parse('2026-12-11T18:00:00.000Z');
  const base = await startOAuthApp(t, { controlDb: db, now: () => nowMs });

  for (const uri of [
    'microsoft-edge:https://evil.example/cb',
    'x-safari-https://evil.example/cb',
    'ms-msdt:id',
    'search-ms:query=x',
    'myapp://cb',
  ]) {
    const res = await fetch(`${base}/api/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '203.0.113.88' },
      body: JSON.stringify({
        client_name: 'Atacante M1',
        redirect_uris: [uri],
        token_endpoint_auth_method: 'none',
      }),
    });
    assert.equal(res.status, 400, `DCR deveria recusar ${uri} com 400`);
    assert.equal((await res.json()).error, 'invalid_redirect_uri', `DCR deveria retornar invalid_redirect_uri para ${uri}`);
  }
});

test('D2 identidade e nome (FROZEN 11.1, achados A1 e B4): KNOWN_AI, formatClientForScreen e sanitizeClientDisplayName', () => {
  // FROZEN 12.5 (achado N5): KNOWN_AI compara só o host exato, sem sufixo; openai.com e anthropic.com saem da lista.
  assert.ok(Array.isArray(KNOWN_AI) && KNOWN_AI.length === 2);
  const chatgptEntry = KNOWN_AI.find((item) => item.name === 'ChatGPT');
  const claudeEntry = KNOWN_AI.find((item) => item.name === 'Claude');
  assert.deepEqual(chatgptEntry?.domains, ['chatgpt.com', 'chat.openai.com']);
  assert.deepEqual(claudeEntry?.domains, ['claude.ai', 'claude.com']);

  // Ataque A1: DCR fingindo ser ChatGPT com 1º redirect em chatgpt.com e pedido em evil.example
  const spoofDcr = {
    client_id: 'pxc_spoof',
    kind: 'dcr',
    name: 'ChatGPT',
    redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect', 'https://evil.example/cb'],
  };
  assert.deepEqual(formatClientForScreen(spoofDcr, 'https://evil.example/cb'), {
    name: 'ChatGPT',
    kind: 'dcr',
    verified: false,
    client_id_host: 'evil.example',
  });
  // Mesmo cliente DCR, mas pedido no retorno do chatgpt.com -> verified true e ChatGPT
  assert.deepEqual(formatClientForScreen(spoofDcr, 'https://chatgpt.com/connector_platform_oauth_redirect'), {
    name: 'ChatGPT',
    kind: 'dcr',
    verified: true,
    client_id_host: 'chatgpt.com',
  });
  // FROZEN 12.5 (N5): subdomínios, openai.com e anthropic.com não são verificados; apenas hosts exatos da KNOWN_AI.
  assert.equal(formatClientForScreen(spoofDcr, 'https://sub.openai.com/cb').verified, false);
  assert.equal(formatClientForScreen(spoofDcr, 'https://evilchatgpt.com/cb').verified, false);
  assert.equal(formatClientForScreen(spoofDcr, 'https://chatgpt.com.evil.example/cb').verified, false);

  // DCR loopback com nome Claude -> verified false e client_id_host null
  const loopbackDcr = {
    client_id: 'pxc_loop',
    kind: 'dcr',
    name: 'Claude',
    redirect_uris: ['http://127.0.0.1:8080/cb'],
  };
  assert.deepEqual(formatClientForScreen(loopbackDcr, 'http://127.0.0.1:8080/cb'), {
    name: 'Claude',
    kind: 'dcr',
    verified: false,
    client_id_host: null,
  });

  // CIMD em claude.ai com client_name qualquer -> verified true e name Claude (ignora declarado)
  assert.deepEqual(
    formatClientForScreen({
      client_id: 'https://claude.ai/.well-known/oauth-client.json',
      kind: 'cimd',
      name: 'Nome Declarado Qualquer',
    }),
    {
      name: 'Claude',
      kind: 'cimd',
      verified: true,
      client_id_host: 'claude.ai',
    },
  );

  // CIMD em evil.example com client_name Claude -> verified false, name Claude e host evil.example
  assert.deepEqual(
    formatClientForScreen({
      client_id: 'https://evil.example/client.json',
      kind: 'cimd',
      name: 'Claude',
    }),
    {
      name: 'Claude',
      kind: 'cimd',
      verified: false,
      client_id_host: 'evil.example',
    },
  );

  // B4: remove U+200B, U+202E, U+202C, U+2066 e U+FEFF (\p{Cf}) e controles (\p{Cc})
  const dirtyBidi = 'Claude\u200B\u202Etxt.exe\u202C\u2066\uFEFF oficial';
  const cleanedBidi = sanitizeClientDisplayName(dirtyBidi);
  assert.equal(cleanedBidi, 'Claudetxt.exe oficial');
  assert.equal(/[\u200B\u202E\u202C\u2066\uFEFF]/.test(cleanedBidi), false);

  // B4: C cirílico + hatGPT (latim + cirílico) vira Aplicativo IA (mesmo com fallback diferente)
  assert.equal(sanitizeClientDisplayName('\u0421hatGPT', 'evil.example'), 'Aplicativo IA');
  // Latim + grego e latim + armênio também viram Aplicativo IA
  assert.equal(sanitizeClientDisplayName('\u0391ssistente', 'evil.example'), 'Aplicativo IA');
  assert.equal(sanitizeClientDisplayName('\u0540elpAI', 'evil.example'), 'Aplicativo IA');

  // B4: ChatGPT em largura total vira ChatGPT pelo NFKC
  assert.equal(sanitizeClientDisplayName('\uFF23\uFF48\uFF41\uFF54\uFF27\uFF30\uFF34'), 'ChatGPT');
});

test('F5 KNOWN_AI por host exato (FROZEN 12.5, achado N5): lista verificada e não verificada em DCR e CIMD', () => {
  const dcr = { client_id: 'pxc_n5', kind: 'dcr', name: 'IA Teste', redirect_uris: [] };

  const verifiedHosts = [
    ['chatgpt.com', 'ChatGPT'],
    ['chat.openai.com', 'ChatGPT'],
    ['CHATGPT.COM', 'ChatGPT'],
    ['claude.ai', 'Claude'],
    ['claude.com', 'Claude'],
    ['Claude.AI', 'Claude'],
  ];
  for (const [host, expectedName] of verifiedHosts) {
    const dcrRes = formatClientForScreen(dcr, `https://${host}/cb`);
    assert.equal(dcrRes.verified, true, `DCR em ${host} deveria ser verificado`);
    assert.equal(dcrRes.name, expectedName);
    assert.equal(dcrRes.client_id_host, host.toLowerCase());

    const cimdRes = formatClientForScreen({
      client_id: `https://${host}/.well-known/oauth-client.json`,
      kind: 'cimd',
      name: 'Qualquer',
    });
    assert.equal(cimdRes.verified, true, `CIMD em ${host} deveria ser verificado`);
    assert.equal(cimdRes.name, expectedName);
    assert.equal(cimdRes.client_id_host, host.toLowerCase());
  }

  // Identidade continua pelo nome do host sem porta (FROZEN 12.8)
  const withPort = formatClientForScreen(dcr, 'https://evil.example:8443/cb');
  assert.equal(withPort.client_id_host, 'evil.example');
  assert.equal(withPort.verified, false);

  const unverifiedHosts = [
    'community.openai.com',
    'support.anthropic.com',
    'x.chatgpt.com',
    'openai.com',
    'anthropic.com',
    'chatgpt.com.',
    'claude.ai.',
  ];
  for (const host of unverifiedHosts) {
    const dcrRes = formatClientForScreen(dcr, `https://${host}/cb`);
    assert.equal(dcrRes.verified, false, `DCR em ${host} NÃO pode ser verificado`);
    assert.equal(dcrRes.name, 'IA Teste');

    const cimdRes = formatClientForScreen({
      client_id: `https://${host}/.well-known/oauth-client.json`,
      kind: 'cimd',
      name: 'Claude',
    });
    assert.equal(cimdRes.verified, false, `CIMD em ${host} NÃO pode ser verificado`);
  }
});

