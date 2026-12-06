import test from 'node:test';
import assert from 'node:assert/strict';
import { planNext, estimateDispatch, resolveAudience, renderMessage, paceMs, normalizeAudience, wantsToStop } from './crmDispatch.js';

const now = new Date('2026-12-05T13:00:00Z'); // sábado, 10h em Fortaleza
const plan = (at, opts) => planNext({now:new Date(at), ...opts});
const phone = n => '+55' + '11' + '9' + String(n).padStart(8,'0');
test('público combina filtros por E e usa a regra de positivação e frescor da carteira', () => {
  const accounts = ['a','b','c','d'].map(id => ({id,name:id,in_portfolio:Number(id !== 'd'),tags_json:'["revisao"]'}));
  const contacts = accounts.map((a,i) => ({id:a.id,account_id:a.id,phone:phone(i)}));
  const purchase = (account_id,period,source,amount_cents) => ({account_id,period,source,amount_cents});
  const purchases = [purchase('a','2026-08','demanda',1), purchase('a','2026-09','demanda',1),
    purchase('b','2026-11','demanda',1), purchase('c','2026-12','faturado',1)];
  const selected = filters => resolveAudience({accounts,contacts,purchases,filters,now}).included.map(a => a.account_id);
  assert.deepEqual(selected(['carteira']),['a','b','c']);
  assert.deepEqual(selected(['etiqueta:REVISÃO']),['a','b','c','d']);
  assert.deepEqual(selected(['nao_positivou']),['a','b']);
  assert.deepEqual(selected(['nao_positivou','esfriou','etiqueta:revisao']),['a']);
  assert.throws(() => normalizeAudience(['qualquer']),/filtro/i);
});
test('prévia escolhe um contato por conta e explica cada exclusão', () => {
  const accounts = Array.from('abcdef',id => ({id,name:id,in_portfolio:1,tags_json:'[]'}));
  const contact = (account_id,id,fields) => ({account_id,id,phone:phone(1),...fields});
  const contacts = [contact('a','2',{is_primary:1,blocked:1}),contact('a','1',{}),contact('a','3',{}),
    contact('b','4',{is_primary:1}),contact('b','0',{}),contact('c','5',{blocked:1}),
    contact('d','6',{phone:'inválido'}),contact('f','7',{})];
  const {included,excluded} = resolveAudience({accounts,contacts,purchases:[],filters:['carteira'],openAccountIds:new Set(['f']),now});
  assert.deepEqual(included.map(a => a.contact_id),['1','4']);
  assert.deepEqual(excluded.map(a => a.reason),['bloqueado','telefone_invalido','sem_contato','ja_na_fila']);
});
test('mensagem expande nome e loja literalmente, valida as chaves e limita o texto renderizado', () => {
  assert.equal(renderMessage('Olá, {nome}! {loja} / {nome}', 'Contato de teste','$&'), 'Olá, Contato! $& / Contato');
  assert.equal(renderMessage('{nome}',null,'Conta de teste'),'Conta de teste');
  assert.equal(renderMessage('{loja}',null,'a'.repeat(1000)).length,1000);
  for (const template of [' ','{outra}','{nome','a}','{{nome}}']) assert.throws(() => renderMessage(template,null,'a'),/mensagem|variável|chave/i);
  assert.throws(() => renderMessage('{loja}',null,'a'.repeat(1001)),/1000/);
});
test('janela abre às 08h e fecha às 18h, inclusive sábado, domingo e virada do dia local', () => {
  assert.deepEqual(plan('2026-12-05T20:59:59Z'),{action:'enviar',at:'2026-12-05T20:59:59.000Z',reason:'ritmo'});
  for (const at of ['2026-12-05T21:00:00Z','2026-12-06T15:00:00Z','2026-12-07T02:59:59Z','2026-12-07T10:59:59Z']) {
    assert.deepEqual(plan(at),{action:'esperar',at:'2026-12-07T11:00:00.000Z',reason:'janela_fechada'});
  }
  assert.equal(plan('2026-12-07T11:00:00Z').action,'enviar');
});
test('teto é por dia local e ritmo nunca empurra envio para fora da janela', () => {
  assert.equal(planNext({now,sentToday:199}).action,'enviar');
  for (const sentToday of [200,201]) assert.deepEqual(planNext({now,sentToday}),{
    action:'esperar',reason:'teto_do_dia',at:'2026-12-07T11:00:00.000Z'});
  assert.equal(paceMs(() => 0),1000);
  assert.equal(paceMs(() => 1),2000);
  assert.deepEqual(planNext({now,lastSentAt:now,random:() => 0.5}),{action:'esperar',reason:'ritmo',at:'2026-12-05T13:00:01.500Z'});
  assert.equal(plan('2026-12-05T20:59:59.500Z',{lastSentAt:'2026-12-05T20:59:59Z',random:() => 1}).at,'2026-12-07T11:00:00.000Z');
  assert.deepEqual(planNext({now,hasPending:false}),{action:'esperar',at:null,reason:'nada_na_fila'});
});
test('estimativa atravessa teto e fim de semana e leva em conta o ritmo', () => {
  const e = estimateDispatch({now,count:3,sentToday:199});
  assert.equal(e.continues_at,'2026-12-07T11:00:00.000Z');
  assert.equal(e.reason,'teto_do_dia');
  assert.equal(e.finish_at,'2026-12-07T11:00:01.500Z');
});
test('pedido para parar exige palavra inteira e ignora caixa e acento', () => {
  for (const text of ['PARAR.','Sair!','Pare, por favor','NÃO QUERO','nao quero','descadastrar']) assert.ok(wantsToStop(text));
  for (const text of ['separar','preparar','apareceu','sairemos','descadastraria']) assert.equal(wantsToStop(text),false);
});
