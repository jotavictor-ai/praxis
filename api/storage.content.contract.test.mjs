import test from 'node:test';
import assert from 'node:assert/strict';
import { contentFixture } from './test-support/contentFixture.mjs';

for (const motor of ['sqlite', 'firestore']) {
  test(motor + ': card e histórico persistem juntos, filtram e respeitam a conta', {
    skip: motor === 'firestore' && !process.env.FIRESTORE_EMULATOR_HOST,
  }, async t => {
    const { storage, as } = contentFixture(t, motor);
    await as('titular', async () => {
      const hora = '2026-12-01T12:00:00.000Z';
      const card = { id: 'peca', title: 'Rotina de corrida', profile: 'jotav.fit', format: 'reels', origin: 'radar',
        stage: 'ideia', owner: 'iris', target_date: null, reference_url: null, script_url: null, script_text: null,
        produced_url: null, published_url: null, published_at: null, result: null, learning: null, ai_draft: null,
        revision: 0, created_at: hora, updated_at: hora };
      const evento = { id: 'inicio', card_id: card.id, kind: 'criado', actor: 'iris', from_stage: null,
        to_stage: 'ideia', comment: null, created_at: hora };
      const criar = () => storage.transaction(async tx => {
        await tx.contentCards.reserve();
        await tx.contentEvents.reserve();
        await tx.contentCards.create(card);
        await tx.contentEvents.create(evento);
      });
      await criar();
      assert.deepEqual(await storage.contentCards.get(card.id), card);
      assert.deepEqual(await storage.contentCards.list({ profile: 'jotav.fit', owner: 'iris', stage: 'ideia', format: 'reels' }), [card]);
      assert.deepEqual(await storage.contentCards.list({ profile: 'jotav.sg' }), []);
      assert.deepEqual(await storage.contentEvents.list({ card_id: card.id }), [evento]);
      assert.deepEqual(await as('visita', () => storage.contentCards.list()), []);
      assert.deepEqual(await as('visita', () => storage.contentEvents.list()), []);
      await assert.rejects(storage.transaction(async tx => {
        await tx.contentEvents.reserve();
        await tx.contentCards.patch(card.id, { revision: 1 });
        await tx.contentEvents.create(evento);
      }));
      assert.equal((await storage.contentCards.get(card.id)).revision, 0);
      assert.equal((await storage.contentEvents.list()).length, 1);
    });
  });
}
