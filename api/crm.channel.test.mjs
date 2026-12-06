import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createChannel } from './services/crm/dispatchChannel.js';
import { crmFixture } from './test-support/crmFixture.mjs';
import { newAccount,newContact } from './services/crm/fields.js';
import { createCampaignService } from './services/crm/campaigns.js';
import { createDispatchRunner } from './services/crm/dispatchQueue.js';
import { dispatchTime } from './services/crm/dispatchTime.js';

test('as duas travas fecham o canal e nenhum relógio de teste vale em produção', async () => {
  const config = {PRAXIS_CRM_SEND_MODE:'real',PRAXIS_CRM_UAZAPI_URL:'http://127.0.0.1:19399',PRAXIS_CRM_UAZAPI_TOKEN:'teste-local'};
  for (const key of Object.keys(config)) {
    const channel = createChannel({env:{...config,[key]:''}});
    assert.equal(channel.mode,'simulado');
    await assert.rejects(channel.send('real',{}),{status:409,message:'Envio real travado nesta versão.'});
  }
  assert.equal(createChannel({env:config,ownsChannel:() => false}).mode,'simulado');
  const time = dispatchTime({NODE_ENV:'production',PRAXIS_TEST_NOW:'2000-01-01T00:00:00Z',PRAXIS_TEST_CLOCK_FILE:'/inexistente'});
  assert.ok(Math.abs(Date.now()-Number(time.now())) < 1000);
});

test('adaptador real só no servidor falso local: contrato, recibos, 4xx, 5xx e timeout de 10 s',async t => {
  const env = {PRAXIS_CRM_SEND_MODE:'real',PRAXIS_CRM_UAZAPI_URL:'http://127.0.0.1:19399/',PRAXIS_CRM_UAZAPI_TOKEN:'apenas-no-teste'};
  const item = {phone:'+55'+'11'+'9'+'0'.repeat(8),rendered_text:'Texto de teste.'};
  let code, body, hang = false;
  let valid = 0;
  const server = createServer(async (req,res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const data = JSON.parse(Buffer.concat(chunks));
    if (req.method === 'POST' && req.url === '/send/text' && req.headers.token === env.PRAXIS_CRM_UAZAPI_TOKEN
      && data.number === item.phone.slice(1) && data.text === item.rendered_text && Object.keys(data).length === 2) valid++;
    if (!hang) res.writeHead(code,{'content-type':'application/json'}).end(JSON.stringify(body));
  });
  server.listen(19399,'127.0.0.1');
  await once(server,'listening');
  t.after(() => { server.closeAllConnections(); return new Promise(r => server.close(r)); });
  const channel = createChannel({env});
  for (const [status,data,expected,external] of [
    [201,{id:'a'},'enviado','a'],[200,{messageid:'b'},'enviado','b'],[204,null,'enviado',null],
    [400,{},'falhou'],[429,{},'falhou'],[503,{},'repetir'],[302,{},'falhou'],
  ]) {
    code = status; body = data;
    const result = await channel.send('real',item);
    assert.equal(result.status,expected);
    assert.equal(result.external_id,external);
  }
  hang = true;
  const start = Date.now();
  assert.equal((await channel.send('real',item)).status,'repetir');
  assert.ok(Date.now()-start >= 9850);
  assert.equal(valid,8);

  // A mesma instância HTTP recebe uma campanha completa. O relógio avança sem espera de rede entre tentativas.
  hang = false;
  const f = crmFixture('sqlite'); t.after(f.close);
  let time = Date.parse('2026-12-07T11:00:00Z');
  const now = () => new Date(time), opts = {storage:f.storage,now,random:() => 0,channel};
  const campaigns = createCampaignService(opts), run = createDispatchRunner(opts);
  await f.as('titular',async () => {
    const a = await f.storage.crmAccounts.create(newAccount({name:'Conta de teste',in_portfolio:1},now().toISOString()));
    await f.storage.crmContacts.create(newContact(a.id,{phone:item.phone},now().toISOString()));
    const c = await campaigns.create({name:'Conferência local',audience:['carteira'],mode:'real',template:item.rendered_text},'joao');
    const seen = await campaigns.preview({id:c.id,revision:c.revision});
    await campaigns.enqueue(c.id,{revision:c.revision,preview_token:seen.preview_token});
    code = 503; body = {};
    await Promise.all([run(),run()]);
    let detail = await campaigns.get(c.id);
    assert.equal(detail.items[0].attempts,1); assert.equal(detail.items[0].status,'pendente'); assert.equal(detail.sent_today,0);
    time += 30000; code = 200; body = {messageid:'recibo-falso'};
    await run(); await run();
    detail = await campaigns.get(c.id);
    assert.equal(detail.items[0].external_id,'recibo-falso'); assert.equal(detail.items[0].attempts,2);
    assert.equal(detail.status,'concluida'); assert.equal(detail.counts.enviado,1); assert.equal(detail.sent_today,1);
    assert.equal(valid,10);
  });
});
