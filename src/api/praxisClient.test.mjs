import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'vite';

test('cliente só usa cópia local quando a rede falha, nunca em 500, 502 ou 503', async t => {
  const storage = new Map();
  const originalFetch = globalThis.fetch;
  const originalStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key),
    key: index => [...storage.keys()][index] ?? null,
    get length() { return storage.size; },
  };
  const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
  t.after(async () => {
    globalThis.fetch = originalFetch;
    globalThis.localStorage = originalStorage;
    await vite.close();
  });
  const scope = await vite.ssrLoadModule('/src/lib/accountScope.js');
  scope.adoptAccount('conta-teste');
  scope.writeOfflineEntry('/api/tasks', [{ id: 'copia' }], 'conta-teste');
  const { praxisApi, getStaleState } = await vite.ssrLoadModule('/src/api/praxisClient.js');
  for (const status of [500, 502, 503]) {
    globalThis.fetch = async () => new Response(JSON.stringify({ error: `falha ${status}` }), {
      status, headers: { 'content-type': 'application/json', 'x-praxis-account': 'conta-teste' },
    });
    await assert.rejects(praxisApi.tasks.list(), error => error.status === status && error.kind === 'server');
    assert.equal(getStaleState().stale, false);
  }
  globalThis.fetch = async () => { throw new TypeError('rede caiu'); };
  const copy = await praxisApi.tasks.list();
  assert.deepEqual([...copy], [{ id: 'copia' }]);
  assert.equal(copy.__stale, true);
  assert.equal(getStaleState().stale, true);
});

test('falha 503 sinaliza servidor e só mostra cópia após escolha explícita', async t => {
  const storage = new Map();
  const originalFetch = globalThis.fetch;
  const originalStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key),
    key: index => [...storage.keys()][index] ?? null,
    get length() { return storage.size; },
  };
  const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
  t.after(async () => {
    globalThis.fetch = originalFetch;
    globalThis.localStorage = originalStorage;
    await vite.close();
  });
  const scope = await vite.ssrLoadModule('/src/lib/accountScope.js');
  scope.adoptAccount('conta-teste');
  scope.writeOfflineEntry('/api/tasks', [{ id: 'copia' }], 'conta-teste');
  const { praxisApi, getStaleState, showServerCopy } = await vite.ssrLoadModule('/src/api/praxisClient.js');
  globalThis.fetch = async () => new Response(JSON.stringify({ error: 'servidor falhou' }), {
    status: 503, headers: { 'content-type': 'application/json', 'x-praxis-account': 'conta-teste' },
  });
  await assert.rejects(praxisApi.tasks.list(), error => error.status === 503 && error.kind === 'server');
  assert.equal(getStaleState().serverError, true);
  assert.equal(getStaleState().stale, false);
  showServerCopy();
  const copy = await praxisApi.tasks.list();
  assert.equal(copy.__stale, true);
  assert.equal(getStaleState().serverError, true);
});
