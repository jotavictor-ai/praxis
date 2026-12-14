/**
 * B4 (FROZEN 3, 6 e 12.8): trava de origem só no código da API, desligada por padrão.
 * Com PRAXIS_ORIGIN_SECRET, toda /api/* exceto /api/health exige x-praxis-origin igual ao segredo
 * (sha256 dos dois lados + timingSafeEqual; tamanho diferente = 403, nunca 500). Isento só o pedido
 * local direto: socket de loopback E sem X-Forwarded-For.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createOriginLock } from './lib/originLock.js';
import { startSandboxApi } from './test-support/sandboxApi.mjs';

const SECRET = 'segredo-da-borda-so-no-teste-0123456789';

function run(lock, { path = '/api/tasks', remote = '127.0.0.1', headers = {} } = {}) {
  let status = null;
  let body = null;
  let passed = false;
  const req = { path, headers, socket: { remoteAddress: remote } };
  const res = { status(code) { status = code; return this; }, json(value) { body = value; return this; } };
  lock(req, res, () => { passed = true; });
  return { passed, status, body };
}

test('sem segredo (ou só espaços) a trava fica desligada', () => {
  assert.equal(createOriginLock({ secret: undefined }), null);
  assert.equal(createOriginLock({ secret: '   ' }), null);
  assert.equal(createOriginLock({ env: {} }), null);
});

test('isento só o pedido local direto: loopback sem X-Forwarded-For', () => {
  const lock = createOriginLock({ secret: SECRET });
  for (const remote of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) assert.equal(run(lock, { remote }).passed, true, remote);
  const viaProxy = run(lock, { headers: { 'x-forwarded-for': '203.0.113.9' } });
  assert.deepEqual([viaProxy.passed, viaProxy.status, viaProxy.body.code], [false, 403, 'origin_locked']);
  assert.equal(run(lock, { remote: '10.0.0.5' }).status, 403, 'socket fora do loopback');
});

test('cabeçalho certo passa; errado, de outro tamanho ou repetido dá 403 sem lançar', () => {
  const lock = createOriginLock({ secret: SECRET });
  const xff = { 'x-forwarded-for': '203.0.113.9' };
  assert.equal(run(lock, { headers: { ...xff, 'x-praxis-origin': SECRET } }).passed, true);
  const wrong = SECRET.slice(0, -1) + (SECRET.endsWith('9') ? '8' : '9');
  for (const value of [wrong, 'curto', SECRET + 'x', '', ['a', 'b']]) {
    const result = run(lock, { headers: { ...xff, 'x-praxis-origin': value } });
    assert.deepEqual([result.passed, result.status], [false, 403], JSON.stringify(value));
  }
});

test('/api/health e caminhos fora de /api ficam de fora da trava', () => {
  const lock = createOriginLock({ secret: SECRET });
  const xff = { 'x-forwarded-for': '203.0.113.9' };
  assert.equal(run(lock, { path: '/api/health', headers: xff }).passed, true);
  assert.equal(run(lock, { path: '/.well-known/oauth-authorization-server', headers: xff }).passed, true);
  assert.equal(run(lock, { path: '/API/Tasks', headers: xff }).status, 403, 'caixa diferente não escapa');
  assert.equal(run(lock, { path: '/api', headers: xff }).status, 403);
});

test('servidor real com a trava: local direto com a FORJA_API_KEY passa; via proxy só com o cabeçalho', async (t) => {
  const apiKey = 'chave-da-trava-de-origem';
  const api = await startSandboxApi({ apiKey, password: 'senha-da-trava-de-origem', env: { PRAXIS_ORIGIN_SECRET: SECRET } });
  t.after(api.stop);
  const get = (route, headers = {}) => fetch(api.base + route, { headers: { authorization: `Bearer ${apiKey}`, ...headers } });
  assert.equal((await get('/api/tasks')).status, 200, 'pedido local direto, como o dos agentes na VPS');
  const locked = await get('/api/tasks', { 'x-forwarded-for': '203.0.113.9' });
  assert.equal(locked.status, 403);
  assert.equal((await locked.json()).code, 'origin_locked');
  assert.equal((await get('/api/tasks', { 'x-forwarded-for': '203.0.113.9', 'x-praxis-origin': 'x' })).status, 403);
  assert.equal((await get('/api/tasks', { 'x-forwarded-for': '203.0.113.9', 'x-praxis-origin': SECRET })).status, 200);
  assert.equal((await get('/api/health', { 'x-forwarded-for': '203.0.113.9' })).status, 200);
  const login = await fetch(api.base + '/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' }, body: JSON.stringify({ password: 'x' }),
  });
  assert.equal(login.status, 403, 'login pela borda sem cabeçalho também trava');
});

test('servidor real sem a trava: comportamento de hoje, X-Forwarded-For não bloqueia', async (t) => {
  const apiKey = 'chave-sem-trava-de-origem';
  const api = await startSandboxApi({ apiKey, password: 'senha-sem-trava-de-origem', env: { PRAXIS_ORIGIN_SECRET: undefined } });
  t.after(api.stop);
  const res = await fetch(api.base + '/api/tasks', { headers: { authorization: `Bearer ${apiKey}`, 'x-forwarded-for': '203.0.113.9' } });
  assert.equal(res.status, 200);
});
