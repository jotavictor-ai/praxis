import assert from 'node:assert/strict';
import test from 'node:test';
import { crmHttp } from './test-support/crmHttp.mjs';
import { createDispatchRunner } from './services/crm/dispatchQueue.js';

for (const resolution of ['sent', 'not_sent']) {
  test(`só titular reconcilia envio incerto como ${resolution}`, async t => {
    let time = Date.parse('2026-12-07T11:00:00Z');
    let attempts = 0;
    const now = () => new Date(time);
    const channel = { mode: 'real', check: () => {}, send: async () => {
      attempts++;
      return attempts === 1 ? { status: 'repetir', code: 'http_503' } : { status: 'enviado', code: 'http_200', external_id: 'recibo-teste' };
    } };
    const api = await crmHttp('sqlite', t, { now, channel });
    const { call, agent, storage, as } = api;
    const runner = createDispatchRunner({ storage, now, channel, random: () => 0 });
    const run = () => as('legacy', runner);
    const account = await call('POST', '/accounts', { name: 'Conta de teste', in_portfolio: 1 }, undefined, 201);
    await call('POST', `/accounts/${account.id}/contacts`, { phone: '+5511900000000' }, undefined, 201);
    const campaign = await call('POST', '/campaigns', { name: 'Teste', audience: ['carteira'], mode: 'real', template: 'Teste.' }, undefined, 201);
    const preview = await call('POST', '/campaigns/preview', { id: campaign.id, revision: campaign.revision });
    await call('POST', `/campaigns/${campaign.id}/enqueue`, { revision: campaign.revision, preview_token: preview.preview_token });
    await run();
    const before = await call('GET', `/campaigns/${campaign.id}`);
    assert.equal(before.status, 'incerta');
    const path = `/campaigns/${campaign.id}/items/${before.items[0].id}/reconcile`;
    const body = { revision: before.revision, resolution, note: 'Conferido no canal de teste' };
    await call('POST', path, body, agent('ana'), 403);
    await call('POST', path, { ...body, note: '' }, undefined, 400);
    assert.equal((await call('GET', `/campaigns/${campaign.id}`)).items[0].status, 'incerto');
    const resolved = await call('POST', path, body);
    const item = resolved.items[0];
    assert.equal(item.attempts, 1);
    if (resolution === 'sent') {
      assert.equal(item.status, 'enviado');
      assert.equal(resolved.status, 'concluida');
      time += 300_000;
      await run();
      assert.equal(attempts, 1);
    } else {
      assert.equal(item.status, 'pendente');
      assert.equal(resolved.status, 'na_fila');
      time += 2_000;
      await run();
      assert.equal(attempts, 2);
      assert.equal((await call('GET', `/campaigns/${campaign.id}`)).items[0].status, 'enviado');
    }
    const accountAfter = await call('GET', `/accounts/${account.id}`);
    assert.ok(accountAfter.timeline.some(event => event.summary.includes('Conferido no canal de teste')));
    await call('POST', path, body, undefined, 409);
  });
}
