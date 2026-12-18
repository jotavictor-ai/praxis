import test from 'node:test';
import assert from 'node:assert/strict';
import { MODULE_CATALOG } from './modules.js';
import {
  AI_MODES,
  ALWAYS_ON_ONBOARDING_MODULES,
  DEFAULT_GOAL_IDS,
  NEVER_ONBOARDING_MODULES,
  ONBOARDING_GOALS,
  aiModeLabel,
  defaultSkipModulesMap,
  effectiveGoalIds,
  getGoalPlanBadge,
  goalIdsToModulesMap,
  normalizeAiMode,
  normalizeGoalIds,
  summarizeActiveModules,
} from './onboardingGoals.js';

test('tabela de objetivos da seção 7.2 tem os 8 ids e textos exatos', () => {
  assert.deepEqual(
    ONBOARDING_GOALS.map((g) => [g.id, g.label]),
    [
      ['rotina', 'Rotina e hábitos'],
      ['tarefas', 'Tarefas do dia a dia'],
      ['estudos', 'Estudos'],
      ['metas', 'Metas e projetos pessoais'],
      ['dinheiro', 'Meu dinheiro'],
      ['ideias', 'Ideias e anotações'],
      ['trabalho', 'Trabalho e clientes'],
      ['conteudo', 'Criar conteúdo'],
    ],
  );
  assert.deepEqual(DEFAULT_GOAL_IDS, ['rotina']);
  assert.deepEqual(ALWAYS_ON_ONBOARDING_MODULES, ['hoje', 'habitos-tarefas', 'configuracoes', 'historico', 'praxis-ia']);
  assert.deepEqual(NEVER_ONBOARDING_MODULES, ['frentes', 'jota-fit']);
  assert.deepEqual(AI_MODES.map((m) => m.id), ['own', 'praxia', 'manual']);
});

test('sem marcar nenhum objetivo aplica padrão rotina e cobre o catálogo inteiro', () => {
  assert.deepEqual(effectiveGoalIds([]), ['rotina']);
  assert.deepEqual(effectiveGoalIds(null), ['rotina']);
  assert.deepEqual(effectiveGoalIds(['desconhecido']), ['rotina']);

  const map = goalIdsToModulesMap([]);
  for (const mod of MODULE_CATALOG) {
    assert.equal(typeof map[mod.id], 'boolean', `módulo ${mod.id} precisa ser booleano`);
  }
  for (const id of ['hoje', 'habitos-tarefas', 'foco', 'configuracoes', 'historico', 'praxis-ia']) {
    assert.equal(map[id], true, `${id} ligado no padrão rotina`);
  }
  for (const id of ['revisao', 'metas', 'ideias', 'financas', 'compras', 'negocios', 'crm', 'conteudo', 'frentes', 'jota-fit']) {
    assert.equal(map[id], false, `${id} desligado no padrão rotina`);
  }
});

test('cada objetivo individual liga exatamente os módulos da tabela 7.2 e nunca liga Frentes nem Jota Fit', () => {
  const expectedByGoal = {
    rotina: ['foco'],
    tarefas: [],
    estudos: ['foco', 'metas', 'revisao'],
    metas: ['metas', 'revisao'],
    dinheiro: ['financas', 'compras'],
    ideias: ['ideias'],
    trabalho: ['negocios', 'crm'],
    conteudo: ['conteudo', 'ideias'],
  };

  for (const [goalId, expectedExtras] of Object.entries(expectedByGoal)) {
    const map = goalIdsToModulesMap([goalId]);
    const onSet = new Set([...ALWAYS_ON_ONBOARDING_MODULES, ...expectedExtras]);
    for (const mod of MODULE_CATALOG) {
      assert.equal(
        map[mod.id],
        onSet.has(mod.id),
        `objetivo "${goalId}": módulo "${mod.id}" deveria ser ${onSet.has(mod.id)}`,
      );
    }
    assert.equal(map.frentes, false);
    assert.equal(map['jota-fit'], false);
  }
});

test('combinação de objetivos soma módulos e ignora duplicatas/desconhecidos', () => {
  assert.deepEqual(normalizeGoalIds(['dinheiro', 'trabalho', 'dinheiro', 'invalido']), ['dinheiro', 'trabalho']);
  const map = goalIdsToModulesMap(['dinheiro', 'trabalho', 'conteudo']);
  for (const id of ['financas', 'compras', 'negocios', 'crm', 'conteudo', 'ideias']) {
    assert.equal(map[id], true, `${id} ligado na combinação`);
  }
  assert.equal(map.foco, false);
  assert.equal(map.metas, false);
  assert.equal(map.revisao, false);
  assert.equal(map.frentes, false);
  assert.equal(map['jota-fit'], false);
});

test('selo de plano na etapa 2 aparece apenas quando access.enforced barra o objetivo', () => {
  const freeEnforced = {
    legacy_owner: false,
    access: { plan: 'free', effective_plan: 'free', enforced: true, entitlements: ['core', 'praxia_basic'], read_only: [] },
  };
  const freeOff = {
    legacy_owner: false,
    access: { plan: 'free', effective_plan: 'free', enforced: false, entitlements: ['core', 'praxia_basic'], read_only: [] },
  };
  const businessEnforced = {
    legacy_owner: false,
    access: {
      plan: 'business',
      effective_plan: 'business',
      enforced: true,
      entitlements: ['core', 'praxia_basic', 'praxia_plus', 'voice', 'mcp', 'finance_full', 'reviews_smart', 'crm', 'content', 'business', 'governance'],
      read_only: [],
    },
  };

  assert.deepEqual(getGoalPlanBadge('trabalho', freeEnforced), { requiredPlan: 'business', label: 'no Business' });
  assert.deepEqual(getGoalPlanBadge('conteudo', freeEnforced), { requiredPlan: 'business', label: 'no Business' });
  assert.equal(getGoalPlanBadge('rotina', freeEnforced), null);
  assert.equal(getGoalPlanBadge('dinheiro', freeEnforced), null);

  assert.equal(getGoalPlanBadge('trabalho', freeOff), null);
  assert.equal(getGoalPlanBadge('conteudo', freeOff), null);
  assert.equal(getGoalPlanBadge('trabalho', businessEnforced), null);
  assert.equal(getGoalPlanBadge('conteudo', businessEnforced), null);
});

test('modo de IA e resumo de módulos ativos normalizam valores inválidos sem termos técnicos', () => {
  assert.equal(normalizeAiMode('own'), 'own');
  assert.equal(normalizeAiMode('praxia'), 'praxia');
  assert.equal(normalizeAiMode('manual'), 'manual');
  assert.equal(normalizeAiMode('invalido'), 'praxia');
  assert.equal(aiModeLabel('own'), 'Com a minha IA');
  assert.equal(aiModeLabel('manual'), 'Sem IA, eu mesmo organizo');

  const summary = summarizeActiveModules(goalIdsToModulesMap(['dinheiro', 'trabalho']));
  assert.equal(summary.some((m) => m.id === 'financas'), true);
  assert.equal(summary.some((m) => m.id === 'negocios' && m.label === 'Negócios'), true);
  assert.equal(summary.some((m) => m.id === 'configuracoes'), false);

  const allCopy = [
    ...ONBOARDING_GOALS.flatMap((g) => [g.label, g.description]),
    ...AI_MODES.flatMap((m) => [m.title, m.description]),
  ].join('\n');
  assert.equal(/\b(mcp|api|token|endpoint|webhook|preset|firebase|asaas|json|oauth|402|entitlement)\b/i.test(allCopy), false);
  assert.equal(/[—–]/.test(allCopy), false);
});

test('pular onboarding liga Negócios e Conteúdo para conta Business e mantém rotina para Free', () => {
  const freeUser = {
    legacy_owner: false,
    access: { plan: 'free', effective_plan: 'free', status: 'active', enforced: true, entitlements: ['core', 'praxia_basic'] },
  };
  const businessUser = {
    legacy_owner: false,
    access: {
      plan: 'business',
      effective_plan: 'business',
      status: 'active',
      enforced: true,
      entitlements: ['core', 'praxia_basic', 'praxia_plus', 'voice', 'mcp', 'finance_full', 'reviews_smart', 'crm', 'content', 'business', 'governance'],
    },
  };

  const freeMap = defaultSkipModulesMap(freeUser);
  assert.equal(freeMap.foco, true);
  assert.equal(freeMap.negocios, false);
  assert.equal(freeMap.conteudo, false);

  const bizMap = defaultSkipModulesMap(businessUser);
  assert.equal(bizMap.foco, true);
  assert.equal(bizMap.negocios, true);
  assert.equal(bizMap.conteudo, true);
  assert.equal(bizMap.crm, false);
  assert.equal(bizMap.frentes, false);
});
