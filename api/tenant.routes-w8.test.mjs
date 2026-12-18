import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import { createUser } from './praxisAuth.js';
import { startSandboxApi } from './test-support/sandboxApi.mjs';
import { acceptTermsOver } from './test-support/terms.mjs';

test('orçamento, CRM e capturas mantêm a conta da sessão em cada rota', async t => {
  const passwordA = 'senha-local-titular-w8';
  const passwordB = 'senha-local-outra-w8';
  const api = await startSandboxApi({ apiKey: 'chave-local-w8', password: passwordA, prefix: 'praxis-rotas-contas-w8-' });
  t.after(api.stop);
  const control = new Database(path.join(api.apiDir, 'praxis.db'));
  try { createUser(control, { username: 'outra.w8', password: passwordB }); } finally { control.close(); }

  async function call(method, route, cookie, body, headers = {}) {
    const response = await fetch(api.base + route, {
      method,
      headers: { ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, json: await response.json(), account: response.headers.get('x-praxis-account'),
      cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  const loginA = await call('POST', '/api/auth/login', null, { password: passwordA });
  const loginB = await call('POST', '/api/auth/login', null, { username: 'outra.w8', password: passwordB });
  assert.equal(loginA.status, 200);
  assert.equal(loginB.status, 200);
  const A = loginA.cookie;
  const B = loginB.cookie;
  // Conta criada por createUser nasce sem o aceite dos termos (FROZEN 12.10): aceita pela rota real.
  await acceptTermsOver(api.base, B);

  await t.test('dinheiro: a mesma categoria de orçamento guarda valores separados', async () => {
    assert.equal((await call('PUT', '/api/finance/budgets', A, { category: 'Lazer', monthly_limit: 111 })).status, 200);
    assert.deepEqual((await call('GET', '/api/finance/budgets', B)).json, []);
    assert.equal((await call('PUT', '/api/finance/budgets', B, { category: 'Lazer', monthly_limit: 222 })).status, 200);
    assert.equal((await call('GET', '/api/finance/budgets', A)).json[0].monthly_limit, 111);
    assert.equal((await call('GET', '/api/finance/budgets', B)).json[0].monthly_limit, 222);
  });

  await t.test('dados: CRM da RCA só existe na conta legacy (outra conta recebe 404)', async () => {
    const made = await call('POST', '/api/crm/accounts', A, { name: 'Carteira privada A' });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    const id = made.json.id;
    assert.equal((await call('GET', `/api/crm/accounts/${id}`, B)).status, 404);
    assert.equal((await call('GET', '/api/crm/accounts', B)).status, 404);
    assert.equal((await call('PATCH', `/api/crm/accounts/${id}`, B, { revision: made.json.revision, name: 'Alterada por B' })).status, 404);
    assert.equal((await call('GET', `/api/crm/accounts/${id}`, A)).json.name, 'Carteira privada A');
  });

  await t.test('autorização: cabeçalho de conta não troca o dono da captura de texto', async () => {
    const sent = await call('POST', '/api/captures/text', B, { text: 'registro privado de B' },
      { 'x-praxis-account': loginA.json.user.id });
    assert.equal(sent.status, 201);
    assert.equal(sent.account, loginB.json.user.id);
    const own = await call('GET', '/api/captures?status=transcribed,parsed,failed,pending', B);
    const foreign = await call('GET', '/api/captures?status=transcribed,parsed,failed,pending', A);
    assert.ok(JSON.stringify(own.json).includes('registro privado de B'));
    assert.equal(JSON.stringify(foreign.json).includes('registro privado de B'), false);
  });
});
