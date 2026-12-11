import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import express from 'express';
import { initCaptureQueueSchema } from './captureQueue.js';
import { initializeDatabase } from './lib/dbInit.js';
import { registerCaptureRoutes } from './routes/captures.js';
import { dataExportDomain } from './storage/domains/dataExport.js';
import { startTestServer } from './test-support/helpers.mjs';

function captureFixture(t, db) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-audio-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const routes = new Map();
  const app = Object.fromEntries(['get', 'post', 'patch'].map(method => [
    method, (url, ...handlers) => routes.set(method + ' ' + url, handlers.at(-1)),
  ]));
  registerCaptureRoutes(app, { apiDir: dir, db, isDemoScope: () => false });
  return { dir, routes };
}

async function respond(handler, req) {
  const res = { statusCode: 200, status(value) { this.statusCode = value; return this; }, json(body) { this.body = body; } };
  await handler(req, res);
  return res;
}

test('as duas entradas de áudio apagam o temporário quando a transcrição está ocupada', async t => {
  const previous = process.env.FORJA_MAX_ACTIVE_TRANSCRIPTIONS;
  process.env.FORJA_MAX_ACTIVE_TRANSCRIPTIONS = '0';
  t.after(() => {
    if (previous === undefined) delete process.env.FORJA_MAX_ACTIVE_TRANSCRIPTIONS;
    else process.env.FORJA_MAX_ACTIVE_TRANSCRIPTIONS = previous;
  });
  const { dir, routes } = captureFixture(t);
  for (const url of ['/api/transcribe', '/api/captures']) {
    const file = path.join(dir, path.basename(url));
    fs.writeFileSync(file, 'amostra do teste');
    const res = await respond(routes.get('post ' + url), { file: { path: file } });
    assert.equal(res.statusCode, 429);
    assert.equal(fs.existsSync(file), false, 'o temporário deve ser removido em ' + url);
  }
});

test('a ficha, a nova tentativa e a exportação preservam o texto sem expor caminhos ou diagnósticos do servidor', async t => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  const previous = process.env.FORJA_TRANSCRIBE_PYTHON;
  process.env.FORJA_TRANSCRIBE_PYTHON = '/bin/false';
  t.after(() => {
    if (previous === undefined) delete process.env.FORJA_TRANSCRIBE_PYTHON;
    else process.env.FORJA_TRANSCRIBE_PYTHON = previous;
  });
  const { dir, routes } = captureFixture(t, db);
  initCaptureQueueSchema(db);
  const file = path.join(dir, 'amostra-interna.webm');
  fs.writeFileSync(file, 'amostra');
  db.prepare('INSERT INTO capture_queue (id, status, audio_path, error_message, transcript) VALUES (?, ?, ?, ?, ?)')
    .run('um', 'failed', file, 'Falha antiga em ' + file, 'texto da pessoa');
  db.exec('CREATE TABLE transcriptions (id TEXT, audio_path TEXT, text TEXT)');
  db.prepare('INSERT INTO transcriptions VALUES (?, ?, ?)').run('dois', file, 'texto da pessoa');

  const list = await respond(routes.get('get /api/captures'), { query: {} });
  const detail = await respond(routes.get('get /api/captures/:id'), { params: { id: 'um' } });
  const changed = await respond(routes.get('patch /api/captures/:id'), { params: { id: 'um' }, body: { parsed_items: [] } });
  const retry = await respond(routes.get('post /api/captures/:id/retry'), { params: { id: 'um' } });
  const archive = dataExportDomain.sqlite(db).read();
  assert.equal(retry.statusCode, 503);
  assert.equal(list.body[0].transcript, 'texto da pessoa');
  assert.equal(archive.transcriptions[0].text, 'texto da pessoa');
  const responses = { lista: list.body, ficha: detail.body, edicao: changed.body, tentativa: retry.body,
    exportacao: [archive.capture_queue, archive.transcriptions] };
  const exposed = Object.keys(responses).filter(key => JSON.stringify(responses[key]).includes('amostra-interna'));
  assert.deepEqual(exposed, []);
});

test('a entrada de áudio explica em JSON o tipo incompatível e o limite de tamanho', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-formulario-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const app = express();
  registerCaptureRoutes(app, { apiDir: dir, uploadDir: dir, maxAudioBytes: 16, isDemoScope: () => false });
  const server = await startTestServer(app);
  t.after(server.close);
  for (const [url, type, bytes, status] of [
    ['/api/transcribe', 'text/plain', 2, 415],
    ['/api/captures', 'audio/webm', 32, 413],
  ]) {
    const form = new FormData();
    form.set('audio', new Blob([new Uint8Array(bytes)], { type }), 'amostra');
    const response = await fetch(server.base + url, { method: 'POST', body: form });
    assert.equal(response.status, status);
    assert.match(response.headers.get('content-type'), /^application\/json/);
    const body = await response.json();
    assert.deepEqual(Object.keys(body), ['error']);
    assert.doesNotMatch(body.error, /node_modules|Error:|\n/);
  }
});

test('capturas autenticadas pelo webhook não esgotam o limite de tentativas inválidas', async t => {
  const previous = process.env.PRAXIS_CAPTURE_WEBHOOK_SECRET;
  process.env.PRAXIS_CAPTURE_WEBHOOK_SECRET = 'gancho-valido-local';
  t.after(() => {
    if (previous === undefined) delete process.env.PRAXIS_CAPTURE_WEBHOOK_SECRET;
    else process.env.PRAXIS_CAPTURE_WEBHOOK_SECRET = previous;
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-webhook-valido-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const db = new Database(':memory:');
  t.after(() => db.close());
  initializeDatabase(db);
  initCaptureQueueSchema(db);
  const app = express();
  app.use(express.json());
  registerCaptureRoutes(app, { apiDir: dir, db, isDemoScope: () => false });
  const server = await startTestServer(app);
  t.after(server.close);

  for (let i = 0; i < 31; i += 1) {
    const response = await fetch(server.base + '/api/webhooks/capture-text', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer gancho-valido-local' },
      body: JSON.stringify({ text: `captura válida ${i}` }),
    });
    assert.equal(response.status, 201, `captura autenticada ${i + 1}`);
  }
  assert.equal(db.prepare('SELECT COUNT(*) FROM capture_queue').pluck().get(), 31);
});

test('webhook público limita tentativas sem token válido', async t => {
  const previous = process.env.PRAXIS_CAPTURE_WEBHOOK_SECRET;
  process.env.PRAXIS_CAPTURE_WEBHOOK_SECRET = 'gancho-local-de-teste';
  t.after(() => {
    if (previous === undefined) delete process.env.PRAXIS_CAPTURE_WEBHOOK_SECRET;
    else process.env.PRAXIS_CAPTURE_WEBHOOK_SECRET = previous;
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-webhook-limite-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const app = express();
  app.use(express.json());
  registerCaptureRoutes(app, { apiDir: dir, isDemoScope: () => false });
  const server = await startTestServer(app);
  t.after(server.close);
  const attempt = () => fetch(server.base + '/api/webhooks/capture-text', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-invalido' },
    body: JSON.stringify({ text: 'captura de teste' }),
  });
  for (let i = 0; i < 30; i += 1) assert.equal((await attempt()).status, 401);
  assert.equal((await attempt()).status, 429);
});

test('uma falha ao gravar a fila remove o áudio que ainda não pertence a uma captura', async t => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  initCaptureQueueSchema(db);
  db.pragma('query_only = ON');
  const { dir, routes } = captureFixture(t, db);
  const file = path.join(dir, 'amostra.webm');
  fs.writeFileSync(file, 'amostra do teste');
  const res = await respond(routes.get('post /api/captures'), {
    praxisOwner: 'legacy', file: { path: file, mimetype: 'audio/webm', size: 15 },
  });
  assert.equal(res.statusCode, 500);
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'uploads', 'captures')), []);
});

test('áudio recebido e áudio guardado ficam em pastas privadas inclusive quando já existiam', {
  skip: process.platform === 'win32',
}, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-audio-privado-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const uploadDir = path.join(dir, 'entrada');
  const captures = path.join(dir, 'uploads', 'captures');
  for (const folder of [uploadDir, captures]) {
    fs.mkdirSync(folder, { recursive: true });
    fs.chmodSync(folder, 0o755);
  }
  const db = new Database(':memory:');
  t.after(() => db.close());
  initCaptureQueueSchema(db);
  const previous = process.env.FORJA_TRANSCRIBE_PYTHON;
  process.env.FORJA_TRANSCRIBE_PYTHON = '/bin/false';
  t.after(() => {
    if (previous === undefined) delete process.env.FORJA_TRANSCRIBE_PYTHON;
    else process.env.FORJA_TRANSCRIBE_PYTHON = previous;
  });
  const app = express();
  registerCaptureRoutes(app, { apiDir: dir, db, uploadDir, isDemoScope: () => false });
  const server = await startTestServer(app);
  t.after(server.close);
  const form = new FormData();
  form.set('audio', new Blob(['amostra'], { type: 'audio/webm' }), 'amostra.webm');
  const response = await fetch(server.base + '/api/captures', { method: 'POST', body: form });
  assert.equal(response.status, 503);
  await response.json();
  const file = db.prepare('SELECT audio_path FROM capture_queue').pluck().get();
  assert.equal(path.dirname(file), captures);
  assert.deepEqual([uploadDir, captures, file].map(p => fs.statSync(p).mode & 0o077), [0, 0, 0]);
});
