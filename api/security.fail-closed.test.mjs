/**
 * B2 (FROZEN 3 e 12.2): auth desligada nunca abre os dados. Só abre com PRAXIS_WEB_AUTH=0,
 * PRAXIS_DEV_OPEN_AUTH=1 e PRAXIS_ENV_ONLY=1, pedido do próprio aparelho e sem nenhum cabeçalho de
 * repasse (X-Forwarded-For, X-Forwarded-Host, X-Vercel-Forwarded-For). Fora disso: 503 auth_unavailable.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createApiAuthMiddleware, LEGACY_OWNER } from './praxisAuth.js';
import { startSandboxApi } from './test-support/sandboxApi.mjs';

const OPEN = { PRAXIS_WEB_AUTH: '0', PRAXIS_DEV_OPEN_AUTH: '1', PRAXIS_ENV_ONLY: '1', FORJA_AUTH_REQUIRED: undefined, NODE_ENV: undefined };

function withEnv(t, values) {
  for (const [name, value] of Object.entries(values)) {
    const previous = process.env[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
}

function run({ headers = {}, remoteAddress = '127.0.0.1', path = '/api/tasks' } = {}) {
  let status = null;
  let body = null;
  let owner = null;
  let opened = false;
  const req = { path, headers, socket: { remoteAddress } };
  const res = { locals: {}, status(code) { status = code; return this; }, json(payload) { body = payload; return this; }, setHeader() {} };
  createApiAuthMiddleware({ db: null, apiKey: '' })(req, res, () => { opened = true; owner = req.praxisOwner; });
  return { status, body, opened, owner };
}

test('com tudo presente e pedido local direto, a API abre no escopo do titular', (t) => {
  withEnv(t, OPEN);
  const result = run();
  assert.equal(result.opened, true);
  assert.equal(result.owner, LEGACY_OWNER);
});

test('cada condição ausente fecha a API com 503 auth_unavailable', (t) => {
  for (const missing of ['PRAXIS_DEV_OPEN_AUTH', 'PRAXIS_ENV_ONLY']) {
    withEnv(t, { ...OPEN, [missing]: undefined });
    const result = run();
    assert.equal(result.opened, false, missing);
    assert.equal(result.status, 503, missing);
    assert.equal(result.body?.code, 'auth_unavailable', missing);
  }
  withEnv(t, { ...OPEN, PRAXIS_DEV_OPEN_AUTH: 'true' });
  assert.equal(run().status, 503, 'só o valor 1 abre');
});

test('com tudo presente, qualquer cabeçalho de repasse ou socket de fora fecha a API', (t) => {
  withEnv(t, OPEN);
  for (const header of ['x-forwarded-for', 'x-forwarded-host', 'x-vercel-forwarded-for']) {
    const result = run({ headers: { [header]: '203.0.113.7' } });
    assert.equal(result.opened, false, header);
    assert.equal(result.status, 503, header);
    assert.equal(result.body?.code, 'auth_unavailable', header);
  }
  assert.equal(run({ remoteAddress: '203.0.113.7' }).status, 503);
});

test('servidor real: PRAXIS_WEB_AUTH=0 sem PRAXIS_DEV_OPEN_AUTH responde 503 em /api/tasks e em /api/auth/me', async (t) => {
  const api = await startSandboxApi({ apiKey: 'chave-fechada-teste', password: 'senha-fechada-teste', env: { PRAXIS_WEB_AUTH: '0', PRAXIS_DEV_OPEN_AUTH: undefined } });
  t.after(api.stop);
  for (const route of ['/api/tasks', '/api/auth/me']) {
    const response = await fetch(api.base + route);
    assert.equal(response.status, 503, route);
    assert.equal((await response.json()).code, 'auth_unavailable', route);
  }
});

test('servidor real: com as três chaves e pedido local sem repasse, /api/tasks abre; com X-Forwarded-For, fecha', async (t) => {
  const api = await startSandboxApi({
    apiKey: 'chave-aberta-teste', password: 'senha-aberta-teste',
    env: { PRAXIS_WEB_AUTH: '0', PRAXIS_DEV_OPEN_AUTH: '1', PRAXIS_ENV_ONLY: '1' },
  });
  t.after(api.stop);
  assert.equal((await fetch(api.base + '/api/tasks')).status, 200);
  const forwarded = await fetch(api.base + '/api/tasks', { headers: { 'x-forwarded-for': '198.51.100.2' } });
  assert.equal(forwarded.status, 503);
  assert.equal((await forwarded.json()).code, 'auth_unavailable');
});
