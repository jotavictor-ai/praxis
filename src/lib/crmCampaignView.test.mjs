import test from 'node:test';
import assert from 'node:assert/strict';
import { campaignStates, crmChannelPolicy, itemStates, when, estimateLabel, waitLabel } from './crmCampaignView.js';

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

test('crmChannelPolicy restringe modo real e menção ao João apenas ao titular (FROZEN 7)', () => {
  const ownerReal = crmChannelPolicy({ legacy_owner: true, is_demo: false }, 'real');
  assert.equal(ownerReal.allowReal, true);
  assert.equal(ownerReal.effectiveServerMode, 'real');

  const ownerSim = crmChannelPolicy({ legacy_owner: true, is_demo: false }, 'simulado');
  assert.equal(ownerSim.allowReal, false);
  assert.equal(ownerSim.title, 'Envio real travado:');
  assert.match(ownerSim.description, /João/);

  for (const mode of ['real', 'simulado']) {
    const guest = crmChannelPolicy({ legacy_owner: false, is_demo: false }, mode);
    assert.equal(guest.allowReal, false);
    assert.equal(guest.effectiveServerMode, 'simulado');
    assert.doesNotMatch(`${guest.title} ${guest.description}`, /João|ativar|Envio real/i);
  }

  const demo = crmChannelPolicy({ legacy_owner: false, is_demo: true }, 'real');
  assert.equal(demo.allowReal, false);
  assert.equal(demo.effectiveServerMode, 'simulado');
  assert.doesNotMatch(`${demo.title} ${demo.description}`, /João|ativar|Envio real/i);
});
