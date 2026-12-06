import test from 'node:test';
import assert from 'node:assert/strict';
import { crmFixture } from './test-support/crmFixture.mjs';
import { newAccount, newContact } from './services/crm/fields.js';
import { createCampaignService } from './services/crm/campaigns.js';
import { createDispatchRunner } from './services/crm/dispatchQueue.js';
import { createChannel } from './services/crm/dispatchChannel.js';

test('zero envio real: campanha inteira no modo padrão não abre rede nem aciona o adaptador real', async t => {
  const db = crmFixture('sqlite');
  t.after(() => db.close());
  const network = t.mock.method(globalThis,'fetch',() => { throw new Error('Tentativa de rede na simulação'); });
  const real = t.mock.fn(() => { throw new Error('Adaptador real acionado'); });
  const channel = createChannel({env:{},sendReal:real});
  let time = Date.parse('2026-12-07T11:00:00Z');
  const now = () => new Date(time);
  const opts = {storage:db.storage,now,random:() => 0.5,channel};
  const campaigns = createCampaignService(opts), run = createDispatchRunner(opts);
  await db.as('titular',async () => {
    for (let i = 1; i <= 3; i++) {
      const at = now().toISOString();
      const a = await db.storage.crmAccounts.create(newAccount({name:'Conta '+i,in_portfolio:1},at));
      await db.storage.crmContacts.create(newContact(a.id,{phone:'+55'+'11'+'9'+String(i).padStart(8,'0')},at));
    }
    const c = await campaigns.create({name:'Conferência',audience:['carteira'],template:'Olá, {nome}.'},'joao');
    const preview = await campaigns.preview({id:c.id,revision:c.revision});
    await campaigns.enqueue(c.id,{revision:c.revision,preview_token:preview.preview_token});
    for (let i = 0; i < 3; i++) {
      await Promise.all([run(),run()]);
      time += 1500;
    }
    const result = await campaigns.get(c.id);
    assert.equal(result.status,'concluida');
    assert.equal(result.counts.simulado,3);
    assert.equal(result.sent_today,3);
    assert.ok(result.items.every(i => i.attempts === 1 && i.sent_at && i.rendered_text));
    assert.equal(real.mock.callCount(),0);
    assert.equal(network.mock.callCount(),0);
  });
});

for (const kind of ['sqlite','firestore']) {
  test(kind+': retoma reserva vencida, ignora outra reserva ativa e limita retentativas a três', {
    skip:kind === 'firestore' && !process.env.FIRESTORE_EMULATOR_HOST,
  },async t => {
    const db = crmFixture(kind); t.after(db.close);
    let time = Date.parse('2026-12-07T11:00:00Z'), failures = false, calls = 0;
    const channel = {mode:'simulado',check:() => {},send:async () => {
      calls++;
      return failures ? {status:'repetir',code:'http_503'} : {status:'simulado',code:'simulacao_local'};
    }};
    const now = () => new Date(time), opts = {storage:db.storage,now,channel,random:() => 0};
    const service = createCampaignService(opts), run = createDispatchRunner(opts);
    await db.as('titular',async () => {
      const at = now().toISOString();
      const a = await db.storage.crmAccounts.create(newAccount({name:'Conta de teste',in_portfolio:1},at));
      await db.storage.crmContacts.create(newContact(a.id,{phone:'+55'+'11'+'9'+'0'.repeat(8)},at));
      async function queued() {
        const c = await service.create({name:'Teste',audience:['carteira'],template:'Teste.'},'joao');
        const r = await service.preview({id:c.id,revision:c.revision});
        await service.enqueue(c.id,{revision:c.revision,preview_token:r.preview_token});
        return service.get(c.id);
      }
      const first = await queued(), item = first.items[0];
      await db.storage.crmCampaignItems.patch(item.id,{status:'enviando',attempts:1,send_slot:'canal',next_attempt_at:new Date(time+30000).toISOString()});
      await run(); assert.equal(calls,0);
      time += 30000;
      await run();
      const recovered = await db.storage.crmCampaignItems.get(item.id);
      assert.equal(recovered.status,'pendente'); assert.equal(recovered.attempts,1);
      await Promise.all([run(),run()]);
      assert.equal(calls,1); assert.equal((await service.get(first.id)).sent_today,1);
      time += 2000; failures = true;
      const second = await queued();
      for (let i = 1; i <= 3; i++) {
        await run(); await run();
        assert.equal(calls,1+i);
        time += i*30000;
      }
      const result = await service.get(second.id);
      assert.equal(result.counts.falhou,1); assert.equal(result.items[0].attempts,3); assert.equal(result.sent_today,1);
      assert.equal(result.status,'concluida');
    });
  });
}
