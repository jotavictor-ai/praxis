import assert from 'node:assert/strict';
import test from 'node:test';
import { chartMoney } from './businessMoney.js';

test('valor do gráfico mantém centavos, agrupamento brasileiro, sinal e zero real', () => {
  assert.equal(chartMoney(123400), 'R$ 1.234');
  assert.equal(chartMoney(123450), 'R$ 1.234,50');
  assert.equal(chartMoney(-45), '−R$ 0,45');
  assert.equal(chartMoney(0), 'R$ 0');
});

test('eixo curto mostra milhares e milhões sem mudar o valor guardado', () => {
  assert.equal(chartMoney(123400, { compact: true }), 'R$ 1,2 mil');
  assert.equal(chartMoney(-250000000, { compact: true }), '−R$ 2,5 mi');
});

test('ocultar valores mascara também a escala e dado ausente fica sem dado', () => {
  assert.equal(chartMoney(123400, { hidden: true, compact: true }), 'R$ •••••');
  for (const value of [null, undefined, NaN, '0', 0.5]) assert.equal(chartMoney(value), 'sem dado');
});
