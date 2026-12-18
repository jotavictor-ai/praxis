import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyFailure, failureMessage, kindFromStatus } from './apiFailure.js';

test('cada status vira uma causa diferente', () => {
  assert.equal(kindFromStatus(401), 'session');
  assert.equal(kindFromStatus(403), 'forbidden');
  assert.equal(kindFromStatus(404), 'not_found');
  assert.equal(kindFromStatus(500), 'server');
  assert.equal(kindFromStatus(503), 'server');
  assert.equal(kindFromStatus(422), 'client');
  assert.equal(kindFromStatus(200), 'unknown');
});

test('erro de pedido usa a explicação do servidor; sem ela, o texto de reserva', async () => {
  const { failureMessage } = await import('./apiFailure.js');
  const msg = 'A peça mudou desde a sua leitura. Confira a ficha atualizada.';
  assert.equal(failureMessage({ status: 409, body: { error: 'REVISION_CHANGED', message: msg } }, 'reserva'), msg);
  assert.equal(failureMessage({ status: 409, body: { error: 'X' } }, 'reserva'), 'reserva');
  assert.equal(failureMessage({ status: 500, body: { message: 'stack interno' } }, 'reserva'), 'O servidor falhou ao salvar. Tente de novo.');
});

test('a causa marcada pelo cliente vale mais que o status', () => {
  assert.equal(classifyFailure({ kind: 'offline' }), 'offline');
  assert.equal(classifyFailure({ kind: 'network', status: 500 }), 'network');
  assert.equal(classifyFailure({ status: 401 }), 'session');
  assert.equal(classifyFailure(new Error('qualquer')), 'unknown');
  assert.equal(classifyFailure(null), 'unknown');
});

test('mensagens distintas por causa; o genérico só cobre o desconhecido', () => {
  const kinds = ['session', 'forbidden', 'offline', 'network', 'not_found', 'server'];
  const messages = kinds.map((kind) => failureMessage({ kind }, 'GENÉRICO'));
  assert.equal(new Set(messages).size, kinds.length);
  assert.ok(messages.every((message) => message !== 'GENÉRICO'));
  assert.equal(failureMessage({ status: 422 }, 'GENÉRICO'), 'GENÉRICO');
  assert.equal(failureMessage(new Error('x'), 'GENÉRICO'), 'GENÉRICO');
});

test('falha de servidor mostra a referência curta do pedido', () => {
  assert.match(failureMessage({ status: 500, requestId: 'abcdef1234567890' }), /\(ref\. abcdef12\)$/);
  assert.doesNotMatch(failureMessage({ status: 403, requestId: 'abcdef1234567890' }), /ref\./);
});

test('códigos de plano e cobrança devolvem texto humano em português sem termo técnico', () => {
  assert.equal(kindFromStatus(402), 'plan_required');
  assert.equal(
    failureMessage({ status: 402, body: { code: 'plan_required', required_plan: 'business' } }),
    'Este recurso faz parte do plano Business.',
  );
  assert.match(
    failureMessage({ status: 402, body: { code: 'plan_required', required_plan: 'pro', read_only: true } }),
    /reativar o plano Pro/,
  );

  const codes = [
    'billing_disabled',
    'invalid_document',
    'already_subscribed',
    'no_subscription',
    'internal_plan',
    'demo_account',
  ];
  for (const code of codes) {
    const msg = failureMessage({ status: 400, body: { code } }, 'GENÉRICO');
    assert.notEqual(msg, 'GENÉRICO', `código ${code} precisa de texto próprio`);
    assert.equal(
      /\b(mcp|api|token|endpoint|webhook|preset|firebase|asaas|json|oauth|402|entitlement)\b/i.test(msg),
      false,
      `sem termo técnico em ${code}: "${msg}"`,
    );
  }
});
