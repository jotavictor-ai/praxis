import test from 'node:test';
import assert from 'node:assert/strict';
import { formatCpfCnpj, isValidCnpj, isValidCpf, stripDocument, validateCpfCnpj } from './cpfCnpj.js';

test('formata progressivamente CPF e CNPJ e corta em 14 dígitos', () => {
  assert.equal(formatCpfCnpj('52998224725'), '529.982.247-25');
  assert.equal(formatCpfCnpj('529982'), '529.982');
  assert.equal(formatCpfCnpj('11222333000181'), '11.222.333/0001-81');
  assert.equal(stripDocument('11.222.333/0001-81999'), '11222333000181');
});

test('valida dígitos verificadores de CPF e CNPJ e rejeita sequências repetidas', () => {
  assert.equal(isValidCpf('52998224725'), true);
  assert.equal(isValidCpf('529.982.247-25'), true);
  assert.equal(isValidCpf('52998224726'), false);
  assert.equal(isValidCpf('11111111111'), false);
  assert.equal(isValidCpf('00000000000'), false);

  assert.equal(isValidCnpj('11222333000181'), true);
  assert.equal(isValidCnpj('11.222.333/0001-81'), true);
  assert.equal(isValidCnpj('11222333000182'), false);
  assert.equal(isValidCnpj('00000000000000'), false);
});

test('validateCpfCnpj devolve mensagens claras em português', () => {
  assert.equal(validateCpfCnpj('').valid, false);
  assert.match(validateCpfCnpj('').error, /CPF ou CNPJ/);
  assert.match(validateCpfCnpj('12345').error, /incompleto/i);
  assert.match(validateCpfCnpj('11111111111').error, /inválido/i);
  assert.match(validateCpfCnpj('112223330001').error, /CNPJ incompleto/i);
  assert.match(validateCpfCnpj('11222333000182').error, /CNPJ inválido/i);

  assert.deepEqual(validateCpfCnpj('529.982.247-25'), {
    valid: true,
    type: 'cpf',
    digits: '52998224725',
    error: null,
  });
  assert.deepEqual(validateCpfCnpj('11.222.333/0001-81'), {
    valid: true,
    type: 'cnpj',
    digits: '11222333000181',
    error: null,
  });
});
