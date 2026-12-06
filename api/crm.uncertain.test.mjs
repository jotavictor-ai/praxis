import assert from 'node:assert/strict';
import test from 'node:test';
import { crmFixture } from './test-support/crmFixture.mjs';
import { newAccount, newContact } from './services/crm/fields.js';
import { createCampaignService } from './services/crm/campaigns.js';
import { createDispatchRunner } from './services/crm/dispatchQueue.js';
import { crmReads } from './services/crm/read.js';
import { createDispatchHealth } from './services/crm/dispatchHealth.js';

for (const [cause, answer] of [
  ['timeout', { status: 'repetir', code: 'canal_sem_resposta' }],
  ['503', { status: 'repetir', code: 'http_503' }],
  ['4xx', { status: 'falhou', code: 'http_400' }],
]) {
  test(`canal falso real com ${cause} preserva resultado sem reenvio indevido`, async t => {
    const fixture = crmFixture('sqlite');
    t.after(fixture.close);
    let time = Date.parse('2026-12-07T11:00:00Z');
    let calls = 0;
    const now = () => new Date(time);
    const channel = { mode: 'real', check: () => {}, send: async () => { calls++; return answer; } };
    const options = { storage: fixture.storage, now, channel, random: () => 0 };
    const campaigns = createCampaignService(options);
    const run = createDispatchRunner(options);
    await fixture.as('titular', async () => {
      const at = now().toISOString();
      const account = await fixture.storage.crmAccounts.create(newAccount({ name: 'Conta de teste', in_portfolio: 1 }, at));
      await fixture.storage.crmContacts.create(newContact(account.id, { phone: '+5511900000000' }, at));
      const campaign = await campaigns.create({ name: 'Conferência', audience: ['carteira'], mode: 'real', template: 'Teste.' }, 'joao');
      const preview = await campaigns.previewFull(campaign.id);
      await campaigns.enqueue(campaign.id, { revision: campaign.revision, preview_hash: preview.preview_hash });
      await run();
      for (let tick = 0; tick < 5; tick++) { time += 60_000; await run(); }
      const detail = await campaigns.get(campaign.id);
      assert.equal(calls, 1);
      assert.equal(detail.items[0].attempts, 1);
      assert.equal(detail.items[0].next_attempt_at, null);
      if (cause === '4xx') {
        assert.equal(detail.status, 'concluida');
        assert.equal(detail.items[0].status, 'falhou');
        assert.equal(detail.items[0].result_code, 'http_400');
      } else {
        assert.equal(detail.status, 'incerta');
        assert.equal(detail.counts.incerto, 1);
        assert.equal(detail.items[0].status, 'incerto');
        assert.equal(detail.items[0].result_code, 'resultado_incerto');
        const health = await createDispatchHealth(options)();
        assert.equal(health.counts.incerto,1);
        assert.deepEqual(health.failure_rate_24h,{failed:1,total:1,rate:1});
        const history = await crmReads(fixture.storage, now).get(account.id);
        assert.equal(history.dispatches[0].status, 'incerto');
      }
    });
  });
}
