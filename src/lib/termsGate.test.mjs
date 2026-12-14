import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearTermsRequired,
  getRequiredTermsVersion,
  markTermsRequired,
  subscribeTermsRequired,
} from './termsGate.js';

test('termsGate notifica ouvintes e guarda versão exigida até limpar', () => {
  clearTermsRequired();
  const seen = [];
  const off = subscribeTermsRequired((payload) => seen.push(payload));
  try {
    markTermsRequired({ required_version: '2026-12-14-rascunho' });
    assert.equal(getRequiredTermsVersion(), '2026-12-14-rascunho');
    assert.deepEqual(seen, [{ required_version: '2026-12-14-rascunho' }]);
    clearTermsRequired();
    assert.equal(getRequiredTermsVersion(), null);
  } finally {
    off();
  }
});
