/**
 * Conta demo e modelos de IA (contrato congelado, seção 3; achado S-A1).
 * Rotas HTTP reais com requestModel injetado como espião: a demo responde pela regra local e não chama
 * o modelo; PRAXIS_DEMO_AI=live liga só o texto, sempre pela cota (reserveModelCall); áudio na demo é 403.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import { registerParseVoiceRoutes } from './routes/parseVoice.js';
import { registerPraxiaRoutes } from './routes/insights.js';
import { registerCaptureRoutes } from './routes/captures.js';
import { initCaptureQueueSchema } from './captureQueue.js';
import { createTestDb, startTestServer } from './test-support/helpers.mjs';

const isDemoScope = (req) => Boolean(req?.praxisAuth?.user?.is_demo);

const modelReply = (payload) => ({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }) });

async function buildApp(t, { demoAiLive } = {}) {
  const calls = [];
  const requestModel = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    const system = JSON.parse(init.body).messages[0].content;
    if (system.includes('extrai tarefas')) return modelReply({ items: [{ type: 'task', title: 'Do modelo', category: 'estudo', priority: 'low' }] });
    if (system.includes('Escolha a redação')) return modelReply({ lines: ['Frase B'] });
    return modelReply({ lines: ['Linha do modelo'] });
  };
  const db = createTestDb();
  initCaptureQueueSchema(db);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-demo-model-'));
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const demo = req.get('x-test-demo') === '1';
    req.praxisOwner = demo ? 'conta-demo' : 'legacy';
    req.praxisAuth = { user: { id: req.praxisOwner, is_demo: demo } };
    next();
  });
  const live = demoAiLive === undefined ? undefined : () => demoAiLive;
  const insights = {
    ask: async () => ({ facts: [], phrasings: [['Frase A', 'Frase B']] }),
    avoidance: async () => ({ headline: 'Sem pendências', bullets: [], items: [] }),
  };
  registerPraxiaRoutes(app, { insights, getLocalDateString: () => '2026-12-11', geminiApiKey: 'falsa', requestModel, isDemoScope, demoAiLive: live });
  registerParseVoiceRoutes(app, { getLocalDateString: () => '2026-12-11', addDaysLocal: () => '2026-12-12', geminiApiKey: 'falsa', requestModel, isDemoScope, demoAiLive: live });
  registerCaptureRoutes(app, { db, apiDir: dir, uploadDir: dir, isDemoScope });
  const server = await startTestServer(app);
  t.after(server.close);
  const post = async (url, body, { demo }) => {
    const res = await fetch(server.base + url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(demo ? { 'x-test-demo': '1' } : {}) },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const postAudio = async (url, { demo }) => {
    const form = new FormData();
    form.append('audio', new Blob([Buffer.from('RIFF0000WAVEfmt ')], { type: 'audio/wav' }), 'voz.wav');
    const res = await fetch(server.base + url, { method: 'POST', headers: demo ? { 'x-test-demo': '1' } : {}, body: form });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  return { calls, post, postAudio, db };
}

test('demo: ask, confront e parse-voice respondem pela regra local e não chamam o modelo', async (t) => {
  t.mock.method(console, 'error', () => {});
  const prev = process.env.PRAXIS_DEMO_AI;
  delete process.env.PRAXIS_DEMO_AI;
  t.after(() => { if (prev === undefined) delete process.env.PRAXIS_DEMO_AI; else process.env.PRAXIS_DEMO_AI = prev; });
  const { calls, post } = await buildApp(t);
  const ask = await post('/api/praxia/ask', { question_id: 'semana' }, { demo: true });
  assert.equal(ask.status, 200);
  assert.equal(ask.json.generated_by, 'regra');
  assert.deepEqual(ask.json.answer_lines, ['Frase A']);
  const confront = await post('/api/praxia/confront', { note: 'oi' }, { demo: true });
  assert.equal(confront.status, 200);
  assert.equal(confront.json.source, 'rules');
  const voice = await post('/api/parse-voice', { text: 'Estudar amanhã' }, { demo: true });
  assert.equal(voice.status, 200);
  assert.equal(voice.json.parser, 'heuristic');
  assert.equal(calls.length, 0, 'a demo não chama o modelo externo');
});

test('demo com PRAXIS_DEMO_AI=live: rotas de texto chamam o modelo e passam pela cota', async (t) => {
  t.mock.method(console, 'error', () => {});
  const prev = process.env.PRAXIS_DEMO_AI;
  process.env.PRAXIS_DEMO_AI = 'live';
  t.after(() => { if (prev === undefined) delete process.env.PRAXIS_DEMO_AI; else process.env.PRAXIS_DEMO_AI = prev; });
  const { calls, post } = await buildApp(t);
  const ask = await post('/api/praxia/ask', { question_id: 'semana' }, { demo: true });
  assert.equal(ask.json.generated_by, 'modelo');
  const confront = await post('/api/praxia/confront', {}, { demo: true });
  assert.equal(confront.json.source, 'llm');
  const voice = await post('/api/parse-voice', { text: 'Estudar amanhã' }, { demo: true });
  assert.equal(voice.json.parser, 'llm');
  assert.equal(calls.length, 3);
  // Cota por dono (20 por minuto): a 21ª chamada de texto da demo, inclusive ask, cai em 429.
  for (let i = 0; i < 17; i += 1) assert.equal((await post('/api/praxia/ask', { question_id: 'semana' }, { demo: true })).status, 200);
  const over = await post('/api/praxia/ask', { question_id: 'semana' }, { demo: true });
  assert.equal(over.status, 429, 'ask da demo em modo live passa por reserveModelCall');
  assert.equal(calls.length, 20);
});

test('demo: as três rotas de áudio devolvem 403 demo_blocked, mesmo com PRAXIS_DEMO_AI=live', async (t) => {
  const prev = process.env.PRAXIS_DEMO_AI;
  process.env.PRAXIS_DEMO_AI = 'live';
  t.after(() => { if (prev === undefined) delete process.env.PRAXIS_DEMO_AI; else process.env.PRAXIS_DEMO_AI = prev; });
  const { postAudio, post, db } = await buildApp(t);
  db.prepare(`INSERT INTO capture_queue (id, status, audio_path, audio_mime, audio_bytes, attempt_count, max_attempts)
    VALUES ('cap-demo', 'failed', NULL, 'audio/wav', 10, 2, 2)`).run();
  for (const url of ['/api/transcribe', '/api/captures']) {
    const res = await postAudio(url, { demo: true });
    assert.equal(res.status, 403, url);
    assert.equal(res.json.code, 'demo_blocked', url);
  }
  const retry = await post('/api/captures/cap-demo/retry', {}, { demo: true });
  assert.equal(retry.status, 403);
  assert.equal(retry.json.code, 'demo_blocked');
});

test('titular: caminho não muda, o modelo continua sendo chamado e o áudio não é bloqueado', async (t) => {
  t.mock.method(console, 'error', () => {});
  const prev = process.env.PRAXIS_DEMO_AI;
  delete process.env.PRAXIS_DEMO_AI;
  t.after(() => { if (prev === undefined) delete process.env.PRAXIS_DEMO_AI; else process.env.PRAXIS_DEMO_AI = prev; });
  const { calls, post, postAudio } = await buildApp(t);
  assert.equal((await post('/api/praxia/ask', { question_id: 'semana' }, { demo: false })).json.generated_by, 'modelo');
  assert.equal((await post('/api/praxia/confront', {}, { demo: false })).json.source, 'llm');
  assert.equal((await post('/api/parse-voice', { text: 'Estudar amanhã' }, { demo: false })).json.parser, 'llm');
  assert.equal(calls.length, 3);
  const audio = await postAudio('/api/transcribe', { demo: false });
  assert.notEqual(audio.status, 403);
});
