import test from 'node:test';
import assert from 'node:assert/strict';
import { pushFixture } from './test-support/pushStorage.mjs';
import { createPushService } from './services/push.js';
import { createReminderRunner, createPushClock } from './services/routine/pushClock.js';
import { deliveryId } from './storage/domains/push.js';

const date = '2026-12-05';
const config = { publicKey: 'teste' };
const input = { endpoint: 'https://push.example.invalid/inscricao', p256dh: 'ponto', auth: 'auth', device_label: 'Celular' };
const task = { id: 'a', title: 'Nome pessoal', date, time: '14:00', status: 'pending' };
const instant = () => new Date(date + 'T13:50:00-03:00');
const markId = deliveryId({ kind: 'task', item_id: 'a', local_date: date, item_time: '14:00' });
for (const kind of ['sqlite', 'firestore']) {
  const skip = kind === 'firestore' && !process.env.FIRESTORE_EMULATOR_HOST;
  test(kind + ': a reserva precede a rede; outra passada durante o envio e um reinício não repetem', { skip }, async t => {
    const { storage, as } = pushFixture(t, kind);
    await as('alice', async () => {
      let sends = 0;
      const another = () => createReminderRunner({ storage, push, now: instant })();
      const push = createPushService({ storage, config, now: instant, send: async () => {
        sends++;
        if (sends === 1) await another(); // Outro executor, com o primeiro envio ainda na rede.
        return { result: 'delivered' };
      } });
      await push.subscribe(input);
      await storage.tasks.create(task);
      await Promise.all([another(), another()]);
      await another();
      assert.equal(sends, 1, 'o mesmo lembrete só sai uma vez');
      assert.equal((await storage.pushDeliveries.get(markId)).result, 'delivered');
      await storage.tasks.patch(task.id, { time: '13:55' });
      await another();
      assert.equal(sends, 2, 'o novo horário tem a própria reserva');
    });
  });
  test(kind + ': o grupo repete só a recusa temporária no aparelho afetado, dentro da janela', { skip }, async t => {
    const { storage, as } = pushFixture(t, kind);
    await as('alice', async () => {
      let stamp = instant().getTime();
      const now = () => new Date(stamp);
      const received = [];
      const push = createPushService({ storage, config, now, send: async (_, dev, msg) => {
        received.push([dev.device_label, msg.title]);
        return dev.device_label === 'Celular' ? { result: 'retry', retryAfterMs: 120000 } : { result: 'delivered' };
      } });
      await push.subscribe(input);
      await push.subscribe({ ...input, endpoint: input.endpoint + '2', device_label: 'PC' });
      for (const id of ['a', 'b', 'c', 'd']) await storage.tasks.create({ ...task, id });
      const tick = createReminderRunner({ storage, push, now });
      await tick();
      assert.deepEqual(received.map(r => r[1]), ['4 coisas agora', '4 coisas agora']);
      stamp += 60000;
      await tick();
      assert.equal(received.length, 2);
      stamp += 60000;
      await tick();
      assert.deepEqual(received[2], ['Celular', '4 coisas agora']);
      stamp += 15 * 60000;
      await tick();
      assert.equal(received.length, 3);
    });
  });
  test(kind + ': um sucesso zera as falhas, a quinta seguida desativa e uma reinscrição reativa', { skip }, async t => {
    const { storage, as } = pushFixture(t, kind);
    await as('alice', async () => {
      let result = 'failed';
      const push = createPushService({ storage, config, now: instant, send: async () => ({ result }) });
      const { id } = await push.subscribe(input);
      const [dev] = await push.activeDevices();
      const send = () => push.deliver(dev, { tag: 'teste' });
      await send();
      result = 'delivered';
      await send();
      assert.equal((await storage.pushSubscriptions.get(id)).failure_count, 0);
      result = 'failed';
      for (let i = 0; i < 4; i++) await send();
      assert.equal((await push.activeDevices()).length, 1);
      await send();
      assert.equal((await push.activeDevices()).length, 0);
      assert.ok((await storage.pushSubscriptions.get(id)).disabled_at);
      await push.subscribe(input);
      result = 'gone';
      await send();
      assert.equal((await push.activeDevices()).length, 1, 'a resposta da inscrição antiga não apaga a nova');
    });
  });
}

test('o relógio aguarda a passada em curso ao parar e registra só totais e hosts', async () => {
  const lines = [];
  let release, owners = 0;
  const gate = new Promise(r => { release = r; });
  const clock = createPushClock({ forEachOwnerAsync: async (_, fn) => { owners++; await fn(); },
    runOwner: async () => { await gate; return { delivered: 2, failed: 1, hosts: ['push.example.invalid'] }; },
    log: line => lines.push(line) });
  clock.start();
  const same = clock.tick();
  const stopping = clock.stop();
  assert.equal(owners, 1);
  release();
  await Promise.all([same, stopping]);
  assert.equal(lines.length, 1);
  assert.equal(lines[0], '[push] entregues=2 falhas=1 serviços=push.example.invalid');
});
