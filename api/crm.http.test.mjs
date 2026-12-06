import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import express from 'express';
import { createApiAuthMiddleware, initAuthSchema, createSession } from './praxisAuth.js';
import { createTestDb, startTestServer } from './test-support/helpers.mjs';
import { crmImporter } from './services/crm/import.js';
import { crmFixture } from './test-support/crmFixture.mjs';
import { createCrmRouter, crmImportParser, crmBodyError } from './routes/crm.js';

async function http(kind,t) {
  const f = crmFixture(kind), auth = createTestDb(), key = randomUUID();
  initAuthSchema(auth);
  const cookie = (name,legacy) => {
    auth.prepare('INSERT INTO praxis_users(id,username,password_hash,legacy_owner) VALUES(?,?,?,?)').run(name,name,'teste',legacy);
    let value; createSession(auth,name,{setHeader:(_k,v) => { value = v.split(';')[0]; }},{secureCookie:false});
    return {cookie:value};
  };
  const session = cookie('titular',1), other = cookie('visita',0);
  const agent = actor => ({authorization:'Bearer '+key,...(actor ? {'x-praxis-actor':actor} : {})});
  const app = express();
  app.use('/api/crm/import',crmImportParser,crmBodyError);
  app.use(express.json());
  app.use(createApiAuthMiddleware({db:auth,apiKey:key,runAs:f.as}));
  app.use('/api/crm',createCrmRouter({storage:f.storage,now:() => new Date('2026-12-10T12:00:00Z')}));
  const server = await startTestServer(app);
  t.after(async () => { await server.close(); auth.close(); await f.close(); });
  async function call(method,path,body,headers = session,expected = 200) {
    const res = await fetch(server.base+'/api/crm'+path,{method,headers:{'content-type':'application/json',...headers},
      body:body === undefined ? undefined : JSON.stringify(body)});
    const json = await res.json();
    assert.equal(res.status,expected,method+' '+path+' '+JSON.stringify(json));
    return json;
  }
  return {...f,call,session,other,agent};
}
const companies = ['origem-a','origem-b'].map((id,i) => ({id,trade_name:'Conta fictícia '+i,city:'Cidade inicial',na_carteira:true}));
const synthetic = {
  empresas:companies,
  contatos:[{company_id:'origem-a',contact_id:'pessoa',phone_number:'(85) 99999-0001',nome:null,bloqueado:true,principal:true},
    {company_id:'origem-b',contact_id:'pessoa',phone_number:'+5585999990001',nome:'Exemplo'},
    {company_id:'origem-a',contact_id:'invalido',phone_number:'123'}],
  demanda_mensal:[{company_id:'origem-a',periodo:'2026-08',valor_centavos:101},{company_id:'origem-a',periodo:'2026-09',valor_centavos:100},
    {company_id:'origem-b',periodo:'2026-11',valor_centavos:0}],
  faturado_mensal:[{company_id:'origem-b',periodo:'2026-11',faturado_centavos:-1},{company_id:'origem-b',periodo:'2026-12',faturado_centavos:null}],
  metas_setor:[{periodo:'2026-12',meta_100_centavos:1000,meta_110_centavos:1100,realizado_centavos:550,fonte:'Exemplo'}],
};

for (const kind of ['sqlite','firestore']) {
  const opts = {skip:kind === 'firestore' && !process.env.FIRESTORE_EMULATOR_HOST};
  test(kind + ': sessão, matriz de atores, revisão, filtros, contatos, ação e vínculo de leitura',opts,async t => {
    const {call,other,session,agent,as,storage} = await http(kind,t);
    await call('GET','/accounts',undefined,{},401);
    await call('POST','/accounts',{name:'Teste'},agent(),400);
    await call('POST','/accounts',{name:'Teste'},agent('midas'),403);
    await call('POST','/import',synthetic,{...session,'x-praxis-actor':'ana'},403);
    const a = await call('POST','/accounts',{name:'Lead teste',city:'São Teste',tags:['AÇÃO','acao'],cnpj:'12.345.678/0001-00'},
      {...session,'x-praxis-actor':'ana'},201);
    const path = '/accounts/'+a.id;
    assert.deepEqual(a.tags,['acao']);
    await call('PATCH','/accounts/'+a.id,{revision:a.revision,tags:['a'.repeat(31)]},session,400);
    await call('PATCH','/accounts/'+a.id,{revision:a.revision,tags:Array.from({length:13},(_,i) => 'tag '+i)},session,400);
    const b = await call('POST','/accounts',{name:'Outra conta'},agent('ana'),201);
    await call('POST','/accounts',{name:'Mesmo CNPJ',cnpj:a.cnpj},session,409);
    assert.deepEqual(await call('GET','/accounts',undefined,other),[]);
    await call('GET',path,undefined,other,404);
    await call('PATCH',path,{city:null},session,400);
    await call('PATCH',path,{city:null,revision:a.revision+1},session,409);
    const edited = await call('PATCH',path,{city:null,revision:a.revision});
    assert.equal(edited.city,null); assert.equal(edited.name,a.name);
    await call('PUT',path+'/next-action',{title:'Revisar cadastro',due:'2026-12-09'});
    await call('PUT',path+'/next-action',{title:'Retornar',due:'2026-12-08'});
    const listed = await call('GET','/accounts?action=vencida&tag=acao&q=12.345&kind=lead');
    assert.deepEqual(listed.map(r => r.id),[a.id]);
    assert.equal((await call('GET','/summary')).overdue_count,1);
    assert.equal((await call('POST',path+'/next-action/done',{})).next_action_title,null);
    const c = await call('POST',path+'/contacts',{name:null,phone:'85 99999-0001',role:'Compras',is_primary:true},session,201);
    assert.equal(c.phone,'+5585999990001');
    await call('POST',path+'/contacts',{phone:c.phone},session,409);
    await call('PATCH','/contacts/'+c.id,{blocked:true},other,404);
    await call('PATCH','/contacts/'+c.id,{blocked:true});
    assert.equal((await call('GET','/accounts?tag=acao'))[0].primary_contact.blocked,1);
    await call('PATCH','/contacts/'+c.id,{is_primary:false});
    assert.equal((await call('GET','/accounts?tag=acao'))[0].primary_contact,null);
    await call('DELETE','/contacts/'+c.id);
    await call('POST',path+'/notes',{text:'Nota de teste'});
    await call('PUT',path+'/biz-client',{biz_client_id:'ausente'},session,400);
    const biz = {id:'cliente-biz',slug:'exemplo',name:'Exemplo',kind:'empresa',status:'ativo',contact_name:null,
      contact_channel:null,asaas_name:null,origin:null,notes:null,revision:0,created_date:'2026-01-01',updated_date:'2026-01-01'};
    await as('legacy',() => storage.bizClients.create(biz));
    await call('PUT',path+'/biz-client',{biz_client_id:biz.id});
    await call('PUT','/accounts/'+b.id+'/biz-client',{biz_client_id:biz.id},session,409);
    const detail = await call('GET',path);
    assert.deepEqual(detail.biz_client,{id:biz.id,name:biz.name});
    assert.deepEqual(detail.contacts,[]);
    assert.ok(detail.timeline.every(ev => ev.actor === 'joao'));
    assert.ok(detail.timeline.some(ev => ev.kind === 'acao_feita'));
    assert.ok(detail.timeline.some(ev => ev.kind === 'proxima_acao' && JSON.parse(ev.payload_json).previous?.title === 'Revisar cadastro'));
    await call('PUT',path+'/biz-client',{biz_client_id:null});
    await call('PUT','/accounts/'+b.id+'/biz-client',{biz_client_id:biz.id});
    assert.deepEqual(await as('legacy',() => storage.bizClients.get(biz.id)),biz);
  });
  test(kind + ': simulação, recibo, repetição sem escrita, conciliação por campo e números por mês',opts,async t => {
    const {call,agent,session} = await http(kind,t);
    const send = (data,dry_run) => call('POST','/import',{...data,dry_run},agent('ana'));
    const input = {...synthetic,exportado_em:'exemplo',padding:'x'.repeat(105000)};
    const zero = {accounts:0,contacts:0,purchases:0,goals:0,events:0,imports:0};
    await call('POST','/import?dry_run=true',{...input,dry_run:false},agent('ana'),400);
    assert.deepEqual(await call('GET','/counts'),zero);
    const dry = await send(input,true);
    assert.equal(dry.receipt,null);
    assert.deepEqual(await call('GET','/counts'),zero);
    const applied = await send(input,false);
    assert.deepEqual(dry.counts,applied.counts);
    const counts = {accounts:2,contacts:2,purchases:5,goals:1,events:2,imports:1};
    assert.deepEqual(Object.fromEntries(Object.entries(applied.counts).map(([k,v]) => [k,v.created])),counts);
    assert.deepEqual(applied.counts.contacts.reasons,{invalid_phone:1});
    assert.ok(applied.receipt.file_hash && applied.receipt.applied_at);
    const again = await send(input,false);
    assert.equal(again.repeated,true);
    assert.deepEqual(again.receipt,applied.receipt);
    assert.ok(Object.values(again.counts).every(v => v.created === 0 && v.updated === 0));
    assert.deepEqual(await call('GET','/counts'),counts);
    const [a] = await call('GET','/accounts?q=fictícia%200');
    const path = '/accounts/'+a.id, old = await call('GET',path);
    assert.equal(old.contacts[0].blocked,1);
    assert.equal(old.history.length,13);
    const radar = await call('GET','/radar');
    assert.deepEqual(radar.accounts.map(r => r.id),[a.id]);
    const {months} = await call('GET','/goals?months=6');
    assert.equal(months.length,6);
    assert.deepEqual([months.at(-1).percent_100,months.at(-1).percent_110,months.at(-1).remaining_cents],[55,50,450]);
    assert.equal(months[0].target_cents,null);
    await call('PATCH',path,{name:'Nome escolhido',revision:a.revision});
    await call('PATCH','/contacts/'+old.contacts[0].id,{name:'Compras'});
    const changed = structuredClone(input);
    Object.assign(changed.empresas[0],{trade_name:'Nome da nova carga',city:'Cidade nova'});
    changed.contatos[0].nome = 'Nome de origem';
    changed.faturado_mensal[0].faturado_centavos = 0;
    changed.metas_setor[0].realizado_centavos = null;
    const reconciled = await send(changed,false);
    assert.equal(reconciled.counts.accounts.conflicts.name,1);
    assert.equal(reconciled.counts.contacts.conflicts.name,1);
    const updated = await call('GET',path);
    assert.deepEqual([updated.name,updated.city,updated.contacts[0].name],['Nome escolhido','Cidade nova','Compras']);
    assert.equal((await call('GET','/goals?months=1')).months[0].remaining_cents,null);
    await call('GET','/accounts?state=inventado',undefined,session,400);
  });
  test(kind + ': cobertura global coordena lista, filtros, ficha, Radar, resumo e positivação das metas',opts,async t => {
    const {call,agent} = await http(kind,t);
    const send = data => call('POST','/import',{...data,dry_run:false},agent('ana'));
    const demand = (company_id,periodo,valor_centavos) => ({company_id,periodo,valor_centavos});
    const billed = (company_id,periodo,faturado_centavos) => ({company_id,periodo,faturado_centavos});
    await send({
      empresas:['Fria','Ocasional','Ativa','Vazia','Externa'].map(id => ({id,trade_name:id,na_carteira:id !== 'Externa'})),
      demanda_mensal:[demand('Fria','2026-09',200),demand('Fria','2026-10',201),demand('Ocasional','2026-10',800),
        demand('Externa','2026-07',6000),demand('Externa','2026-10',9000),demand('Ativa','2026-12',999)],
      faturado_mensal:[billed('Fria','2026-11',900),billed('Ativa','2026-12',10),billed('Externa','2026-12',0)],
    });
    const list = await call('GET','/accounts');
    const id = name => list.find(a => a.name === name).id;
    const detail = name => call('GET','/accounts/'+id(name));
    const filtered = async state => (await call('GET','/accounts?state='+state)).map(a => a.name);
    assert.deepEqual(await filtered('esfriou'),[]);
    assert.deepEqual(await filtered('poucas_compras'),[]);
    assert.deepEqual(await filtered('aguardando_dado'),['Externa','Fria','Ocasional','Vazia']);
    assert.deepEqual(await filtered('em_dia'),['Ativa']);
    for (const a of list) assert.equal((await detail(a.name)).freshness.state,a.freshness.state);
    const pendingRadar = await call('GET','/radar'), pending = await call('GET','/summary');
    assert.deepEqual(pendingRadar.missing_months,['2026-11']);
    assert.deepEqual(pendingRadar.accounts,[]);
    assert.deepEqual([pending.cooled_count,pending.at_stake_cents,pending.missing_months],[null,null,['2026-11']]);

    await send({demanda_mensal:[demand('Externa','2026-11',0)]});
    assert.deepEqual(await filtered('poucas_compras'),['Ocasional']);
    assert.deepEqual(await filtered('esfriou'),['Externa','Fria']);
    assert.deepEqual(await filtered('sem_historico'),['Vazia']);
    assert.deepEqual(await filtered('aguardando_dado'),[]);
    const ficha = await detail('Fria');
    assert.equal(ficha.freshness.state,'esfriou');
    assert.equal((await detail('Ocasional')).freshness.state,'poucas_compras');
    assert.equal(ficha.history.at(-2).source,null);
    assert.deepEqual(ficha.purchases.filter(p => p.period === '2026-11').map(p => [p.source,p.amount_cents]),[['faturado',900]]);
    assert.ok(ficha.purchases.every(p => p.account_id === id('Fria')));
    const radar = await call('GET','/radar'), summary = await call('GET','/summary');
    assert.deepEqual(radar.missing_months,[]);
    assert.deepEqual(radar.accounts.map(a => a.name),['Fria']);
    assert.deepEqual([summary.cooled_count,summary.at_stake_cents,summary.missing_months],[1,201,[]]);
    assert.deepEqual(summary.positivity,{period:'2026-12',purchased:1,total:4,percent:25});
    const {months} = await call('GET','/goals?months=6');
    assert.deepEqual(months.slice(-3).map(m => m.positivity.percent),[null,25,25]);
    assert.deepEqual(months.at(-1).positivity,summary.positivity);
  });
  test(kind + ': carga interrompida retoma o bloco pendente e reenvios concorrentes deixam um recibo',opts,async t => {
    const f = crmFixture(kind); t.after(f.close);
    const data = {metas_setor:Array.from({length:63},(_,i) => ({periodo:new Date(Date.UTC(2020,i,1)).toISOString().slice(0,7),
      meta_100_centavos:1000,meta_110_centavos:1100,realizado_centavos:null}))};
    const now = () => new Date('2026-12-10T12:00:00Z');
    await f.as('retomada',async () => {
      let transactions = 0;
      const interrupted = crmImporter({transaction:fn => {
        if (++transactions === 2) throw Error('interrupção simulada');
        return f.storage.transaction(fn);
      }},now);
      await assert.rejects(interrupted(data,false),/interrupção simulada/);
      assert.equal((await f.storage.crmImports.list())[0].applied_at,null);
      const apply = crmImporter(f.storage,now);
      const results = await Promise.all([apply(data,false),apply(data,false)]);
      assert.equal(results.filter(r => r.repeated).length,1);
      const resumed = results.find(r => !r.repeated);
      assert.equal(resumed.counts.goals.created,3, 'a conferência usa apenas o que faltava ao retomar');
      assert.equal(JSON.parse(resumed.receipt.counts_json).goals.created,63);
      assert.equal((await f.storage.crmGoals.list()).length,63);
      assert.equal((await f.storage.crmImports.list()).length,1);
    });
  });
}
