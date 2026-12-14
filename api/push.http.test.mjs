import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import http from 'node:http';
import express from 'express';
import { createTestDb } from './test-support/helpers.mjs';
import { pushFixture } from './test-support/pushStorage.mjs';
import { disposableVapidEnv, receiver } from './test-support/webPush.mjs';
import { createApiAuthMiddleware, createSession, createUser, initAuthSchema } from './praxisAuth.js';
import { readVapidConfig } from './lib/webPush.js';
import { createPushRouter } from './routes/push.js';
import { createPushService } from './services/push.js';
import { acceptTermsInDb } from './test-support/terms.mjs';

async function api(t, fixture, push) {
  const control = createTestDb();
  initAuthSchema(control);
  function login(username) {
    const user = createUser(control, { username, password: 'senha-para-o-teste' });
    acceptTermsInDb(control, user.id); // conta de createUser nasce sem o aceite (FROZEN 12.10)
    let cookie;
    createSession(control, user.id, { setHeader: (_, value) => { cookie = value.split(';')[0]; } }, { secureCookie: false });
    return cookie;
  }
  const alice = login('alice'), bia = login('bia');
  const app = express();
  app.use(express.json());
  app.use(createApiAuthMiddleware({ db: control, runAs: fixture.as }));
  app.use('/api/push', createPushRouter(push));
  const dir = mkdtempSync(path.join(tmpdir(), 'praxis-push-'));
  const socketPath = path.join(dir, 'api.sock');
  const server = app.listen(socketPath);
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    control.close();
    rmSync(dir, { recursive: true, force: true });
  });
  function call(cookie, method, route, body, headers = {}) {
    return new Promise((resolve, reject) => {
      const data = body === undefined ? undefined : JSON.stringify(body);
      const req = http.request({ socketPath, method, path: '/api/push' + route,
        headers: { 'content-type': 'application/json', 'content-length': data ? Buffer.byteLength(data) : 0,
          ...(cookie ? { cookie } : {}), ...headers } }, async res => {
        const chunks = [];
        for await (const chunk of res) chunks.push(chunk);
        resolve({ status: res.statusCode, body: chunks.length ? JSON.parse(Buffer.concat(chunks)) : null, headers: res.headers });
      });
      req.on('error', reject);
      req.end(data);
    });
  }
  return { alice, bia, call };
}

const routes = [['GET', '/status'], ['GET', '/public-key'], ['POST', '/subscriptions'],
  ['DELETE', '/subscriptions'], ['PUT', '/preferences'], ['POST', '/test']];

for (const kind of ['sqlite', 'firestore']) {
  const skip = kind === 'firestore' && !process.env.FIRESTORE_EMULATOR_HOST;
  test(kind + ': as seis rotas exigem sessão e respondem 503 se o push estiver desligado', { skip }, async t => {
    const f = pushFixture(t, kind);
    const { alice, call } = await api(t, f, createPushService({ storage: f.storage, config: null }));
    for (const [method, route] of routes) {
      assert.equal((await call(null, method, route)).status, 401);
      const off = await call(alice, method, route);
      assert.equal(off.status, 503);
      assert.match(off.body.error, /notifica/i);
    }
  });

  test(kind + ': HTTP isola donos, valida a inscrição e faz atualizações parciais de preferências', { skip }, async t => {
    const f = pushFixture(t, kind);
    const config = readVapidConfig(disposableVapidEnv());
    let stamp = Date.UTC(2026, 11, 5, 17), result = 'delivered';
    const sent = [];
    const push = createPushService({ storage: f.storage, config, now: () => new Date(stamp),
      send: async (_, device) => { sent.push(device.id); return { result }; } });
    const { alice, bia, call } = await api(t, f, push);
    assert.ok((await call(alice, 'GET', '/public-key')).body.publicKey === config.publicKey);
    const { endpoint, p256dh, auth } = receiver('https://web.push.apple.com/Qa').subscription;
    const sub = { endpoint, keys: { p256dh, auth } };
    const status = cookie => call(cookie, 'GET', '/status', undefined, { 'x-praxis-push-endpoint': endpoint });
    for (const bad of [null, { ...sub, endpoint: 'http://127.0.0.1/' }, { ...sub, endpoint: 'https://127.0.0.1/' },
      { ...sub, endpoint: endpoint + 'x'.repeat(4096) }, { ...sub, keys: { p256dh: 'x', auth } },
      { ...sub, keys: { p256dh, auth: null } }, { ...sub, keys: { p256dh: Buffer.alloc(65).toString('base64url'), auth } }]) {
      assert.equal((await call(alice, 'POST', '/subscriptions', bad ?? {})).status, 400);
    }
    const defaults = (await status(alice)).body.preferences;
    assert.deepEqual(defaults, { tasks_enabled: true, lead_minutes: 10, habits_enabled: true, closing_enabled: false,
      closing_time: '20:30', quiet_start: '22:00', quiet_end: '07:00' });
    const patch = (cookie, body) => call(cookie, 'PUT', '/preferences', body);
    assert.equal((await patch(alice, { lead_minutes: 5, closing_enabled: true })).body.lead_minutes, 5);
    assert.deepEqual((await patch(alice, { quiet_end: '08:00' })).body, {
      ...defaults, lead_minutes: 5, closing_enabled: true, quiet_end: '08:00',
    });
    for (const bad of [{ tasks_enabled: 1 }, { habits_enabled: null }, { closing_enabled: 'true' },
      { lead_minutes: 4 }, { closing_time: '9:99' }, { quiet_start: '24:00' }, { quiet_end: null }, { dono: 'bia' }]) {
      assert.equal((await patch(alice, bad)).status, 400);
    }
    assert.deepEqual((await status(bia)).body.preferences, defaults);
    const add = cookie => call(cookie, 'POST', '/subscriptions', sub, { 'user-agent': 'iPhone de teste' });
    assert.equal((await add(alice)).status, 200);
    assert.equal((await add(alice)).status, 200);
    assert.equal((await status(alice)).body.activeDevices, 1);
    assert.equal((await status(alice)).body.subscribed, true);
    assert.equal((await status(bia)).body.subscribed, false);
    assert.equal((await add(bia)).status, 200);
    assert.equal((await call(bia, 'DELETE', '/subscriptions', { endpoint })).status, 204);
    assert.equal((await status(alice)).body.subscribed, true);
    const attempt = cookie => call(cookie, 'POST', '/test');
    const responses = await Promise.all([attempt(alice), attempt(alice)]);
    assert.deepEqual(responses.map(r => r.status).sort(), [200, 429]);
    assert.deepEqual(responses.find(r => r.status === 200).body, { delivered: 1, failed: 0 });
    assert.deepEqual((await attempt(bia)).body, { delivered: 0, failed: 0 });
    assert.equal(sent.length, 1);
    stamp += 29999;
    assert.equal((await attempt(alice)).status, 429);
    stamp++;
    result = 'gone';
    assert.deepEqual((await attempt(alice)).body, { delivered: 0, failed: 1 });
    assert.equal((await status(alice)).body.activeDevices, 0);
    assert.equal((await status(alice)).body.subscribed, false);
  });
}
