/**
 * Fase 5 · unidade 6: regressão no server.js de verdade (PRAXIS_ENV_ONLY=1, GEMINI_API_KEY vazio, agenda desligada).
 * Senha do titular, chave dos agentes em /api/tasks, /api/praxia/ask e /confront como antes (por regra, sem
 * modelo), MCP do titular e a conversa nova ao lado. Nenhum modelo é chamado: não há chave.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import Database from 'better-sqlite3';
import { issueTokenPair } from './lib/oauth/tokens.js';
import { registerDcrClient } from './lib/oauth/store.js';
import { bootServer, copyApi, httpCall } from './test-support/praxiaServer.mjs';

const ORIGIN = 'https://dopraxis.vercel.app';

test('regressão: senha do titular, chave em /api/tasks, ask e confront por regra, MCP do titular e a conversa', async (t) => {
  const copy = copyApi('praxis-f5-regressao-');
  t.after(() => copy.remove());
  const password = `s-${Math.random().toString(36).slice(2)}`;
  const apiKey = `k-${Math.random().toString(36).slice(2)}`;
  const env = { PRAXIS_MCP: '1', PRAXIS_PUBLIC_ORIGIN: ORIGIN };

  // 1ª subida: cria os bancos. Depois, fora do processo, um cliente de IA com token do titular.
  let server = await bootServer(copy.apiDir, { password, apiKey, env });
  await server.stop();
  const db = new Database(path.join(copy.apiDir, 'praxis.db'));
  const ownerId = db.prepare('SELECT id FROM praxis_users WHERE legacy_owner = 1').pluck().get();
  assert.ok(ownerId, 'titular criado na subida');
  const { client } = registerDcrClient(db, { client_name: 'ChatGPT', redirect_uris: ['https://chatgpt.com/cb'], token_endpoint_auth_method: 'none' });
  const nowIso = new Date().toISOString();
  db.prepare('INSERT INTO praxis_oauth_grants (user_id, client_id, scope, redirect_uri, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(ownerId, client.client_id, 'routine:read routine:write', 'https://chatgpt.com/cb', nowIso, nowIso);
  const { access_token: mcpToken } = issueTokenPair(db, { userId: ownerId, clientId: client.client_id, scope: 'routine:read routine:write', resource: `${ORIGIN}/api/mcp`, now: Date.now() });
  db.close();

  server = await bootServer(copy.apiDir, { password, apiKey, env });
  try {
    // Senha do titular.
    const wrong = await httpCall(server.base, 'POST', '/api/auth/login', { body: { password: 'errada' } });
    assert.equal(wrong.status, 401);
    const login = await httpCall(server.base, 'POST', '/api/auth/login', { body: { password } });
    assert.equal(login.status, 200, login.text);
    assert.equal((await httpCall(server.base, 'GET', '/api/tasks', { cookie: login.cookie })).status, 200);

    // Chave dos agentes em /api/tasks.
    assert.equal((await httpCall(server.base, 'GET', '/api/tasks', { key: 'chave-errada' })).status, 401);
    const created = await httpCall(server.base, 'POST', '/api/tasks', { key: apiKey, body: { title: 'Tarefa da chave' } });
    assert.ok([200, 201].includes(created.status), created.text);
    const listed = await httpCall(server.base, 'GET', '/api/tasks', { key: apiKey });
    assert.equal(listed.status, 200);
    assert.ok(JSON.stringify(listed.json).includes('Tarefa da chave'));

    // ask e confront como antes: sem chave do modelo, resposta por regra, sem gastar a franquia.
    const ask = await httpCall(server.base, 'POST', '/api/praxia/ask', { key: apiKey, body: { question_id: 'semana' } });
    assert.equal(ask.status, 200, ask.text);
    assert.equal(ask.json.generated_by, 'regra');
    assert.ok(Array.isArray(ask.json.answer_lines) && ask.json.answer_lines.length > 0);
    assert.equal((await httpCall(server.base, 'POST', '/api/praxia/ask', { key: apiKey, body: { question_id: 'outra' } })).status, 400);
    const confront = await httpCall(server.base, 'POST', '/api/praxia/confront', { key: apiKey, body: {} });
    assert.equal(confront.status, 200, confront.text);
    assert.ok(confront.json.avoidance_headline !== undefined);
    const usage = await httpCall(server.base, 'GET', '/api/praxia/usage', { key: apiKey });
    assert.equal(usage.json.used_today, 0);

    // MCP do titular.
    const mcp = await fetch(`${server.base}/api/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${mcpToken}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    const mcpText = await mcp.text();
    assert.equal(mcp.status, 200, mcpText.slice(0, 300));
    assert.match(mcpText, /praxis\.tasks\.create/);
    assert.equal((await fetch(`${server.base}/api/mcp`, { method: 'POST', headers: { authorization: 'Bearer pxa_falso', 'content-type': 'application/json' }, body: '{}' })).status, 401);

    // A conversa nova ao lado: local pela chave e pela sessão; confirm pela chave nunca.
    const local = await httpCall(server.base, 'POST', '/api/praxia/chat', { key: apiKey, body: { message: 'minhas tarefas de hoje' } });
    assert.equal(local.status, 200, local.text);
    assert.equal(local.json.route, 'local');
    assert.equal(local.headers.get('cache-control'), 'private, no-store');
    assert.equal((await httpCall(server.base, 'POST', '/api/praxia/chat', { key: apiKey, body: { confirm: { action_id: 'a'.repeat(32), decision: 'confirm' } } })).status, 403);
  } finally {
    await server.stop();
  }
});
