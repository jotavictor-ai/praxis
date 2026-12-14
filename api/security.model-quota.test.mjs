/**
 * M2 (FROZEN 6, 3 e 12.12): cota diária por conta não titular em ask, confront e parse-voice
 * (PRAXIS_MODEL_DAILY_QUOTA, 60) e nas três rotas de transcrição (PRAXIS_TRANSCRIBE_DAILY_QUOTA, 20);
 * 429 model_rate_limited com retry_after. /ask de conta real passa pela reserva. Transcrição: uma vaga só do
 * titular, mais o pool comum (FORJA_MAX_ACTIVE_TRANSCRIPTIONS) com no máximo uma ativa por conta.
 * Modelo e transcritor falsos: nada sai para a rede.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createDailyQuota, createTranscriptionSlots } from './lib/modelRequestBudget.js';
import { buildAccountApp } from './test-support/accountApp.mjs';
import { initCaptureQueueSchema } from './captureQueue.js';

function withEnv(t, values) {
  const previous = {};
  for (const [key, value] of Object.entries(values)) {
    previous[key] = process.env[key];
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  t.after(() => { for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });
}

/** Transcritor falso: áudio com "lento" demora 1,5 s; o resto responde na hora. */
function fakePython(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-stt-falso-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'python-falso');
  fs.writeFileSync(file, '#!/bin/sh\nif grep -q lento "$2"; then sleep 1.5; fi\necho \'{"text":"ola mundo","language":"pt"}\'\n', { mode: 0o700 });
  return file;
}

const fakeModel = () => {
  const calls = [];
  const requestModel = async (_url, init) => {
    calls.push(JSON.parse(init.body).messages[0].content.slice(0, 20));
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ lines: ['a'] }) } }] }), { status: 200 });
  };
  return { calls, requestModel };
};
const insights = {
  ask: async () => ({ facts: [], phrasings: [['a', 'b']] }),
  avoidance: async () => ({ headline: 'Nada pesado.', bullets: [], items: [] }),
};

async function sendAudio(app, cookie, route = '/api/transcribe', body = 'audio-rapido') {
  const form = new FormData();
  form.append('audio', new Blob([body], { type: 'audio/webm' }), 'a.webm');
  const res = await fetch(app.base + route, { method: 'POST', headers: { cookie }, body: form });
  return { status: res.status, json: await res.json().catch(() => null), headers: res.headers };
}

test('cota diária: conta e tipo separados, titular sem cota, zera no dia seguinte (horário de Fortaleza)', () => {
  let now = Date.parse('2026-12-14T23:59:00-03:00');
  const quota = createDailyQuota({ now: () => now, limits: { model: 2, transcribe: 1 } });
  assert.equal(quota.consume('conta-a', 'model').allowed, true);
  assert.equal(quota.consume('conta-a', 'model').allowed, true);
  const over = quota.consume('conta-a', 'model');
  assert.equal(over.allowed, false);
  assert.equal(over.retryAfterSeconds, 60, 'até a meia-noite de Fortaleza');
  assert.equal(quota.consume('conta-a', 'transcribe').allowed, true, 'transcrição tem cota própria');
  assert.equal(quota.consume('conta-b', 'model').allowed, true, 'outra conta');
  for (let i = 0; i < 500; i += 1) assert.equal(quota.consume('legacy', 'model').allowed, true, 'titular sem cota');
  assert.equal(quota.consume(undefined, 'transcribe').allowed, true);
  assert.equal(quota.consume(undefined, 'transcribe').allowed, false, 'sem dono não ganha isenção');
  now += 61_000;
  assert.equal(quota.consume('conta-a', 'model').allowed, true, 'dia novo');
});

test('cota diária: padrões 60 e 20 e valores do ambiente', (t) => {
  withEnv(t, { PRAXIS_MODEL_DAILY_QUOTA: undefined, PRAXIS_TRANSCRIBE_DAILY_QUOTA: undefined });
  const defaults = createDailyQuota();
  for (let i = 0; i < 60; i += 1) assert.equal(defaults.consume('c', 'model').allowed, true);
  assert.equal(defaults.consume('c', 'model').allowed, false);
  for (let i = 0; i < 20; i += 1) assert.equal(defaults.consume('c', 'transcribe').allowed, true);
  assert.equal(defaults.consume('c', 'transcribe').allowed, false);
  withEnv(t, { PRAXIS_MODEL_DAILY_QUOTA: '3', PRAXIS_TRANSCRIBE_DAILY_QUOTA: 'lixo' });
  const custom = createDailyQuota();
  for (let i = 0; i < 3; i += 1) custom.consume('c', 'model');
  assert.equal(custom.consume('c', 'model').allowed, false);
  for (let i = 0; i < 20; i += 1) assert.equal(custom.consume('c', 'transcribe').allowed, true, 'valor inválido volta ao padrão');
});

test('vagas de transcrição: uma só do titular, pool comum, no máximo uma ativa por conta', () => {
  const slots = createTranscriptionSlots({ poolSize: 2 });
  const a1 = slots.acquire('conta-a');
  assert.ok(a1);
  assert.equal(slots.acquire('conta-a'), null, 'uma ativa por conta');
  const b1 = slots.acquire('conta-b');
  assert.ok(b1);
  assert.equal(slots.acquire('conta-c'), null, 'pool cheio');
  const owner = slots.acquire('legacy');
  assert.ok(owner, 'vaga do titular não é do pool');
  assert.equal(slots.acquire('legacy'), null, 'o titular tem uma vaga');
  a1();
  a1();
  assert.ok(slots.acquire('conta-c'), 'liberar duas vezes não abre vaga a mais');
  assert.equal(slots.acquire('conta-d'), null);
  owner();
  assert.ok(slots.acquire('legacy'));
  // Pedido sem dono verificado não usa a vaga do titular; pool 0 desliga as outras contas.
  const closed = createTranscriptionSlots({ poolSize: 0 });
  assert.equal(closed.acquire(undefined), null);
  assert.equal(closed.acquire('conta-a'), null);
  assert.ok(closed.acquire('legacy'), 'o titular mantém a vaga dele');
});

test('conta A segurando transcrição lenta: o titular transcreve; B e a segunda de A esperam', async (t) => {
  withEnv(t, { FORJA_TRANSCRIBE_PYTHON: fakePython(t), FORJA_MAX_ACTIVE_TRANSCRIPTIONS: '1' });
  const app = await buildAccountApp(t, { captures: true });
  const A = await app.newPasswordAccount('ana.teste');
  const B = await app.newPasswordAccount('bruno.teste');
  const slow = sendAudio(app, A.cookie, '/api/transcribe', 'audio-lento');
  await new Promise((resolve) => setTimeout(resolve, 300));
  const [owner, other, again] = await Promise.all([
    sendAudio(app, app.cookieFor('u-owner')),
    sendAudio(app, B.cookie),
    sendAudio(app, A.cookie),
  ]);
  assert.equal(owner.status, 200, 'titular não fica atrás do pool');
  assert.equal(owner.json.text, 'ola mundo');
  assert.equal(other.status, 429, 'pool comum ocupado por A');
  assert.equal(again.status, 429, 'uma transcrição ativa por conta');
  assert.equal((await slow).status, 200);
  assert.equal((await sendAudio(app, B.cookie)).status, 200, 'vaga liberada');
});

test('A passa da cota e recebe 429 model_rate_limited em ask, confront, voz e nas três rotas de transcrição; o titular segue', async (t) => {
  withEnv(t, { FORJA_TRANSCRIBE_PYTHON: fakePython(t), PRAXIS_MODEL_DAILY_QUOTA: '2', PRAXIS_TRANSCRIBE_DAILY_QUOTA: '1' });
  const model = fakeModel();
  const app = await buildAccountApp(t, { captures: true, models: { insights, requestModel: model.requestModel } });
  const A = await app.newPasswordAccount('ana.teste');
  const owner = app.cookieFor('u-owner');
  const ask = (cookie) => app.call('POST', '/api/praxia/ask', { cookie, body: { question_id: 'semana' } });

  // /ask de conta real passa pela reserva (antes, só a demo).
  const firstAsk = await ask(A.cookie);
  assert.equal(firstAsk.status, 200, JSON.stringify(firstAsk.json));
  assert.equal(firstAsk.json.generated_by, 'modelo');
  assert.equal((await app.call('POST', '/api/parse-voice', { cookie: A.cookie, body: { text: 'comprar pão amanhã' } })).status, 200);
  assert.equal(model.calls.length, 2);

  const blocked = [
    await ask(A.cookie),
    await app.call('POST', '/api/praxia/confront', { cookie: A.cookie, body: {} }),
    await app.call('POST', '/api/parse-voice', { cookie: A.cookie, body: { text: 'ligar para o médico' } }),
  ];
  for (const res of blocked) {
    assert.deepEqual([res.status, res.json.code], [429, 'model_rate_limited']);
    assert.ok(res.json.retry_after > 0);
    assert.equal(Number(res.headers.get('retry-after')), res.json.retry_after);
  }
  assert.equal(model.calls.length, 2, 'nenhuma chamada nova ao modelo');

  assert.equal((await sendAudio(app, A.cookie)).status, 200, 'primeira transcrição do dia');
  const captured = await sendAudio(app, A.cookie, '/api/captures');
  assert.deepEqual([captured.status, captured.json.code], [429, 'model_rate_limited']);
  assert.deepEqual([(await sendAudio(app, A.cookie)).json.code], ['model_rate_limited']);
  // A fila de capturas vem do esquema completo do servidor (initCaptureQueueSchema).
  initCaptureQueueSchema(app.tenant.dbFor(A.id));
  const captureId = app.tenant.runAs(A.id, () => {
    app.tenant.db.prepare("INSERT INTO capture_queue (id, status, audio_path, audio_mime, audio_bytes, attempt_count, max_attempts) VALUES ('cap-a', 'failed', '/tmp/nao-existe.webm', 'audio/webm', 1, 2, 2)").run();
    return 'cap-a';
  });
  const retry = await app.call('POST', `/api/captures/${captureId}/retry`, { cookie: A.cookie });
  assert.deepEqual([retry.status, retry.json.code], [429, 'model_rate_limited']);

  // Titular sem cota diária.
  for (let i = 0; i < 4; i += 1) assert.equal((await ask(owner)).status, 200);
  assert.equal((await app.call('POST', '/api/praxia/confront', { cookie: owner, body: {} })).status, 200);
  for (let i = 0; i < 3; i += 1) assert.equal((await sendAudio(app, owner)).status, 200);
});

test('QA r1 Q6: cota 0 vale 0 (fecha); vazio ou inválido volta ao padrão', (t) => {
  withEnv(t, { PRAXIS_MODEL_DAILY_QUOTA: '0', PRAXIS_TRANSCRIBE_DAILY_QUOTA: '0' });
  const closed = createDailyQuota();
  assert.equal(closed.consume('c', 'model').allowed, false, 'modelo fechado');
  assert.equal(closed.consume('c', 'transcribe').allowed, false, 'transcrição fechada');
  assert.equal(closed.consume('legacy', 'model').allowed, true, 'titular segue sem cota');
  withEnv(t, { PRAXIS_MODEL_DAILY_QUOTA: '', PRAXIS_TRANSCRIBE_DAILY_QUOTA: '-3' });
  const fallback = createDailyQuota();
  for (let i = 0; i < 60; i += 1) assert.equal(fallback.consume('c', 'model').allowed, true);
  for (let i = 0; i < 20; i += 1) assert.equal(fallback.consume('c', 'transcribe').allowed, true);
  assert.equal(fallback.consume('c', 'transcribe').allowed, false);
});

/** Transcritor falso que conta as chamadas; áudio com "falha" erra a primeira tentativa e acerta a segunda. */
function countingPython(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-stt-conta-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'python-falso');
  fs.writeFileSync(file, `#!/bin/sh
echo x >> "${dir}/chamadas"
if grep -q falha "$2" && [ ! -f "${dir}/errou" ]; then touch "${dir}/errou"; exit 1; fi
echo '{"text":"ola mundo","language":"pt"}'
`, { mode: 0o700 });
  const calls = () => (fs.existsSync(path.join(dir, 'chamadas')) ? fs.readFileSync(path.join(dir, 'chamadas'), 'utf8').trim().split('\n').length : 0);
  return { file, calls };
}

test('QA r1 Q6: captura com 2 tentativas debita 2 da cota de transcrição', async (t) => {
  const stt = countingPython(t);
  withEnv(t, { FORJA_TRANSCRIBE_PYTHON: stt.file, PRAXIS_TRANSCRIBE_DAILY_QUOTA: '2' });
  const app = await buildAccountApp(t, { captures: true });
  const A = await app.newPasswordAccount('ana.duas');
  initCaptureQueueSchema(app.tenant.dbFor(A.id));
  const captured = await sendAudio(app, A.cookie, '/api/captures', 'audio-falha-uma-vez');
  assert.equal(captured.status, 200, JSON.stringify(captured.json));
  assert.equal(stt.calls(), 2, 'duas chamadas reais ao transcritor');
  const next = await sendAudio(app, A.cookie);
  assert.deepEqual([next.status, next.json?.code], [429, 'model_rate_limited'], 'as duas chamadas gastaram a cota de 2');
  assert.equal(stt.calls(), 2);
});

test('QA r1 Q6: sem cota para a segunda tentativa, a captura para sem chamar o transcritor e responde 429', async (t) => {
  const stt = countingPython(t);
  withEnv(t, { FORJA_TRANSCRIBE_PYTHON: stt.file, PRAXIS_TRANSCRIBE_DAILY_QUOTA: '1' });
  const app = await buildAccountApp(t, { captures: true });
  const A = await app.newPasswordAccount('ana.uma');
  initCaptureQueueSchema(app.tenant.dbFor(A.id));
  const captured = await sendAudio(app, A.cookie, '/api/captures', 'audio-falha-uma-vez');
  assert.deepEqual([captured.status, captured.json?.code], [429, 'model_rate_limited'], JSON.stringify(captured.json));
  assert.equal(stt.calls(), 1, 'a segunda tentativa não chamou o transcritor');
  // O titular segue sem cota (escopo legacy no banco de controle).
  initCaptureQueueSchema(app.controlDb);
  const owner = await sendAudio(app, app.cookieFor('u-owner'), '/api/captures', 'audio-do-titular');
  assert.equal(owner.status, 200, JSON.stringify(owner.json));
});
