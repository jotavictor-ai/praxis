import test from 'node:test';
import assert from 'node:assert/strict';
import { campaignStates, itemStates, when, estimateLabel, waitLabel } from './crmCampaignView.js';

test('campanha e item incertos pedem conferência antes de novo envio', () => {
  assert.equal(campaignStates.incerta, 'Resultado incerto');
  assert.equal(itemStates.incerto, 'Resultado incerto');
  assert.match(waitLabel({status:'incerta'}), /Confira no canal/);
});
import { messageError,renderMessage } from './apiShared/crmMessage.js';

test('horários e previsão usam o dia de Fortaleza, inclusive na madrugada UTC', () => {
  const now = '2026-12-06T02:30:00Z', at = '2026-12-07T11:00:00Z';
  assert.equal(when(at,now),'segunda às 08:00');
  assert.equal(estimateLabel({now,estimate:{continues_at:at,finish_at:at,reason:'teto_do_dia'}}),'Continua segunda às 08:00 (teto de 200).');
  assert.equal(waitLabel({status:'rodando',wait_reason:'janela_fechada',now,next_send_at:at}),'Fora da janela: volta segunda às 08:00.');
});
test('o editor usa a validação e o limite do texto renderizado da API', () => {
  assert.match(messageError('{data}'),/Variável/); assert.match(messageError('{nome'),/chaves/);
  assert.equal(renderMessage('Oi, {nome}.',null,'Conta de teste'),'Oi, Conta de teste.');
  assert.throws(() => renderMessage('{loja}{loja}',null,'a'.repeat(501)),/1000/);
});
