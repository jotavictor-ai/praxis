import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { finalErrorHandler } from './lib/finalErrorHandler.js';
import { startTestServer } from './test-support/helpers.mjs';

// A API de produção roda sem NODE_ENV=production; sem um tratador final, o Express devolve a página HTML
// de erro com a pilha (caminhos do servidor). Todo erro que chega ao fim da cadeia vira JSON curto.
async function montar(t) {
  t.mock.method(console, 'error', () => {});
  const app = express();
  app.use(express.json({ limit: '1kb' }));
  app.post('/eco', (req, res) => res.json({ ok: true }));
  app.get('/quebra', () => { throw new Error('falha em /root/segredo/caminho.js'); });
  app.get('/quebra-async', (req, res, next) => next(Object.assign(new Error('detalhe interno'), { status: 503 })));
  app.use(finalErrorHandler);
  const server = await startTestServer(app);
  t.after(server.close);
  return server.base;
}

async function pede(base, caminho, init) {
  const r = await fetch(base + caminho, init);
  const texto = await r.text();
  return { status: r.status, tipo: r.headers.get('content-type') || '', texto };
}

test('JSON malformado devolve 400 em JSON, sem HTML nem pilha', async t => {
  const base = await montar(t);
  const r = await pede(base, '/eco', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"password":' });
  assert.equal(r.status, 400);
  assert.match(r.tipo, /application\/json/);
  assert.doesNotMatch(r.texto, /<!DOCTYPE|<pre>|at |SyntaxError|node_modules/);
  assert.deepEqual(JSON.parse(r.texto), { error: 'Requisição inválida.' });
});

test('corpo acima do limite devolve 413 em JSON', async t => {
  const base = await montar(t);
  const r = await pede(base, '/eco', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ x: 'a'.repeat(4000) }) });
  assert.equal(r.status, 413);
  assert.deepEqual(JSON.parse(r.texto), { error: 'Requisição grande demais.' });
});

test('erro inesperado devolve 500 em JSON sem o detalhe interno; status 5xx do erro é mantido', async t => {
  const base = await montar(t);
  const r = await pede(base, '/quebra');
  assert.equal(r.status, 500);
  assert.match(r.tipo, /application\/json/);
  assert.doesNotMatch(r.texto, /segredo|caminho|<!DOCTYPE|at /);
  assert.deepEqual(JSON.parse(r.texto), { error: 'Não foi possível concluir a solicitação.' });
  const r2 = await pede(base, '/quebra-async');
  assert.equal(r2.status, 503);
  assert.doesNotMatch(r2.texto, /detalhe interno/);
});

test('5xx usa o mesmo filtro das rotas: mensagem antiga reconhecida passa, o resto não', async t => {
  t.mock.method(console, 'error', () => {});
  const app = express();
  app.get('/data', () => { throw new RangeError('Invalid time value'); });
  app.get('/sqlite', () => { throw Object.assign(new Error('datatype mismatch'), { code: 'SQLITE_MISMATCH' }); });
  app.use(finalErrorHandler);
  const server = await startTestServer(app);
  t.after(server.close);
  const a = await pede(server.base, '/data');
  assert.equal(a.status, 500);
  assert.deepEqual(JSON.parse(a.texto), { error: 'Invalid time value' });
  assert.doesNotMatch(a.texto, /RangeError|at /);
  const b = await pede(server.base, '/sqlite');
  assert.deepEqual(JSON.parse(b.texto), { error: 'datatype mismatch' });
});

test('pedido válido segue intocado', async t => {
  const base = await montar(t);
  const r = await pede(base, '/eco', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"a":1}' });
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse(r.texto), { ok: true });
});
