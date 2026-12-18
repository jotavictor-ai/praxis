import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CORE_PRAXIA_CHIPS,
  MODULE_PRAXIA_CHIPS,
  buildPraxiaQuestionChips,
} from './praxiaChips.js';

const legacyUser = {
  id: 'legacy',
  legacy_owner: true,
  access: { plan: 'interno', enforced: false, entitlements: [], read_only: [] },
};

const freeUser = {
  id: 'u-free',
  legacy_owner: false,
  access: { plan: 'free', enforced: true, entitlements: ['core', 'praxia_basic'], read_only: [] },
};

const businessUser = {
  id: 'u-biz',
  legacy_owner: false,
  access: {
    plan: 'business',
    enforced: true,
    entitlements: ['core', 'praxia_basic', 'praxia_plus', 'finance_full', 'business', 'crm', 'content'],
    read_only: [],
  },
};

test('conta sem módulos extras recebe exatamente os 4 chips centrais de rotina', () => {
  const chips = buildPraxiaQuestionChips({
    user: freeUser,
    enabledModules: {
      hoje: true,
      'habitos-tarefas': true,
      foco: true,
      financas: false,
      negocios: false,
    },
  });

  assert.equal(chips.length, 4);
  assert.deepEqual(
    chips.map((c) => c.label),
    [
      'Como estão meus hábitos esta semana?',
      'O que tenho hoje?',
      'Qual tarefa está atrasada?',
      'Como foi meu foco?',
    ],
  );
  assert.ok(chips.every((c) => c.mode === 'send' && c.text === c.label));
});

test('chip de finanças só entra quando o módulo financas está ativo na conta', () => {
  const withFinance = buildPraxiaQuestionChips({
    user: freeUser,
    enabledModules: { foco: true, financas: true, negocios: false },
  });
  assert.equal(withFinance.length, 5);
  assert.ok(withFinance.some((c) => c.moduleId === 'financas'), 'deve incluir chip de finanças');
  assert.equal(withFinance.some((c) => c.moduleId === 'negocios'), false, 'não inclui negócios');

  const withoutFinance = buildPraxiaQuestionChips({
    user: freeUser,
    enabledModules: { foco: true, financas: false, negocios: false },
  });
  assert.equal(withoutFinance.some((c) => c.moduleId === 'financas'), false);
});

test('chip de negócios só entra quando o módulo negocios está ativo E liberado no plano', () => {
  // Conta Free com negocios marcado true no mapa, mas bloqueado pelo plano Business -> NÃO entra
  const freeBlocked = buildPraxiaQuestionChips({
    user: freeUser,
    enabledModules: { foco: true, financas: true, negocios: true },
  });
  assert.equal(freeBlocked.some((c) => c.moduleId === 'negocios'), false, 'conta Free não vê chip de negócios');
  assert.equal(freeBlocked.length, 5);

  // Conta Business com finanças e negócios ativos -> 6 chips (limite máximo)
  const bizAll = buildPraxiaQuestionChips({
    user: businessUser,
    enabledModules: { foco: true, financas: true, negocios: true },
  });
  assert.equal(bizAll.length, 6);
  assert.ok(bizAll.some((c) => c.moduleId === 'financas'));
  assert.ok(bizAll.some((c) => c.moduleId === 'negocios'));

  // Titular legado com negócios desligado nas preferências -> não mostra chip de negócios
  const legacyNoBiz = buildPraxiaQuestionChips({
    user: legacyUser,
    enabledModules: { foco: true, financas: true, negocios: false },
  });
  assert.equal(legacyNoBiz.length, 5);
  assert.equal(legacyNoBiz.some((c) => c.moduleId === 'negocios'), false);
});

test('quando foco está desligado, substitui por chip alternativo e mantém entre 4 e 6 chips', () => {
  const noFocus = buildPraxiaQuestionChips({
    user: freeUser,
    enabledModules: { foco: false, financas: false, negocios: false },
  });
  assert.equal(noFocus.length, 4);
  assert.equal(noFocus.some((c) => c.id === 'foco'), false);
  assert.ok(noFocus.some((c) => c.id === 'adiamentos'));
});

test('chips são curtos, em português direto, sem travessão e sem termo técnico', () => {
  const all = [...CORE_PRAXIA_CHIPS, ...Object.values(MODULE_PRAXIA_CHIPS)];
  for (const chip of all) {
    assert.ok(chip.label.length <= 42, `chip curto (<= 42 chars): "${chip.label}"`);
    assert.equal(/[\u2014\u2013]/.test(chip.label), false, 'sem travessão');
    assert.equal(/\b(mcp|api|token|endpoint|dashboard|skeleton)\b/i.test(chip.label), false, 'sem termo técnico');
  }
});
