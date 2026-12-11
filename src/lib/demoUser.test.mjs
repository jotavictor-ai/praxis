import test from 'node:test';
import assert from 'node:assert/strict';
import { isDemoUser, usesNeutralLabels } from './demoUser.js';

test('isDemoUser aceita is_demo e o usuário demo antigo', () => {
  assert.equal(isDemoUser({ is_demo: true }), true);
  assert.equal(isDemoUser({ username: 'demo' }), true);
  assert.equal(isDemoUser({ username: 'jota', is_demo: false }), false);
  assert.equal(isDemoUser(null), false);
});

test('rótulos neutros para demo e conta não legada, nunca para o titular', () => {
  assert.equal(usesNeutralLabels({ is_demo: true, legacy_owner: false }), true);
  assert.equal(usesNeutralLabels({ legacy_owner: false }), true);
  assert.equal(usesNeutralLabels({ legacy_owner: true }), false);
  assert.equal(usesNeutralLabels(null), false);
});
