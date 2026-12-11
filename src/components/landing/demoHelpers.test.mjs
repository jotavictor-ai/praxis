import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APP_INSIDE_TABS,
  FAQ_ITEMS,
  classifyDemoError,
  nextTabIndex,
  screenAltText,
} from './demoHelpers.js';

test('classifyDemoError mapeia codigos do FROZEN para as frases do COPY', () => {
  assert.deepEqual(
    classifyDemoError({ status: 409, body: { code: 'already_signed_in' } }),
    { action: 'navigate_app', message: '' },
  );
  assert.deepEqual(
    classifyDemoError({ status: 403, body: { code: 'demo_disabled' } }),
    { action: 'disable_demo', message: '' },
  );
  assert.deepEqual(
    classifyDemoError({ status: 429, body: { code: 'demo_busy', retry_after_seconds: 60 } }),
    { action: 'error', message: 'Muita gente testando agora. Tente de novo em alguns minutos.' },
  );
  assert.deepEqual(
    classifyDemoError({ status: 503, body: { code: 'demo_unavailable' } }),
    { action: 'error', message: 'Não deu para abrir a demonstração agora. Tente de novo.' },
  );
  assert.deepEqual(
    classifyDemoError(new Error('Falha de rede')),
    { action: 'error', message: 'Não deu para abrir a demonstração agora. Tente de novo.' },
  );
});

test('nextTabIndex navega abas por teclado com volta nas pontas', () => {
  assert.equal(nextTabIndex(0, 'ArrowRight', 6), 1);
  assert.equal(nextTabIndex(5, 'ArrowRight', 6), 0);
  assert.equal(nextTabIndex(0, 'ArrowLeft', 6), 5);
  assert.equal(nextTabIndex(2, 'ArrowDown', 6), 3);
  assert.equal(nextTabIndex(0, 'ArrowUp', 6), 5);
  assert.equal(nextTabIndex(3, 'Home', 6), 0);
  assert.equal(nextTabIndex(1, 'End', 6), 5);
  assert.equal(nextTabIndex(2, 'Enter', 6), null);
});

test('APP_INSIDE_TABS e FAQ_ITEMS seguem ordem, textos e regra de zero travessao', () => {
  assert.deepEqual(
    APP_INSIDE_TABS.map((t) => t.slug),
    ['hoje', 'habitos', 'tarefas', 'financas', 'negocios', 'praxia'],
  );
  assert.equal(screenAltText(APP_INSIDE_TABS[0]), 'Tela Hoje do Praxis com dados de exemplo');
  assert.equal(screenAltText(APP_INSIDE_TABS[5]), 'Tela praxIA do Praxis com dados de exemplo');
  assert.equal(FAQ_ITEMS.length, 6);
  const allCopy = [
    ...APP_INSIDE_TABS.flatMap((t) => [t.label, t.title, t.description, screenAltText(t)]),
    ...FAQ_ITEMS.flatMap((f) => [f.question, f.answer]),
  ].join('\n');
  assert.equal(/[\u2014\u2013]/.test(allCopy), false);
});
