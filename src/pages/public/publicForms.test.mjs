import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INTEREST_OPTIONS,
  formatInviteExpiry,
  mapAccessRequestError,
  mapAcceptInviteError,
  suggestUsername,
  validateAcceptInvite,
  validateAcceptInviteEmail,
  validateAccessRequest,
} from './publicForms.js';

test('INTEREST_OPTIONS segue exatamente os 5 ids do FROZEN e rotulos do COPY', () => {
  assert.deepEqual(
    INTEREST_OPTIONS.map((o) => o.id),
    ['rotina', 'trabalho', 'dinheiro', 'estudos', 'negocio'],
  );
  assert.deepEqual(
    INTEREST_OPTIONS.map((o) => o.label),
    ['Rotina', 'Trabalho', 'Dinheiro', 'Estudos', 'Negócio'],
  );
});

test('validateAccessRequest valida nome (2..80) e contato (5..120) com mensagens do COPY', () => {
  assert.deepEqual(validateAccessRequest({ name: 'A', contact: '123' }), {
    name: 'Escreva seu nome, com 2 letras ou mais.',
    contact: 'Deixe um e-mail ou WhatsApp para a gente responder.',
  });
  assert.deepEqual(validateAccessRequest({ name: '  Maria Souza  ', contact: 'maria@exemplo.com' }), {});
  assert.deepEqual(validateAccessRequest({ name: 'x'.repeat(81), contact: 'y'.repeat(121) }), {
    name: 'Escreva seu nome, com 2 letras ou mais.',
    contact: 'Deixe um e-mail ou WhatsApp para a gente responder.',
  });
});

test('mapAccessRequestError cobre todos os codigos do FROZEN', () => {
  assert.deepEqual(mapAccessRequestError({ status: 400, body: { code: 'invalid_name' } }), {
    field: 'name',
    message: 'Escreva seu nome, com 2 letras ou mais.',
  });
  assert.deepEqual(mapAccessRequestError({ status: 400, body: { code: 'invalid_contact' } }), {
    field: 'contact',
    message: 'Deixe um e-mail ou WhatsApp para a gente responder.',
  });
  assert.deepEqual(mapAccessRequestError({ status: 429, body: { code: 'requests_busy' } }), {
    field: 'form',
    message: 'Muitos pedidos agora. Tente de novo em alguns minutos.',
  });
  assert.deepEqual(mapAccessRequestError({ status: 503, body: { code: 'requests_full' } }), {
    field: 'form',
    message: 'A fila de convites está cheia. Tente de novo em alguns dias.',
  });
  assert.deepEqual(mapAccessRequestError({ status: 403, body: { code: 'requests_disabled' } }), {
    field: 'form',
    message: 'Os pedidos de convite estão fechados agora.',
  });
  assert.deepEqual(mapAccessRequestError(new Error('offline')), {
    field: 'form',
    message: 'Não deu para enviar agora. Tente de novo.',
  });
});

test('suggestUsername gera usuario minusculo, sem acento e sem espaco', () => {
  assert.equal(suggestUsername('Maria'), 'maria');
  assert.equal(suggestUsername('Maria Souza'), 'maria.souza');
  assert.equal(suggestUsername('João Victor'), 'joao.victor');
  assert.equal(suggestUsername('  Ávila-Céu  '), 'avila-ceu');
  assert.equal(suggestUsername('A!@#B'), 'ab');
});

test('validateAcceptInvite e mapAcceptInviteError cobrem todos os codigos', () => {
  assert.deepEqual(
    validateAcceptInvite({ displayName: '', username: 'ab', password: '123' }),
    {
      display_name: 'Escreva como quer ser chamado.',
      username: 'Use de 3 a 32 letras minúsculas, números, ponto, hífen ou sublinhado.',
      password: 'A senha precisa de pelo menos 10 caracteres.',
    },
  );
  assert.deepEqual(
    validateAcceptInvite({ displayName: 'Maria Souza', username: 'maria.souza', password: 'uma-senha-segura' }),
    {},
  );
  assert.equal(mapAcceptInviteError({ status: 404, body: { code: 'invite_invalid' } }).action, 'invalid_invite');
  assert.deepEqual(mapAcceptInviteError({ status: 409, body: { code: 'username_taken' } }), {
    action: 'error',
    field: 'username',
    message: 'Esse usuário já existe. Tente outro.',
  });
  assert.deepEqual(mapAcceptInviteError({ status: 400, body: { code: 'invalid_username' } }), {
    action: 'error',
    field: 'username',
    message: 'Use de 3 a 32 letras minúsculas, números, ponto, hífen ou sublinhado.',
  });
  assert.deepEqual(mapAcceptInviteError({ status: 400, body: { code: 'weak_password' } }), {
    action: 'error',
    field: 'password',
    message: 'A senha precisa de pelo menos 10 caracteres.',
  });
  assert.deepEqual(mapAcceptInviteError({ status: 400, body: { code: 'invalid_display_name' } }), {
    action: 'error',
    field: 'display_name',
    message: 'Escreva como quer ser chamado.',
  });
  assert.deepEqual(mapAcceptInviteError({ status: 429, body: { code: 'invite_busy' } }), {
    action: 'error',
    field: 'form',
    message: 'Muitas tentativas. Espere alguns minutos.',
  });
  assert.deepEqual(mapAcceptInviteError({ status: 400, body: { code: 'terms_required' } }), {
    action: 'error',
    field: 'form',
    message: 'Aceite os Termos de uso e a Política de privacidade para continuar.',
  });
  assert.deepEqual(mapAcceptInviteError(new Error('network')), {
    action: 'error',
    field: 'form',
    message: 'Não deu para criar agora. Tente de novo.',
  });
});

test('validateAcceptInviteEmail valida formato de e-mail e senha de pelo menos 8 caracteres', () => {
  assert.deepEqual(
    validateAcceptInviteEmail({ displayName: 'Maria', email: 'invalido', password: '123' }),
    {
      email: 'Confira o formato do e-mail.',
      email_password: 'A senha precisa de pelo menos 8 caracteres.',
    },
  );
  assert.deepEqual(
    validateAcceptInviteEmail({ displayName: 'Maria', email: 'maria@exemplo.com', password: 'senha-segura' }),
    {},
  );
});

test('formatInviteExpiry formata dd/mm em America/Fortaleza (UTC-3)', () => {
  assert.equal(formatInviteExpiry('2026-12-18T15:00:00.000Z'), '18/12');
  // 01:30 UTC ainda e 22:30 do dia anterior em Fortaleza.
  assert.equal(formatInviteExpiry('2026-12-18T01:30:00.000Z'), '17/12');
  assert.equal(formatInviteExpiry('invalida'), '');
});
