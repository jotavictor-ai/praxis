// Paridade Landing × servidor (Fase 4, item 4.3): o que a vitrine promete de cada plano é o mesmo texto
// que o servidor entrega para a tela de Assinatura. Mudou um lado, mude o outro. A Landing nunca mostra preço
// enquanto os preços não forem confirmados pelo João (confirmed: false no catálogo).
import test from 'node:test';
import assert from 'node:assert/strict';
import { PLAN_CATALOG } from './lib/plans.js';
import { LANDING_PLANS } from '../src/content/landing/plans.js';

test('Landing e servidor têm os mesmos planos, nomes, frases e itens', () => {
  assert.deepEqual(LANDING_PLANS.map((p) => p.id), ['free', 'pro', 'business']);
  for (const landing of LANDING_PLANS) {
    const server = PLAN_CATALOG[landing.id];
    assert.ok(server, `plano ${landing.id} existe no servidor`);
    assert.equal(landing.name, server.name, `nome de ${landing.id}`);
    assert.equal(landing.tagline, server.tagline, `frase de ${landing.id}`);
    assert.deepEqual(landing.highlights, [...server.highlights], `itens de ${landing.id}`);
  }
});

test('Landing não carrega preço enquanto o catálogo não estiver confirmado', () => {
  const confirmed = ['free', 'pro', 'business'].every((id) => PLAN_CATALOG[id].confirmed === true);
  for (const landing of LANDING_PLANS) {
    if (!confirmed) {
      assert.equal('prices' in landing, false, `${landing.id} sem preço na Landing`);
      assert.doesNotMatch(JSON.stringify(landing), /R\$|\d+,\d{2}/, `${landing.id} sem valor em reais`);
    }
  }
});
