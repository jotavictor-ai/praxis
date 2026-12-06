import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { encryptPushMessage, readVapidConfig, sendWebPush } from './webPush.js';
import { decryptRecord, disposableVapidEnv, receiver, verifyAuthorization } from '../test-support/webPush.mjs';
import { pushFixture } from '../test-support/pushStorage.mjs';
import { createPushService } from '../services/push.js';

test('RFC 8291, Apêndice A: cabeçalho e registro completos, byte a byte', () => {
  const actual = encryptPushMessage(Buffer.from('When I grow up, I want to be a watermelon'), {
    p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  }, {
    salt: Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url'),
    privateKey: Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url'),
  });
  const expected = Buffer.from(
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml'
    + 'mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT'
    + 'pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN', 'base64url');
  assert.deepEqual(actual, expected);
});

test('VAPID só liga com o par correspondente, no formato canônico, e contato por e-mail', () => {
  const env = disposableVapidEnv();
  assert.ok(readVapidConfig(env));
  for (const patch of [{ PRAXIS_VAPID_PUBLIC_KEY: '' }, { PRAXIS_VAPID_PRIVATE_KEY: 'abc' },
    { PRAXIS_VAPID_PRIVATE_KEY: disposableVapidEnv().PRAXIS_VAPID_PRIVATE_KEY },
    { PRAXIS_VAPID_SUBJECT: 'https://example.invalid' }, { PRAXIS_VAPID_SUBJECT: 'mailto:' },
    { PRAXIS_VAPID_PUBLIC_KEY: env.PRAXIS_VAPID_PUBLIC_KEY + '=' }]) {
    assert.equal(readVapidConfig({ ...env, ...patch }), null);
  }
});

test('serviço falso confere VAPID, decifra o JSON e responde 410 quando a inscrição expira', async (t) => {
  const origin = 'http://127.0.0.1:18999';
  const device = receiver(origin + '/inscricao-de-teste');
  const env = disposableVapidEnv();
  const payload = { title: 'Praxis', body: 'Os lembretes chegaram.', tag: 'teste', url: '/configuracoes' };
  let expired = false;
  const received = [];
  const server = createServer(async (req, res) => {
    try {
      assert.equal(req.method, 'POST');
      assert.equal(req.url, '/inscricao-de-teste');
      verifyAuthorization(req.headers.authorization, env, origin);
      assert.equal(req.headers['content-encoding'], 'aes128gcm');
      assert.equal(req.headers.urgency, 'normal');
      assert.equal(req.headers.ttl, '60');
      assert.equal(req.headers.topic, 'teste');
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      received.push(decryptRecord(Buffer.concat(chunks), device));
      res.writeHead(expired ? 410 : 201).end();
    } catch (error) {
      received.push(error.message);
      res.writeHead(400).end();
    }
  });
  server.listen(18999, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const { storage, as } = pushFixture(t, 'sqlite');
  const push = createPushService({ storage, config: readVapidConfig(env) });
  await as('alice', async () => {
    const { id } = await push.subscribe({ ...device.subscription, device_label: 'Teste local' });
    const [row] = await push.activeDevices();
    assert.equal((await push.deliver(row, payload)).result, 'delivered');
    assert.ok((await storage.pushSubscriptions.get(id)).last_success_at);
    expired = true;
    assert.equal((await push.deliver(row, payload)).result, 'gone');
    assert.equal(await storage.pushSubscriptions.get(id), null);
  });
  assert.deepEqual(received, [payload, payload]);
});

test('classifica a resposta, respeita o limite em bytes e envia com prazo e sem redirecionamento', async () => {
  const config = readVapidConfig(disposableVapidEnv());
  const { subscription } = receiver('https://push.example.invalid/teste');
  let calls = 0;
  for (const [status, result] of [[201, 'delivered'], [202, 'delivered'], [200, 'failed'], [404, 'gone'],
    [410, 'gone'], [413, 'too_large'], [429, 'retry'], [503, 'retry'], [301, 'failed'], [403, 'failed']]) {
    const send = payload => sendWebPush(config, subscription, payload, { fetchImpl: async (_, init) => {
      calls++;
      assert.ok(init.signal instanceof AbortSignal);
      assert.equal(init.redirect, 'manual');
      assert.equal(Object.hasOwn(init.headers, 'Topic'), false);
      return new Response(null, { status, headers: { 'Retry-After': '90' } });
    } });
    const response = await send({ body: 'é' });
    assert.equal(response.result, result);
    if (result === 'retry') assert.equal(response.retryAfterMs, 90000);
    const before = calls;
    assert.equal((await send({ body: 'é'.repeat(1536) })).result, 'too_large');
    assert.equal(calls, before);
  }
});
