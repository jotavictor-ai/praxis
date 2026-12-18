/**
 * Fase D · Unidade 6 · Abrir para todos (PRAXIS_MCP_ACCOUNTS=all), ainda desligado por padrão (owner):
 * - isAccountAllowed com PRAXIS_MCP_ACCOUNTS=all libera conta real não-demo com termos aceitos, recusa sem termos e demo; vazio fica só owner.
 * - Teste ponta a ponta no servidor real (server.js) em modo all com conta convidada:
 *   convite + aceite de termos -> login por senha -> DCR -> /authorize -> /requests/:id -> /decision -> /token -> /api/mcp lendo só os próprios dados -> /connections/test -> revogação -> 401 no token antigo.
 * - Confirma recusa de conta sem termos em modo all e bloqueio de conta convidada quando PRAXIS_MCP_ACCOUNTS está vazio (padrão owner).
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';

import { isAccountAllowed } from './lib/oauth/config.js';
import { TERMS_VERSION } from './lib/legal.js';
import { copySandboxApi, SANDBOX_TIME_ZONE } from './test-support/sandboxApi.mjs';

function withEnv(t, entries) {
  const prev = {};
  for (const [k, v] of Object.entries(entries)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  t.after(() => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
}

function makePkce() {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

function extractCookie(res) {
  const raw = res.headers.getSetCookie?.() || [res.headers.get('set-cookie') || ''];
  const sid = raw.map((c) => String(c).split(';')[0]).find((c) => c.startsWith('praxis_sid='));
  return sid || '';
}

async function startRealServer(t, { mcpAccounts } = {}) {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-u6-all-'));
  const apiDir = copySandboxApi(sandbox);
  const port = 19780 + Math.floor(Math.random() * 180);
  const base = `http://127.0.0.1:${port}`;
  const ownerPassword = 'senha-titular-u6-segura';
  const dbPath = path.join(apiDir, 'praxis.db');
  let logs = '';

  const env = {
    ...process.env,
    PRAXIS_ENV_ONLY: '1',
    PORT: String(port),
    HOST: '127.0.0.1',
    PRAXIS_WEB_AUTH: '1',
    PRAXIS_APP_PASSWORD: ownerPassword,
    FORJA_APP_PASSWORD: ownerPassword,
    PRAXIS_COOKIE_SECURE: '0',
    FORJA_CALENDAR_SYNC_ENABLED: '0',
    FORJA_API_KEY: 'chave-agente-u6-teste',
    FORJA_TIME_ZONE: SANDBOX_TIME_ZONE,
    OPENAI_API_KEY: '',
    GEMINI_API_KEY: '',
    FORJA_TRANSCRIBE_PYTHON: '/bin/false',
    PRAXIS_DATA_DIR: path.join(apiDir, 'data'),
    PRAXIS_PUBLIC_ORIGIN: base,
    PRAXIS_MCP: '1',
  };
  if (mcpAccounts === undefined) delete env.PRAXIS_MCP_ACCOUNTS;
  else env.PRAXIS_MCP_ACCOUNTS = mcpAccounts;

  const child = spawn(process.execPath, ['server.js'], {
    cwd: apiDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env,
  });
  child.stdout.on('data', (chunk) => { logs += chunk; });
  child.stderr.on('data', (chunk) => { logs += chunk; });

  t.after(async () => {
    child.kill('SIGTERM');
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 2000);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
    });
    fs.rmSync(sandbox, { recursive: true, force: true });
  });

  for (let i = 0; i < 80; i += 1) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return { base, ownerPassword, dbPath, logs: () => logs };
    } catch {
      // aguardando subida
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`API não subiu:\n${logs.slice(-1500)}`);
}

test('U6 unidade: isAccountAllowed com PRAXIS_MCP_ACCOUNTS=all exige não-demo e termos aceitos; vazio fica só owner', (t) => {
  withEnv(t, { PRAXIS_MCP_ACCOUNTS: undefined });

  const owner = { id: 'owner-1', legacy_owner: 1, is_demo: 0, terms_version: null };
  const accepted = { id: 'u-1', legacy_owner: 0, is_demo: 0, terms_version: TERMS_VERSION, terms_accepted_at: '2026-12-18T00:00:00.000Z' };
  const withoutTerms = { id: 'u-2', legacy_owner: 0, is_demo: 0, terms_version: null };
  const oldTerms = { id: 'u-3', legacy_owner: 0, is_demo: 0, terms_version: '2025-01-01' };
  const demo = { id: 'demo-1', legacy_owner: 0, is_demo: 1, terms_version: TERMS_VERSION };

  // Vazio = padrão owner
  assert.equal(isAccountAllowed(owner), true);
  assert.equal(isAccountAllowed(accepted), false);
  assert.equal(isAccountAllowed(withoutTerms), false);
  assert.equal(isAccountAllowed(demo), false);

  // Modo all: libera qualquer conta real não-demo que aceitou os termos vigentes (e o titular isento)
  process.env.PRAXIS_MCP_ACCOUNTS = 'all';
  assert.equal(isAccountAllowed(owner), true);
  assert.equal(isAccountAllowed(accepted), true);
  assert.equal(isAccountAllowed(withoutTerms), false, 'conta sem aceite dos termos deve ser recusada em modo all');
  assert.equal(isAccountAllowed(oldTerms), false, 'conta com versão antiga dos termos deve ser recusada em modo all');
  assert.equal(isAccountAllowed(demo), false, 'conta demo nunca passa em modo all');
});

test('U6 E2E modo all: conta convidada faz DCR -> authorize -> login com senha -> token -> MCP isolado -> testar conexão -> revogação -> 401', async (t) => {
  const srv = await startRealServer(t, { mcpAccounts: 'all' });

  // 1. Titular entra, cria tarefa secreta dele e gera convite
  const ownerLogin = await fetch(`${srv.base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: srv.ownerPassword }),
  });
  assert.equal(ownerLogin.status, 200);
  const ownerCookie = extractCookie(ownerLogin);

  const ownerTask = await fetch(`${srv.base}/api/tasks`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: ownerCookie },
    body: JSON.stringify({ title: 'SEGREDO-DO-TITULAR-U6', date: '2026-12-18' }),
  });
  assert.equal(ownerTask.status, 201);

  const inviteRes = await fetch(`${srv.base}/api/access/invites`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: ownerCookie },
    body: JSON.stringify({ name_hint: 'Marina Convidada' }),
  });
  assert.equal(inviteRes.status, 201);
  const { token: inviteToken } = await inviteRes.json();

  // 2. Conta convidada aceita o convite com aceite dos termos vigentes
  const guestUser = 'marina.u6';
  const guestPassword = 'senha-marina-u6-segura';
  const acceptRes = await fetch(`${srv.base}/api/auth/invite/${encodeURIComponent(inviteToken)}/accept`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      display_name: 'Marina',
      username: guestUser,
      password: guestPassword,
      accept_terms: { version: TERMS_VERSION },
    }),
  });
  assert.equal(acceptRes.status, 201, await acceptRes.clone().text());
  const acceptedBody = await acceptRes.json();
  const guestId = acceptedBody.user.id;
  assert.equal(acceptedBody.user.mcp_enabled, true, 'convidada com termos aceitos tem mcp_enabled=true em modo all');

  // 3. Login com usuário + senha reais da convidada e cria tarefa própria dela
  const guestLogin = await fetch(`${srv.base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: guestUser, password: guestPassword }),
  });
  assert.equal(guestLogin.status, 200);
  const guestCookie = extractCookie(guestLogin);

  const guestTask = await fetch(`${srv.base}/api/tasks`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: guestCookie },
    body: JSON.stringify({ title: 'TAREFA-DA-MARINA-U6', date: '2026-12-18' }),
  });
  assert.equal(guestTask.status, 201);

  // 4. DCR: IA se registra
  const redirectUri = 'http://127.0.0.1:41999/cb';
  const dcrRes = await fetch(`${srv.base}/api/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'IA da Marina',
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    }),
  });
  assert.equal(dcrRes.status, 201);
  const { client_id: clientId } = await dcrRes.json();

  // 5. Authorize com PKCE S256
  const pkce = makePkce();
  const state = 'st-u6-all-1';
  const authParams = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    code_challenge: pkce.challenge,
    code_challenge_method: 'S256',
    state,
    scope: 'routine:read routine:write offline_access',
    resource: `${srv.base}/api/mcp`,
  });
  const authRes = await fetch(`${srv.base}/api/oauth/authorize?${authParams.toString()}`, { redirect: 'manual' });
  assert.equal(authRes.status, 302);
  const location = authRes.headers.get('location');
  const pedido = new URL(location, srv.base).searchParams.get('pedido');
  assert.ok(pedido);

  // 6. Convidada lê o pedido e aprova com CSRF
  const reqRes = await fetch(`${srv.base}/api/oauth/requests/${encodeURIComponent(pedido)}`, {
    headers: { cookie: guestCookie },
  });
  assert.equal(reqRes.status, 200);
  const reqData = await reqRes.json();

  const decRes = await fetch(`${srv.base}/api/oauth/requests/${encodeURIComponent(pedido)}/decision`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: guestCookie,
      'x-praxis-csrf': reqData.csrf,
    },
    body: JSON.stringify({ approve: true, scopes: ['routine:read', 'routine:write', 'offline_access'] }),
  });
  assert.equal(decRes.status, 200);
  const { redirect: callbackRedirect } = await decRes.json();
  const code = new URL(callbackRedirect).searchParams.get('code');
  assert.ok(code);

  // 7. Troca o code por access_token em /api/oauth/token
  const tokenRes = await fetch(`${srv.base}/api/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: pkce.verifier,
      resource: `${srv.base}/api/mcp`,
    }).toString(),
  });
  assert.equal(tokenRes.status, 200);
  const { access_token: token } = await tokenRes.json();
  assert.match(token, /^pxa_/);

  // 8. Ferramenta MCP lê APENAS os dados da Marina (nunca do titular!)
  const mcpCall = async () => fetch(`${srv.base}/api/mcp`, {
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
      params: { name: 'praxis.tasks.list', arguments: { date: '2026-12-18' } },
    }),
  });

  const beforeRevoke = await mcpCall();
  assert.equal(beforeRevoke.status, 200);
  const mcpBody = await beforeRevoke.json();
  const tasksPayload = JSON.parse(mcpBody.result.content[0].text);
  assert.ok(tasksPayload.items.some((item) => item.title === 'TAREFA-DA-MARINA-U6'), 'deve ler a própria tarefa');
  assert.equal(JSON.stringify(tasksPayload).includes('SEGREDO-DO-TITULAR-U6'), false, 'nunca pode ler dados do titular');

  // 9. Testar conexão mostra que a IA leu as tarefas dela
  const testConnRes = await fetch(`${srv.base}/api/oauth/connections/test`, {
    headers: { cookie: guestCookie },
  });
  assert.equal(testConnRes.status, 200);
  const testConnJson = await testConnRes.json();
  assert.equal(testConnJson.has_call, true);
  assert.equal(testConnJson.last_call.tool, 'praxis.tasks.list');
  assert.equal(testConnJson.last_call.action_label, 'leu suas tarefas');

  // 10. Revogar conexão -> token antigo leva 401 na hora
  const delRes = await fetch(`${srv.base}/api/oauth/connections/${encodeURIComponent(clientId)}`, {
    method: 'DELETE',
    headers: { cookie: guestCookie },
  });
  assert.equal(delRes.status, 200);

  const afterRevoke = await mcpCall();
  assert.equal(afterRevoke.status, 401, 'token antigo deve receber 401 após revogação');

  // 11. Se a versão dos termos da conta ficar pendente no banco, em modo all mcp_enabled volta a false e /connections nega
  const db = new Database(srv.dbPath);
  try {
    db.prepare('UPDATE praxis_users SET terms_version = NULL WHERE id = ?').run(guestId);
  } finally {
    db.close();
  }
  const meWithoutTerms = await (await fetch(`${srv.base}/api/auth/me`, { headers: { cookie: guestCookie } })).json();
  assert.equal(meWithoutTerms.user.mcp_enabled, false, 'sem aceite dos termos, mcp_enabled deve ser false mesmo em modo all');
  const connWithoutTerms = await fetch(`${srv.base}/api/oauth/connections`, { headers: { cookie: guestCookie } });
  assert.equal(connWithoutTerms.status, 403);
});

test('U6 E2E modo padrão (PRAXIS_MCP_ACCOUNTS vazio): continua liberado só para owner; convidada fica bloqueada', async (t) => {
  const srv = await startRealServer(t, { mcpAccounts: undefined });

  const ownerLogin = await fetch(`${srv.base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: srv.ownerPassword }),
  });
  const ownerCookie = extractCookie(ownerLogin);
  const ownerMe = await (await fetch(`${srv.base}/api/auth/me`, { headers: { cookie: ownerCookie } })).json();
  assert.equal(ownerMe.user.mcp_enabled, true, 'titular liberado no padrão vazio (owner)');

  const inviteRes = await fetch(`${srv.base}/api/access/invites`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: ownerCookie },
    body: JSON.stringify({ name_hint: 'Pedro' }),
  });
  const { token: inviteToken } = await inviteRes.json();

  const acceptRes = await fetch(`${srv.base}/api/auth/invite/${encodeURIComponent(inviteToken)}/accept`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      display_name: 'Pedro',
      username: 'pedro.u6',
      password: 'senha-pedro-u6-segura',
      accept_terms: { version: TERMS_VERSION },
    }),
  });
  assert.equal(acceptRes.status, 201);
  const guestCookie = extractCookie(acceptRes);
  const guestMe = await (await fetch(`${srv.base}/api/auth/me`, { headers: { cookie: guestCookie } })).json();
  assert.equal(guestMe.user.mcp_enabled, false, 'padrão vazio não libera conta convidada');

  const guestConn = await fetch(`${srv.base}/api/oauth/connections`, { headers: { cookie: guestCookie } });
  assert.equal(guestConn.status, 403);
  assert.equal((await guestConn.json()).code, 'mcp_not_enabled');
});
