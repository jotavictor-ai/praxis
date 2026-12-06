import test from 'node:test';
import assert from 'node:assert/strict';
import { pushFixture } from './test-support/pushStorage.mjs';
import { subscriptionId, deliveryId, DEFAULT_PUSH_ROW } from './storage/domains/push.js';

for (const kind of ['sqlite', 'firestore']) {
  test(kind + ': inscrições, reservas e preferências persistem por dono e respeitam rollback', {
    skip: kind === 'firestore' && !process.env.FIRESTORE_EMULATOR_HOST,
  }, async t => {
    const { storage, as } = pushFixture(t, kind);
    const endpoint = 'https://push.example.invalid/a';
    const row = { id: subscriptionId(endpoint), endpoint, p256dh: 'ponto', auth: 'autenticacao',
      device_label: 'Celular', generation: 'primeira', created_at: '2026-12-05T15:00:00Z',
      last_success_at: null, failure_count: 0, disabled_at: null };
    const event = { kind: 'task', item_id: 'a/b', local_date: '2026-12-05', item_time: '14:00' };
    const mark = { ...event, id: deliveryId(event), sent_at: row.created_at, result: 'reserved', devices_json: '{}' };
    await as('alice', async () => {
      await storage.pushSubscriptions.save(row);
      await storage.pushSubscriptions.save({ ...row, device_label: 'Outro nome' });
      assert.equal((await storage.pushSubscriptions.list()).length, 1);
      assert.equal((await storage.pushSubscriptions.get(row.id)).device_label, 'Outro nome');
      await assert.rejects(storage.pushSubscriptions.save({ ...row, id: 'outra' }));
      await storage.pushDeliveries.save(mark);
      assert.deepEqual(await storage.pushDeliveries.get(mark.id), mark);
      await assert.rejects(storage.pushDeliveries.save({ ...mark, item_id: 'outro' }));
      await storage.pushPreferences.save({ ...DEFAULT_PUSH_ROW, lead_minutes: 15 });
      await assert.rejects(storage.transaction(async tx => {
        await tx.pushSubscriptions.remove(row.id);
        throw new Error('desfazer');
      }), /desfazer/);
      assert.ok(await storage.pushSubscriptions.get(row.id));
    });
    await as('bia', async () => {
      assert.deepEqual(await storage.pushSubscriptions.list(), []);
      assert.equal(await storage.pushPreferences.get(), null);
      assert.equal(await storage.pushDeliveries.get(mark.id), null);
      await storage.pushSubscriptions.save(row);
      await storage.pushSubscriptions.remove(row.id);
      assert.deepEqual(await storage.pushSubscriptions.list(), []);
    });
    await as('alice', async () => {
      assert.equal((await storage.pushSubscriptions.list()).length, 1);
      assert.equal((await storage.pushPreferences.get()).lead_minutes, 15);
    });
  });
}
