import assert from 'node:assert/strict';
import test from 'node:test';
import { startSandboxApi } from './test-support/sandboxApi.mjs';

// O teste do sync sempre para antes de qualquer chamada ao provedor.
process.env.PIERRE_API_KEY = '';

test('ingestão Pluggy aceita só Midas declarado ou sessão do titular', async t => {
  const key = `finance-key-${Math.random().toString(36).slice(2)}`;
  const password = `finance-pass-${Math.random().toString(36).slice(2)}`;
  const api = await startSandboxApi({ apiKey: key, password, prefix: 'praxis-finance-actor-' });
  t.after(api.stop);
  const login = await fetch(`${api.base}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = (url, credential, body) => fetch(`${api.base}${url}`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...credential }, body: JSON.stringify(body),
  });
  const agent = actor => ({ authorization: `Bearer ${key}`, ...(actor ? { 'x-praxis-actor': actor } : {}) });
  const body = { source: 'pluggy', institutions: [], transactions: [] };
  const endpoint = '/api/finance/ingest/pluggy';
  assert.equal((await call(endpoint, agent(), body)).status, 403);
  assert.equal((await call(endpoint, agent('argos'), body)).status, 403);
  assert.equal((await call(endpoint, agent('midas'), body)).status, 200);
  assert.equal((await call(endpoint, { cookie }, body)).status, 200);
});

test('sync Pierre aceita só integração Pierre declarada ou sessão do titular', async t => {
  const key = `finance-key-${Math.random().toString(36).slice(2)}`;
  const password = `finance-pass-${Math.random().toString(36).slice(2)}`;
  const api = await startSandboxApi({ apiKey: key, password, prefix: 'praxis-finance-sync-' });
  t.after(api.stop);
  const login = await fetch(`${api.base}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = credential => fetch(`${api.base}/api/finance/sync`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...credential }, body: '{}',
  });
  const agent = actor => ({ authorization: `Bearer ${key}`, ...(actor ? { 'x-praxis-actor': actor } : {}) });
  assert.equal((await call(agent())).status, 403);
  assert.equal((await call(agent('midas'))).status, 403);
  assert.equal((await call(agent('pierre'))).status, 503);
  assert.equal((await call({ cookie })).status, 503);
});

test('chave de agente não apaga orçamentos com limites nulos em lote', async t => {
  const key = 'finance-budget-key';
  const password = 'finance-budget-pass';
  const api = await startSandboxApi({ apiKey: key, password, prefix: 'praxis-budget-key-' });
  t.after(api.stop);
  const login = await fetch(`${api.base}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }),
  });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const url = `${api.base}/api/finance/budgets`;
  const put = (body, headers) => fetch(url, { method: 'PUT', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const initial = [{ category: 'Lazer', monthly_limit: 100 }, { category: 'Transporte', monthly_limit: 200 }];
  assert.equal((await put(initial, { cookie })).status, 200);
  const removed = await put({ budgets: initial.map(({ category }) => ({ category, monthly_limit: null })) }, { authorization: `Bearer ${key}` });
  assert.equal(removed.status, 403);
  const current = await fetch(url, { headers: { cookie } });
  assert.deepEqual((await current.json()).map(({ category, monthly_limit }) => [category, monthly_limit]), [['Lazer', 100], ['Transporte', 200]]);
});

test('ingest sem listas explícitas não declara cobertura nem troca pendências', async t => {
  const key = 'finance-format-key';
  const api = await startSandboxApi({ apiKey: key, password: 'finance-format-pass', prefix: 'praxis-finance-format-' });
  t.after(api.stop);
  const endpoint = `${api.base}/api/finance/ingest/pluggy`;
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${key}`, 'x-praxis-actor': 'midas' };
  const institution = { institution: 'inter', updated_at: '2026-11-14T12:00:00Z', status: 'UPDATED' };
  const call = body => fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(body) });
  const pending = await call({ source: 'pluggy', institutions: [institution], pending_institutions: ['inter'] });
  assert.equal(pending.status, 200);
  assert.deepEqual((await pending.json()).pending.institutions, []);
  const statement = await call({ source: 'pluggy', institutions: [{ ...institution, statement: { from: '2026-11-01', to: '2026-11-14' } }] });
  assert.equal(statement.status, 200);
  assert.deepEqual((await statement.json()).applied[0].statement_accounts, []);
});

test('Midas pode enviar retrato parcial sem declarar cobertura nem substituir pendências', async t => {
  const key = 'finance-partial-midas-key';
  const api = await startSandboxApi({ apiKey: key, password: 'finance-partial-pass', prefix: 'praxis-finance-partial-' });
  t.after(api.stop);
  const institution = { institution: 'inter', updated_at: '2026-11-14T12:00:00Z', status: 'UPDATED',
    bank: { balance: 50, reserved: [] }, statement: { from: '2026-11-01', to: '2026-11-14' } };
  const response = await fetch(`${api.base}/api/finance/ingest/pluggy`, { method: 'POST', headers: {
    'content-type': 'application/json', authorization: `Bearer ${key}`, 'x-praxis-actor': 'midas',
  }, body: JSON.stringify({ source: 'pluggy', institutions: [institution], pending_institutions: ['inter'] }) });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.applied[0].statement_accounts, []);
  assert.deepEqual(body.pending.institutions, []);
});
