import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { registerParseVoiceRoutes } from './routes/parseVoice.js';
import { registerPraxiaRoutes } from './routes/insights.js';
import { startTestServer } from './test-support/helpers.mjs';

async function setup(t, failure = 'http') {
  const secretText = 'dado-pessoal-ficticio-123';
  const logged = [];
  const realFetch = globalThis.fetch;
  t.mock.method(console, 'error', (...parts) => logged.push(parts.join(' ')));
  t.mock.method(globalThis, 'fetch', (url, options) => {
    if (!String(url).includes('generativelanguage.googleapis.com')) return realFetch(url, options);
    if (failure === 'exception') throw new Error(secretText);
    return Promise.resolve(new Response(secretText, { status: 500 }));
  });
  const app = express();
  app.use(express.json());
  registerParseVoiceRoutes(app, {
    getLocalDateString: () => '2026-12-06', addDaysLocal: () => '2026-12-07', openaiApiKey: 'chave-ficticia', isDemoScope: () => false,
  });
  registerPraxiaRoutes(app, {
    insights: { avoidance: async () => ({ headline: 'Sem pendências', bullets: [], items: [] }) },
    getLocalDateString: () => '2026-12-06', openaiApiKey: 'chave-ficticia', isDemoScope: () => false,
  });
  const server = await startTestServer(app);
  t.after(server.close);
  const post = (url, body) => realFetch(server.base + url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { post, logged, secretText };
}

test('falha do provedor ao interpretar voz não registra conteúdo da resposta', async t => {
  const { post, logged, secretText } = await setup(t);
  const response = await post('/api/parse-voice', { text: 'Lembrar de estudar' });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).parser, 'heuristic');
  assert.ok(logged.length > 0);
  assert.ok(!logged.join('\n').includes(secretText));
});

test('falha do provedor no confronto não registra conteúdo da resposta', async t => {
  const { post, logged, secretText } = await setup(t);
  const response = await post('/api/praxia/confront', { note: 'nota particular' });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).source, 'rules');
  assert.ok(logged.length > 0);
  assert.ok(!logged.join('\n').includes(secretText));
});

test('exceção do provedor ao interpretar voz não registra mensagem com dado pessoal', async t => {
  const { post, logged, secretText } = await setup(t, 'exception');
  assert.equal((await post('/api/parse-voice', { text: 'Lembrar de estudar' })).status, 200);
  assert.ok(logged.length > 0);
  assert.ok(!logged.join('\n').includes(secretText));
});

test('exceção do provedor no confronto não registra mensagem com dado pessoal', async t => {
  const { post, logged, secretText } = await setup(t, 'exception');
  assert.equal((await post('/api/praxia/confront', { note: 'nota particular' })).status, 200);
  assert.ok(logged.length > 0);
  assert.ok(!logged.join('\n').includes(secretText));
});
