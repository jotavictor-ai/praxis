import test from 'node:test';
import assert from 'node:assert/strict';
import { crmHttp } from './test-support/crmHttp.mjs';
import { createDispatchClock, createDispatchRunner } from './services/crm/dispatchQueue.js';
import { createDispatchHealth } from './services/crm/dispatchHealth.js';

test('saúde dos disparos mostra estados, pendência mais antiga, relógio e falhas em 24 horas',async t => {
  let time = Date.parse('2026-12-07T11:00:00Z');
  const now = () => new Date(time);
  let answer = {status:'simulado',code:'simulacao_local'};
  const channel = {mode:'simulado',check:() => {},send:async () => answer};
  const {call,storage,as,other} = await crmHttp('sqlite',t,{now,channel,getLastClockRun:() => '2026-12-07T10:59:59.000Z'});
  const run = createDispatchRunner({storage,now,channel,random:() => 0,logAttempt:() => {}});
  const account = await call('POST','/accounts',{name:'Conta',in_portfolio:1},undefined,201);
  await call('POST','/accounts/'+account.id+'/contacts',{phone:'+5511900000001'},undefined,201);
  async function queued() {
    const c = await call('POST','/campaigns',{name:'Teste',audience:['carteira'],template:'Olá.'},undefined,201);
    const p = await call('POST','/campaigns/preview',{id:c.id,revision:c.revision});
    await call('POST','/campaigns/'+c.id+'/enqueue',{revision:c.revision,preview_token:p.preview_token});
    return c;
  }
  await queued(); await as('legacy',run);
  time += 2000;
  answer = {status:'falhou',code:'http_400'};
  await queued(); await as('legacy',run);
  time += 2000;
  await queued();
  time += 10*60*1000;
  const health = await call('GET','/dispatch/health');
  assert.equal(health.counts.simulado,1);
  assert.equal(health.counts.falhou,1);
  assert.equal(health.counts.pendente,1);
  assert.equal(health.counts.incerto,0);
  assert.equal(health.oldest_pending_age_seconds,600);
  assert.equal(health.last_clock_run_at,'2026-12-07T10:59:59.000Z');
  assert.deepEqual(health.failure_rate_24h,{failed:1,total:2,rate:0.5});
  const isolated = await call('GET','/dispatch/health',undefined,other);
  assert.equal(isolated.counts.pendente,0);
  assert.deepEqual(isolated.failure_rate_24h,{failed:0,total:0,rate:0});
});

test('cada tentativa registrada mascara o telefone e omite texto e nome',async t => {
  const now = () => new Date('2026-12-07T11:00:00Z');
  const channel = {mode:'simulado',check:() => {},send:async () => ({status:'falhou',code:'http_400'})};
  const {call,storage,as} = await crmHttp('sqlite',t,{now,channel});
  const logs = [];
  const run = createDispatchRunner({storage,now,channel,random:() => 0,logAttempt:row => logs.push(row)});
  const account = await call('POST','/accounts',{name:'Nome sensível',in_portfolio:1},undefined,201);
  await call('POST','/accounts/'+account.id+'/contacts',{name:'Pessoa sensível',phone:'+5511900000001'},undefined,201);
  const c = await call('POST','/campaigns',{name:'Teste',audience:['carteira'],template:'Olá, {nome}.'},undefined,201);
  const p = await call('POST','/campaigns/preview',{id:c.id,revision:c.revision});
  await call('POST','/campaigns/'+c.id+'/enqueue',{revision:c.revision,preview_token:p.preview_token});
  await as('legacy',run);
  assert.equal(logs.length,1);
  assert.equal(logs[0].event,'crm_dispatch_attempt');
  assert.equal(logs[0].phone_masked,'+55*********01');
  assert.equal(logs[0].status,'falhou');
  assert.equal(logs[0].attempt,1);
  assert.doesNotMatch(JSON.stringify(logs),/5511900000001|Nome sensível|Pessoa sensível|Olá, Pessoa/);
});

test('relógio informa o instante da última execução',async () => {
  let called = 0;
  const clock = createDispatchClock({now:() => new Date('2026-12-07T11:00:00Z'),
    forEachOwnerAsync:async (_domain,run) => { called++; await run(); },run:async () => null,maxSleep:1000});
  assert.equal(clock.lastRunAt(),null);
  clock.start();
  await new Promise(resolve => setTimeout(resolve,20));
  await clock.stop();
  assert.ok(called > 0);
  assert.equal(clock.lastRunAt(),'2026-12-07T11:00:00.000Z');
});

test('retentativa simulada conta como tentativa com falha nas últimas 24 horas',async t => {
  const now = () => new Date('2026-12-07T11:00:00Z');
  const channel = {mode:'simulado',check:() => {},send:async () => ({status:'repetir',code:'http_503'})};
  const {call,storage,as} = await crmHttp('sqlite',t,{now,channel});
  const run = createDispatchRunner({storage,now,channel,random:() => 0,logAttempt:() => {}});
  const a = await call('POST','/accounts',{name:'Conta',in_portfolio:1},undefined,201);
  await call('POST','/accounts/'+a.id+'/contacts',{phone:'+5511900000001'},undefined,201);
  const c = await call('POST','/campaigns',{name:'Teste',audience:['carteira'],template:'Olá.'},undefined,201);
  const p = await call('POST','/campaigns/preview',{id:c.id,revision:c.revision});
  await call('POST','/campaigns/'+c.id+'/enqueue',{revision:c.revision,preview_token:p.preview_token});
  await as('legacy',run);
  const health = await call('GET','/dispatch/health');
  assert.equal(health.counts.pendente,1);
  assert.deepEqual(health.failure_rate_24h,{failed:1,total:1,rate:1});
});

test('log de tentativa descarta código inesperado que possa conter PII',async t => {
  const now = () => new Date('2026-12-07T11:00:00Z');
  const channel = {mode:'simulado',check:() => {},send:async () => ({status:'falhou',code:'erro +5511900000001'})};
  const {call,storage,as} = await crmHttp('sqlite',t,{now,channel});
  const logs = [];
  const run = createDispatchRunner({storage,now,channel,logAttempt:row => logs.push(row)});
  const a = await call('POST','/accounts',{name:'Conta',in_portfolio:1},undefined,201);
  await call('POST','/accounts/'+a.id+'/contacts',{phone:'+5511900000001'},undefined,201);
  const c = await call('POST','/campaigns',{name:'Teste',audience:['carteira'],template:'Olá.'},undefined,201);
  const p = await call('POST','/campaigns/preview',{id:c.id,revision:c.revision});
  await call('POST','/campaigns/'+c.id+'/enqueue',{revision:c.revision,preview_token:p.preview_token});
  await as('legacy',run);
  assert.equal(logs[0].code,'outro');
  assert.doesNotMatch(JSON.stringify(logs),/5511900000001/);
});

test('idade pendente conta desde a entrada na fila mesmo após retentativa',async t => {
  let time = Date.parse('2026-12-07T11:00:00Z');
  const now = () => new Date(time);
  const channel = {mode:'simulado',check:() => {},send:async () => ({status:'repetir',code:'http_503'})};
  const {call,storage,as} = await crmHttp('sqlite',t,{now,channel});
  const run = createDispatchRunner({storage,now,channel,logAttempt:() => {}});
  const a = await call('POST','/accounts',{name:'Conta',in_portfolio:1},undefined,201);
  await call('POST','/accounts/'+a.id+'/contacts',{phone:'+5511900000001'},undefined,201);
  const c = await call('POST','/campaigns',{name:'Teste',audience:['carteira'],template:'Olá.'},undefined,201);
  const p = await call('POST','/campaigns/preview',{id:c.id,revision:c.revision});
  await call('POST','/campaigns/'+c.id+'/enqueue',{revision:c.revision,preview_token:p.preview_token});
  await as('legacy',run);
  time += 60*60*1000;
  assert.equal((await call('GET','/dispatch/health')).oldest_pending_age_seconds,3600);
});

test('saúde calcula a pendência mais antiga sem falhar com fila grande',async () => {
  const items = Array.from({length:200000},(_,id) => ({id:String(id),status:'pendente',next_attempt_at:'2026-12-07T10:59:00.000Z'}));
  const storage = {transaction:run => run({crmCampaignItems:{list:async () => items},crmEvents:{list:async () => []}})};
  const health = createDispatchHealth({storage,now:() => new Date('2026-12-07T11:00:00Z')});
  const result = await health();
  assert.equal(result.counts.pendente,items.length);
  assert.equal(result.oldest_pending_age_seconds,60);
});
