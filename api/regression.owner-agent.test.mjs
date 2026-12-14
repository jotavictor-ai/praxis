/**
 * Regressão obrigatória (FROZEN 4, TASK unidade 8): com tudo da Fase 1 no código, a conta do titular
 * (legacy_owner=1), a senha dele, a FORJA_API_KEY (escopo legacy) e o MCP do titular seguem como hoje.
 * Tudo pela composição real do server.js numa cópia isolada (banco novo, sem rede, sem segredo real).
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { computeS256Challenge } from './lib/oauth/pkce.js';
import { startSandboxApi } from './test-support/sandboxApi.mjs';
import { acceptTermsOver } from './test-support/terms.mjs';

const OWNER_PASSWORD = 'senha-do-titular-regressao';
const API_KEY = 'chave-dos-agentes-regressao';
const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const RESOURCE = 'https://dopraxis.vercel.app/api/mcp';
const REDIRECT = 'https://ia-regressao.exemplo/callback';

test('titular, FORJA_API_KEY e MCP do titular seguem como hoje', async (t) => {
  const api = await startSandboxApi({ apiKey: API_KEY, password: OWNER_PASSWORD, prefix: 'praxis-regressao-', env: { PRAXIS_MCP: '1' } });
  t.after(api.stop);
  const json = async (res) => ({ status: res.status, body: await res.json(), headers: res.headers });
  const loginRes = (body) => fetch(api.base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  // 1. Senha do titular entra (formulário só com a senha), sem aceite de termos e sem praxis_dev prévio.
  const ownerLogin = await loginRes({ password: OWNER_PASSWORD });
  assert.equal(ownerLogin.status, 200);
  const owner = ownerLogin.headers.get('set-cookie').split(';')[0];
  assert.match(owner, /^praxis_sid=/);
  const me = await json(await fetch(api.base + '/api/auth/me', { headers: { cookie: owner } }));
  assert.equal(me.status, 200);
  assert.equal(me.body.user.legacy_owner, true);
  assert.equal(me.body.terms.needs_acceptance, false, 'titular isento do aceite (12.10)');
  assert.equal((await loginRes({ password: 'senha-errada' })).status, 401);

  // 2. FORJA_API_KEY escreve e lê /api/tasks no escopo legacy: a tarefa aparece para o titular e
  // não para uma conta convidada.
  const key = { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/json' };
  const created = await json(await fetch(api.base + '/api/tasks', { method: 'POST', headers: key, body: JSON.stringify({ title: 'Tarefa escrita pelo agente' }) }));
  assert.ok(created.status === 200 || created.status === 201, JSON.stringify(created.body));
  const byKey = await json(await fetch(api.base + '/api/tasks', { headers: key }));
  assert.equal(byKey.status, 200);
  assert.ok(JSON.stringify(byKey.body).includes('Tarefa escrita pelo agente'));
  const byOwner = await json(await fetch(api.base + '/api/tasks', { headers: { cookie: owner } }));
  assert.equal(byOwner.status, 200);
  assert.ok(JSON.stringify(byOwner.body).includes('Tarefa escrita pelo agente'), 'chave e titular no mesmo escopo legacy');
  const made = spawnSync(process.execPath, ['scripts/create-user.mjs', 'convidado.regressao', 'Convidado'], {
    cwd: api.apiDir, env: { ...process.env, PRAXIS_NEW_USER_PASSWORD: 'senha-do-convidado-regressao' }, encoding: 'utf8',
  });
  assert.equal(made.status, 0, made.stderr);
  const guest = (await loginRes({ username: 'convidado.regressao', password: 'senha-do-convidado-regressao' })).headers.get('set-cookie').split(';')[0];
  await acceptTermsOver(api.base, guest);
  const byGuest = await json(await fetch(api.base + '/api/tasks', { headers: { cookie: guest } }));
  assert.equal(byGuest.status, 200);
  assert.equal(JSON.stringify(byGuest.body).includes('Tarefa escrita pelo agente'), false);
  assert.equal((await fetch(api.base + '/api/tasks', { headers: { authorization: 'Bearer chave-errada' } })).status, 401);

  // 3. MCP do titular: DCR, autorização pela sessão do titular, token e tools/call no /api/mcp.
  const reg = await json(await fetch(api.base + '/api/oauth/register', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'IA da regressão', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none' }),
  }));
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  const query = new URLSearchParams({
    response_type: 'code', client_id: reg.body.client_id, redirect_uri: REDIRECT, code_challenge: computeS256Challenge(VERIFIER),
    code_challenge_method: 'S256', state: 'estado-regressao', scope: 'routine:read routine:write', resource: RESOURCE,
  });
  const authorize = await fetch(`${api.base}/api/oauth/authorize?${query}`, { redirect: 'manual' });
  assert.equal(authorize.status, 302);
  const pedido = new URL(authorize.headers.get('location'), api.base).searchParams.get('pedido');
  const opened = await json(await fetch(`${api.base}/api/oauth/requests/${encodeURIComponent(pedido)}`, { headers: { cookie: owner } }));
  assert.equal(opened.status, 200);
  const decided = await json(await fetch(`${api.base}/api/oauth/requests/${encodeURIComponent(pedido)}/decision`, {
    method: 'POST', headers: { 'content-type': 'application/json', cookie: owner, 'x-praxis-csrf': opened.body.csrf },
    body: JSON.stringify({ approve: true, scopes: ['routine:read', 'routine:write'] }),
  }));
  assert.equal(decided.status, 200, JSON.stringify(decided.body));
  const code = new URL(decided.body.redirect).searchParams.get('code');
  const token = await json(await fetch(api.base + '/api/oauth/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: VERIFIER, redirect_uri: REDIRECT, client_id: reg.body.client_id, resource: RESOURCE }).toString(),
  }));
  assert.equal(token.status, 200, JSON.stringify(token.body));
  const rpc = (payload) => fetch(api.base + '/api/mcp', {
    method: 'POST',
    headers: { authorization: `Bearer ${token.body.access_token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...payload }),
  }).then(json);
  const listed = await rpc({ method: 'tools/call', params: { name: 'praxis.tasks.list', arguments: {} } });
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  assert.notEqual(listed.body.result?.isError, true, JSON.stringify(listed.body));
  assert.ok(JSON.stringify(listed.body.result).includes('Tarefa escrita pelo agente'), 'MCP do titular lê o escopo legacy');
});
