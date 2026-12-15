import test from 'node:test';
import assert from 'node:assert/strict';
import { reasoningEffortFor } from './modelReasoning.js';

test('flash-lite usa minimal (none dá 400 no endpoint OpenAI do Gemini)', () => {
  assert.equal(reasoningEffortFor('gemini-3.5-flash-lite'), 'minimal');
  assert.equal(reasoningEffortFor('gemini-2.5-flash-lite'), 'minimal');
  assert.equal(reasoningEffortFor('GEMINI-3.1-FLASH-LITE'), 'minimal');
});

test('flash e demais modelos seguem com none (comportamento de antes)', () => {
  assert.equal(reasoningEffortFor('gemini-3.5-flash'), 'none');
  assert.equal(reasoningEffortFor('gemini-3.6-flash'), 'none');
  assert.equal(reasoningEffortFor(undefined), 'none');
  assert.equal(reasoningEffortFor(''), 'none');
});
