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
