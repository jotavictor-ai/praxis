import assert from 'node:assert/strict';
import test from 'node:test';
import {
  IDENTITY_NOT_LINKED_MESSAGE,
  mapAuthApiError,
  mapFirebaseAuthError,
} from './authErrors.js';

test('mapFirebaseAuthError traduz erros comuns em português sem termos técnicos', () => {
  const cases = [
    ['auth/popup-closed-by-user', /fechada/i],
    ['auth/popup-blocked', /bloqueou/i],
    ['auth/weak-password', /fraca/i],
    ['auth/email-already-in-use', /em uso/i],
    ['auth/network-request-failed', /internet|conexão/i],
    ['auth/invalid-credential', /incorretos/i],
  ];
  for (const [code, pattern] of cases) {
    const msg = mapFirebaseAuthError({ code });
    assert.match(msg, pattern, code);
    assert.doesNotMatch(msg, /firebase|token|jwt|api|sdk/i, `sem jargão em ${code}`);
  }
});

test('mapAuthApiError cobre todos os códigos do FROZEN seção 8 e 12 sem jargão técnico', () => {
  assert.equal(
    mapAuthApiError({ status: 404, body: { code: 'identity_not_linked' } }).message,
    IDENTITY_NOT_LINKED_MESSAGE,
  );

  const unverified = mapAuthApiError({ status: 403, body: { code: 'email_unverified' } });
  assert.equal(unverified.canResendVerification, true);
  assert.match(unverified.message, /confirmado/i);

  const codes = [
    [403, 'signup_closed'],
    [503, 'firebase_disabled'],
    [429, 'rate_limited'],
    [401, 'invalid_token'],
    [400, 'terms_required'],
    [403, 'reauth_failed'],
    [403, 'reauth_required'],
    [409, 'identity_in_use'],
    [409, 'already_linked'],
    [409, 'last_login_method'],
    [403, 'owner_cannot_delete'],
    [400, 'confirm_required'],
    [403, 'provider_not_allowed'],
  ];

  for (const [status, code] of codes) {
    const mapped = mapAuthApiError({ status, body: { code } });
    assert.equal(mapped.code, code);
    assert.ok(mapped.message.length > 10, code);
    assert.doesNotMatch(mapped.message, /firebase|token|jwt|mcp|api/i, `sem jargão em ${code}`);
  }
});

test('mapAuthApiError diferencia reauth_failed em confirmação por senha', () => {
  const mapped = mapAuthApiError(
    { status: 403, body: { code: 'reauth_failed' } },
    { context: 'password_reauth' },
  );
  assert.match(mapped.message, /Senha incorreta/i);
});
