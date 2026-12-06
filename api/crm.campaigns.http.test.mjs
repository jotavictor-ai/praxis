import test from 'node:test';
import assert from 'node:assert/strict';
import { crmHttp } from './test-support/crmHttp.mjs';
import { createChannel } from './services/crm/dispatchChannel.js';
import { createDispatchRunner } from './services/crm/dispatchQueue.js';
import { newContact } from './services/crm/fields.js';

const phone = n => ['55','11','9',String(n).padStart(8,'0')].join('');
const draft = {name:'Campanha de teste',audience:['carteira'],template:'Olá, {nome}. Tudo bem na {loja}?'};

async function setup(kind,t) {
  let time = Date.parse('2026-12-05T20:59:59Z');
  const now = () => new Date(time), channel = createChannel({env:{}});
  const api = await crmHttp(kind,t,{now,channel});
  const {call,as,storage} = api;
  const run = createDispatchRunner({now,channel,random:() => 0,storage});
  async function account(i) {
    const a = await call('POST','/accounts',{name:'Conta '+i,in_portfolio:1,tags:['grupo'+i]},undefined,201);
    const contact = await call('POST','/accounts/'+a.id+'/contacts',{name:'Contato de teste',phone:phone(i)},undefined,201);
    return {...a,contact};
  }
  async function prepare(audience = draft.audience) {
    const c = await call('POST','/campaigns',{...draft,audience},undefined,201);
    const preview = await call('POST','/campaigns/preview',{id:c.id,revision:c.revision});
    const receipt = {preview_token:preview.preview_token,revision:c.revision};
    return {c,preview,receipt,path:'/campaigns/'+c.id};
  }
  return {...api,now,account,prepare,run:() => as('legacy',run),advance:n => { time += n; },set:s => { time = Date.parse(s); }};
}

for (const kind of ['sqlite','firestore']) {
  const options = {skip:kind === 'firestore' && !process.env.FIRESTORE_EMULATOR_HOST};
  test(kind+' HTTP: prévia sem escrita, revisão e público vinculados, duas travas e isolamento de dono',options,async t => {
    const {call,agent,other,session,account,prepare} = await setup(kind,t);
    await call('GET','/campaigns',undefined,{},401);
    await call('POST','/campaigns',draft,agent('midas'),403);
    const denied = await call('POST','/campaigns',{...draft,mode:'real'},session,409);
    assert.equal(denied.message,'Envio real travado nesta versão.');
    const a = await account(1);
    const query = () => call('GET','/campaigns');
    const live = await call('POST','/campaigns/preview',{audience:['carteira']});
    assert.equal(live.count,1); assert.equal(live.preview_token,null); assert.equal((await query()).campaigns.length,0);
    await call('POST','/campaigns/preview',{audience:['carteira'],template:'{erro}'},session,400);
    const {c,preview,receipt,path} = await prepare();
    assert.equal(preview.included[0].rendered_text,'Olá, Contato. Tudo bem na Conta 1?');
    assert.equal((await call('GET',path)).total,0);
    await call('GET',path,undefined,other,404);
    await call('POST',path+'/enqueue',{revision:c.revision},session,409);
    const edit = await call('PATCH',path,{template:'Olá, {loja}.',revision:c.revision});
    await call('POST',path+'/enqueue',receipt,session,409);
    const seen = await call('POST','/campaigns/preview',{id:c.id,revision:edit.revision});
    await call('PATCH','/contacts/'+a.contact.id,{blocked:1});
    await call('POST',path+'/enqueue',{revision:edit.revision,preview_token:seen.preview_token},session,409);
    assert.deepEqual((await call('POST','/campaigns/preview',{id:c.id,revision:edit.revision})).excluded.map(x => x.reason),['bloqueado']);
  });
  test(kind+' HTTP: uma campanha por vez, ritmo e teto entre campanhas, janela, pausa e cancelamento',options,async t => {
    const {call,storage,as,run,prepare,account,set} = await setup(kind,t);
    await account(1); await account(2);
    const first = await prepare(['etiqueta:grupo1']), second = await prepare(['etiqueta:grupo2']);
    await as('legacy',() => storage.crmSendDays.create({id:'2026-12-05',local_date:'2026-12-05',sent_count:199,next_send_at:null}));
    assert.equal((await call('POST',first.path+'/enqueue',first.receipt)).status,'rodando');
    assert.equal((await call('POST',second.path+'/enqueue',second.receipt)).status,'na_fila');
    const same = await call('POST','/campaigns/preview',{audience:['carteira']});
    assert.equal(same.excluded.filter(i => i.reason === 'ja_na_fila').length,2);
    await Promise.all([run(),run()]);
    assert.equal((await call('GET',first.path)).sent_today,200);
    await run();
    let detail = await call('GET',second.path);
    assert.equal(detail.wait_reason,'teto_do_dia');
    assert.equal(detail.next_send_at,'2026-12-07T11:00:00.000Z');
    set('2026-12-06T13:00:00Z'); await run(); detail = await call('GET',second.path);
    assert.equal(detail.window_open,false); assert.equal(detail.wait_reason,'janela_fechada'); assert.equal(detail.counts.simulado,0);
    await call('POST',second.path+'/pause',{});
    set('2026-12-07T11:00:00Z'); await run();
    assert.equal((await call('GET',second.path)).status,'pausada');
    await call('POST',second.path+'/resume',{});
    await run(); detail = await call('GET',second.path);
    assert.equal(detail.status,'concluida'); assert.equal(detail.sent_today,1);
    const cancel = await prepare();
    await call('POST',cancel.path+'/enqueue',cancel.receipt);
    assert.equal((await call('GET',cancel.path)).wait_reason,'ritmo');
    await call('POST',cancel.path+'/cancel',{});
    detail = await call('GET',cancel.path);
    assert.equal(detail.total,2); assert.equal(detail.counts.pulado,2);
  });
  test(kind+' HTTP: retorno concorrente cria uma tarefa, preserva próxima ação e respeita o pedido de parada',options,async t => {
    const {call,agent,session,storage,as,now,account,prepare,run,set} = await setup(kind,t);
    const a = await account(1);
    const campaign = await prepare();
    await call('POST',campaign.path+'/enqueue',campaign.receipt); await run();
    const inbound = {external_id:'retorno-1',phone:phone(1),text:'Pode separar o pedido?',received_at:now().toISOString()};
    const actor = agent('whatsapp-control');
    await call('POST','/inbound',inbound,{},401);
    await call('POST','/inbound',inbound,{...session,'x-praxis-actor':'whatsapp-control'},403);
    await call('POST','/inbound',inbound,agent('ana'),403);
    const results = await Promise.all([call('POST','/inbound',inbound,actor),call('POST','/inbound',inbound,actor)]);
    assert.deepEqual(results.map(x => x.outcome).sort(),['duplicado','tarefa']);
    const tasks = await as('legacy',() => storage.tasks.list());
    assert.equal(tasks.length,1); assert.equal(tasks[0].date,'2026-12-05');
    assert.ok(tasks[0].description.includes(a.id)); assert.ok(tasks[0].title.startsWith('Responder Conta 1:'));
    let sheet = await call('GET','/accounts/'+a.id);
    assert.equal(sheet.next_action_title,'Responder'); assert.equal(sheet.dispatches.length,1);
    assert.equal(sheet.responses[0].campaign_item_id,sheet.dispatches[0].id);
    await call('PUT','/accounts/'+a.id+'/next-action',{title:'Manter o combinado',due:'2026-12-10'});
    await call('POST','/inbound',{...inbound,external_id:'retorno-2'},actor);
    assert.equal((await call('GET','/accounts/'+a.id)).next_action_title,'Manter o combinado');
    const waiting = await prepare();
    await call('POST',waiting.path+'/enqueue',waiting.receipt);
    const stop = await call('POST','/inbound',{...inbound,external_id:'retorno-3',text:'NÃO QUERO.'},actor);
    assert.equal(stop.outcome,'parar');
    sheet = await call('GET','/accounts/'+a.id);
    assert.equal(sheet.contacts[0].blocked,1);
    set('2026-12-07T11:00:00Z');
    await run();
    assert.equal((await call('GET',waiting.path)).counts.pulado,1);
    const unknown = await call('POST','/inbound',{...inbound,external_id:'retorno-4',phone:phone(99)},actor);
    assert.equal(unknown.outcome,'sem_conta');
    assert.equal((await as('legacy',() => storage.tasks.list())).length,2);
  });

  test(kind+' HTTP: pedido de parada bloqueia o mesmo telefone em todas as contas',options,async t => {
    const {call,agent,as,storage} = await setup(kind,t);
    const accounts = [];
    for (const name of ['Conta A', 'Conta B']) {
      const account = await call('POST','/accounts',{name,in_portfolio:1},undefined,201);
      await call('POST','/accounts/'+account.id+'/contacts',{name:'Contato',phone:phone(8)},undefined,201);
      accounts.push(account.id);
    }
    const inbound = {external_id:'parada-compartilhada',phone:phone(8),text:'Não quero receber mensagens.',received_at:'2026-12-05T20:59:59Z'};
    const result = await call('POST','/inbound',inbound,agent('whatsapp-control'));
    assert.equal(result.outcome,'parar');
    assert.ok(accounts.includes(result.account_id));
    for (const id of accounts) {
      const sheet = await call('GET','/accounts/'+id);
      assert.equal(sheet.contacts[0].blocked,1);
      assert.equal(sheet.timeline.filter(event => event.kind === 'parar').length,1);
    }
    assert.equal((await as('legacy',() => storage.tasks.list())).length,0);
    assert.equal((await call('POST','/inbound',inbound,agent('whatsapp-control'))).outcome,'duplicado');
    for (const id of accounts) {
      const sheet = await call('GET','/accounts/'+id);
      assert.equal(sheet.timeline.filter(event => event.kind === 'parar').length,1);
    }
  });
}

// Aprovação do João por campanha: com o canal real ligado, agente com chave da API cria rascunho e vê a
// prévia, mas só uma sessão (o João na tela) coloca um envio real na fila ou o retoma.
test('envio real: agente com chave não inicia nem retoma campanha real; a sessão do João inicia',async t => {
  const env = {PRAXIS_CRM_SEND_MODE:'real',PRAXIS_CRM_UAZAPI_URL:'http://127.0.0.1:19398',PRAXIS_CRM_UAZAPI_TOKEN:'apenas-no-teste'};
  let sent = 0;
  const channel = createChannel({env,sendReal:async () => { sent++; return {status:'enviado',code:'http_200',external_id:'x'}; }});
  const {call,agent,session} = await crmHttp('sqlite',t,{channel});
  const a = await call('POST','/accounts',{name:'Conta real',in_portfolio:1},undefined,201);
  await call('POST','/accounts/'+a.id+'/contacts',{name:'Contato',phone:phone(7)},undefined,201);
  const c = await call('POST','/campaigns',{...draft,mode:'real'},agent('ana'),201);
  const preview = await call('GET','/campaigns/'+c.id+'/preview',undefined,agent('ana'));
  const receipt = {revision:c.revision,preview_hash:preview.preview_hash};
  const denied = await call('POST','/campaigns/'+c.id+'/enqueue',receipt,agent('ana'),403);
  assert.equal(denied.error,'real_needs_session');
  assert.equal((await call('GET','/campaigns/'+c.id)).status,'rascunho');
  await call('POST','/campaigns/'+c.id+'/enqueue',receipt,session);
  assert.notEqual((await call('GET','/campaigns/'+c.id)).status,'rascunho');
  await call('POST','/campaigns/'+c.id+'/pause',{},session);
  await call('POST','/campaigns/'+c.id+'/resume',{},agent('ana'),403);
  assert.equal((await call('GET','/campaigns/'+c.id)).status,'pausada');
  assert.equal(sent,0,'o teste não envia nada: só prova a trava');
});

test('campanha simulada continua liberada para agente com chave',async t => {
  const {call,agent,session,account,prepare} = await setup('sqlite',t);
  await account(3);
  const {path,receipt} = await prepare();
  await call('POST',path+'/enqueue',receipt,agent('ana'));
  assert.ok(session);
});

test('envio real exige o hash da prévia completa e rejeita contato alterado',async t => {
  const channel = createChannel({env:{PRAXIS_CRM_SEND_MODE:'real',PRAXIS_CRM_UAZAPI_URL:'http://127.0.0.1:19398',PRAXIS_CRM_UAZAPI_TOKEN:'apenas-no-teste'},sendReal:async () => { throw new Error('envio inesperado'); }});
  const {call,session} = await crmHttp('sqlite',t,{channel,now:() => new Date('2026-12-07T11:00:00Z')});
  const a = await call('POST','/accounts',{name:'Conta real',in_portfolio:1},session,201);
  const contact = await call('POST','/accounts/'+a.id+'/contacts',{name:'Maria',phone:phone(8)},session,201);
  const c = await call('POST','/campaigns',{...draft,mode:'real'},session,201);
  const path = '/campaigns/'+c.id;
  const preview = await call('GET',path+'/preview');
  assert.equal(preview.messages.length,1);
  assert.equal(preview.messages[0].rendered_text,'Olá, Maria. Tudo bem na Conta real?');
  assert.equal(preview.messages[0].phone,'+'+phone(8));
  assert.match(preview.preview_hash,/^[a-f0-9]{64}$/);
  await call('POST',path+'/enqueue',{revision:c.revision,preview_token:preview.preview_token},session,409);
  await call('PATCH','/contacts/'+contact.id,{name:'Mariana'},session);
  await call('POST',path+'/enqueue',{revision:c.revision,preview_hash:preview.preview_hash},session,409);
  const fresh = await call('GET',path+'/preview');
  assert.notEqual(fresh.preview_hash,preview.preview_hash);
  assert.equal((await call('POST',path+'/enqueue',{revision:c.revision,preview_hash:fresh.preview_hash},session)).status,'rodando');
});

test('envio real rejeita prévia quando o próximo horário do canal mudou',async t => {
  const channel = createChannel({env:{PRAXIS_CRM_SEND_MODE:'real',PRAXIS_CRM_UAZAPI_URL:'http://127.0.0.1:19398',PRAXIS_CRM_UAZAPI_TOKEN:'apenas-no-teste'},sendReal:async () => { throw new Error('envio inesperado'); }});
  const {call,session,storage,as} = await crmHttp('sqlite',t,{channel,now:() => new Date('2026-12-07T11:00:00Z')});
  const a = await call('POST','/accounts',{name:'Conta real',in_portfolio:1},session,201);
  await call('POST','/accounts/'+a.id+'/contacts',{phone:phone(10)},session,201);
  const c = await call('POST','/campaigns',{...draft,mode:'real'},session,201);
  const path = '/campaigns/'+c.id;
  await as('legacy',() => storage.crmSendDays.create({id:'2026-12-07',local_date:'2026-12-07',sent_count:0,next_send_at:null}));
  const preview = await call('GET',path+'/preview',undefined,session);
  await call('POST',path+'/enqueue',{revision:c.revision,preview_hash:'0'.repeat(64)},session,409);
  await as('legacy',() => storage.crmSendDays.patch('2026-12-07',{next_send_at:'2026-12-07T11:00:30.000Z'}));
  const fresh = await call('GET',path+'/preview',undefined,session);
  assert.equal(fresh.messages[0].scheduled_at,'2026-12-07T11:00:30.000Z');
  assert.notEqual(fresh.preview_hash,preview.preview_hash);
  await call('POST',path+'/enqueue',{revision:c.revision,preview_hash:preview.preview_hash},session,409);
  assert.equal((await call('GET',path,undefined,session)).status,'rascunho');
});

test('horários e mensagens da prévia completa coincidem com execução simulada',async t => {
  const {call,account,prepare,run,set,advance} = await setup('sqlite',t);
  set('2026-12-07T11:00:00Z');
  await account(1); await account(2); await account(3);
  const {c,path,receipt} = await prepare();
  const preview = await call('GET',path+'/preview');
  assert.equal(preview.messages.length,3);
  assert.deepEqual(preview.messages.map(m => m.scheduled_at),[
    '2026-12-07T11:00:00.000Z','2026-12-07T11:00:01.500Z','2026-12-07T11:00:03.000Z',
  ]);
  assert.deepEqual(preview.counts_by_situation,{incluido:3});
  assert.equal(preview.daily_limit,200);
  await call('POST',path+'/enqueue',{revision:c.revision,preview_token:receipt.preview_token});
  for (let i = 0; i < 3; i++) { await run(); advance(1500); }
  const actual = (await call('GET',path)).items;
  assert.deepEqual(actual.map(item => ({phone:item.phone,text:item.rendered_text,at:item.sent_at})).sort((a,b) => a.phone.localeCompare(b.phone)),
    preview.messages.map(m => ({phone:m.phone,text:m.rendered_text,at:m.scheduled_at})).sort((a,b) => a.phone.localeCompare(b.phone)));
});

test('prévia completa explicita telefone duplicado e inválido sem alterar a fila',async t => {
  const {call,storage,as} = await crmHttp('sqlite',t,{now:() => new Date('2026-12-07T11:00:00Z')});
  const first = await call('POST','/accounts',{name:'A',in_portfolio:1},undefined,201);
  const second = await call('POST','/accounts',{name:'B',in_portfolio:1},undefined,201);
  const third = await call('POST','/accounts',{name:'C',in_portfolio:1},undefined,201);
  await call('POST','/accounts/'+first.id+'/contacts',{phone:phone(9)},undefined,201);
  await call('POST','/accounts/'+second.id+'/contacts',{phone:phone(9)},undefined,201);
  await as('legacy',() => storage.crmContacts.create(newContact(third.id,{phone:'sem-ddd'},'2026-12-07T11:00:00.000Z')));
  const c = await call('POST','/campaigns',draft,undefined,201);
  const path = '/campaigns/'+c.id;
  const preview = await call('GET',path+'/preview');
  assert.equal(preview.count,2);
  assert.deepEqual(preview.counts_by_situation,{incluido:2,telefone_invalido:1});
  assert.deepEqual(preview.duplicates,[{phone:'+'+phone(9),account_ids:[first.id,second.id]}]);
  assert.equal(preview.invalid_numbers[0].phone,'sem-ddd');
  assert.equal((await call('GET',path)).total,0);
  assert.equal((await call('GET',path+'/preview')).preview_hash,preview.preview_hash);
});

test('horário por destinatário respeita fila anterior e limite diário',async t => {
  const {call,storage,as,account,prepare,set} = await setup('sqlite',t);
  set('2026-12-07T11:00:00Z');
  await account(1); await account(2);
  const first = await prepare(['etiqueta:grupo1']);
  await call('POST',first.path+'/enqueue',first.receipt);
  await as('legacy',() => storage.crmSendDays.create({id:'2026-12-07',local_date:'2026-12-07',sent_count:198,next_send_at:null}));
  const second = await prepare(['etiqueta:grupo2']);
  const preview = await call('GET',second.path+'/preview');
  assert.equal(preview.sent_today,198);
  assert.equal(preview.messages[0].scheduled_at,preview.estimate.first_at);
  assert.equal(preview.messages[0].scheduled_at,'2026-12-07T11:00:01.500Z');
});
