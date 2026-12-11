import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { registerParseVoiceRoutes } from './routes/parseVoice.js';
import { registerPraxiaRoutes } from './routes/insights.js';
import { startTestServer } from './test-support/helpers.mjs';

test('voz e confronto enviam AbortSignal ao provedor falso e preservam fallback', async t => {
  const realFetch = globalThis.fetch;
  const signals = [];
  t.mock.method(globalThis, 'fetch', (url, init) => {
    if (!String(url).includes('generativelanguage.googleapis.com')) return realFetch(url, init);
    signals.push(init.signal);
    return Promise.reject(new Error('provedor indisponível'));
  });
  t.mock.method(console, 'error', () => {});
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.praxisOwner = req.get('x-test-owner') || 'conta-a'; next(); });
  registerParseVoiceRoutes(app, { getLocalDateString: () => '2026-12-06', addDaysLocal: () => '2026-12-07', openaiApiKey: 'falsa', isDemoScope: () => false });
  registerPraxiaRoutes(app, { insights: { avoidance: async () => ({ headline: 'Sem pendências', bullets: [], items: [] }) }, getLocalDateString: () => '2026-12-06', openaiApiKey: 'falsa', isDemoScope: () => false });
  const server = await startTestServer(app); t.after(server.close);
  const post = (path, body) => realFetch(server.base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const voice = await post('/api/parse-voice', { text: 'Estudar hoje' });
  const confront = await post('/api/praxia/confront', { note: 'Preciso começar' });
  assert.equal((await voice.json()).parser, 'heuristic');
  assert.equal((await confront.json()).source, 'rules');
  assert.equal(signals.length, 2);
  assert.ok(signals.every(signal => signal instanceof AbortSignal));
});

test('limite de modelo é compartilhado entre rotas e separado por conta', async t => {
  const realFetch = globalThis.fetch;
  let calls = 0;
  t.mock.method(globalThis, 'fetch', (url, init) => {
    if (!String(url).includes('generativelanguage.googleapis.com')) return realFetch(url, init);
    calls++;
    return Promise.resolve({ ok: false, text: async () => 'erro do teste' });
  });
  t.mock.method(console, 'error', () => {});
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.praxisOwner = req.get('x-test-owner') || 'conta-a'; next(); });
  registerParseVoiceRoutes(app, { getLocalDateString: () => '2026-12-06', addDaysLocal: () => '2026-12-07', openaiApiKey: 'falsa', isDemoScope: () => false });
  registerPraxiaRoutes(app, { insights: { avoidance: async () => ({ headline: 'Sem pendências', bullets: [], items: [] }) }, getLocalDateString: () => '2026-12-06', openaiApiKey: 'falsa', isDemoScope: () => false });
  const server = await startTestServer(app); t.after(server.close);
  const post = (path, owner) => realFetch(server.base + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-test-owner': owner },
    body: JSON.stringify(path.includes('parse-voice') ? { text: 'Estudar hoje' } : { note: 'Rever' }) });
  for (let i = 0; i < 20; i++) assert.equal((await post('/api/parse-voice', 'conta-a')).status, 200);
  assert.equal((await post('/api/praxia/confront', 'conta-a')).status, 429);
  assert.equal((await post('/api/praxia/confront', 'conta-b')).status, 200);
  assert.equal(calls, 21);
});
