import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

test('CI executa o E2E crítico na pilha descartável sem provedor', () => {
  const workflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const stack = readFileSync(new URL('../scripts/e2e-local-stack.mjs', import.meta.url), 'utf8');
  assert.match(workflow, /node scripts\/e2e-local-stack\.mjs -- .*playwright test e2e\/critical-local\.spec\.js/);
  assert.match(stack, /OPENAI_API_KEY:\s*''/);
  assert.match(stack, /GEMINI_API_KEY:\s*''/);
  assert.match(stack, /FORJA_TRANSCRIBE_PYTHON:\s*'\/bin\/false'/);
  assert.match(stack, /PRAXIS_CRM_SEND_MODE:\s*'simulado'/);
});
