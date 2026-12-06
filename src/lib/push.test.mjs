import test from 'node:test';
import assert from 'node:assert/strict';
import { deviceCapabilities, deviceState, enablePush, disablePush, currentSubscription } from './push.js';

const ready = { secure: true, serviceWorker: {}, PushManager: {}, Notification: { permission: 'default' }, userAgent: 'Android' };
test('estado local distingue permissão, inscrição confirmada, suporte e iOS instalado', () => {
  const state = (overrides, subscribed = false) => deviceState(deviceCapabilities({ ...ready, ...overrides }), subscribed);
  assert.equal(state({}), 'ready');
  assert.equal(state({ Notification: { permission: 'granted' } }), 'ready');
  assert.equal(state({ Notification: { permission: 'granted' } }, true), 'active');
  assert.equal(state({ Notification: { permission: 'denied' } }, true), 'blocked');
  assert.equal(state({ PushManager: null }), 'unsupported');
  assert.equal(state({ secure: false }), 'unsupported');
  assert.equal(state({ userAgent: 'iPhone', Notification: null }), 'install');
  assert.equal(state({ userAgent: 'Macintosh', maxTouchPoints: 5 }), 'install');
  assert.equal(state({ userAgent: 'iPhone', standalone: true }), 'ready');
  assert.equal(state({ userAgent: 'iPhone', standalone: true, PushManager: null }), 'unsupported');
});

test('consultar usa só o registro existente; a permissão é pedida no gesto e a ativação reutiliza a inscrição', async () => {
  const calls = [];
  const sub = { endpoint: 'endereco-de-teste', toJSON: () => ({ endpoint: 'endereco-de-teste', keys: {} }),
    unsubscribe: async () => { calls.push('desinscrever'); return true; } };
  let current = null;
  const registration = { pushManager: { getSubscription: async () => current,
    subscribe: async opts => { assert.equal(opts.userVisibleOnly, true); assert.equal(opts.applicationServerKey.length, 65);
      calls.push('inscrever'); current = sub; return sub; } } };
  const serviceWorker = { getRegistration: async () => registration, ready: Promise.resolve(registration),
    register: async url => { assert.equal(url, '/sw.js'); calls.push('registrar'); return registration; } };
  const env = { ...ready, serviceWorker, Notification: { permission: 'default', requestPermission: async () => {
    calls.push('permissao'); return 'granted';
  } } };
  const api = { publicKey: async () => { calls.push('chave'); return { publicKey: Buffer.alloc(65).toString('base64url') }; },
    subscribe: async body => { assert.deepEqual(body, sub.toJSON()); calls.push('gravar'); },
    unsubscribe: async endpoint => { assert.equal(endpoint, sub.endpoint); calls.push('apagar'); } };
  assert.equal(await currentSubscription(env), null);
  assert.deepEqual(calls, []);
  const activation = enablePush(api, env);
  assert.deepEqual(calls, ['permissao']);
  await activation;
  assert.deepEqual(calls, ['permissao', 'chave', 'registrar', 'inscrever', 'gravar']);
  env.Notification.permission = 'granted';
  await enablePush(api, env);
  assert.equal(calls.filter(c => c === 'inscrever').length, 1);
  await disablePush(api, env);
  assert.deepEqual(calls.slice(-2), ['apagar', 'desinscrever']);
});

test('permissão recusada encerra a ativação antes de registrar ou inscrever', async () => {
  await assert.rejects(enablePush({}, { ...ready, Notification: { permission: 'default', requestPermission: async () => 'denied' } }), /permissão/i);
});
