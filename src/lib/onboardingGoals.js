/**
 * Mapa puro de objetivos do onboarding (etapa 2) para módulos ativos da conta nova (FROZEN 7.2).
 * Sem React e só imports relativos com extensão .js para rodar direto no Node.
 */
import { MODULE_CATALOG } from './modules.js';
import { BUSINESS_INCLUDED_MODULE_IDS, getModulePlanState, isBusinessPlanUser } from './planAccess.js';

export const ALWAYS_ON_ONBOARDING_MODULES = Object.freeze([
  'hoje',
  'habitos-tarefas',
  'configuracoes',
  'historico',
  'praxis-ia',
]);

export const NEVER_ONBOARDING_MODULES = Object.freeze([
  'frentes',
  'jota-fit',
]);

export const DEFAULT_GOAL_IDS = Object.freeze(['rotina']);

export const AI_MODES = Object.freeze([
  {
    id: 'own',
    title: 'Com a minha IA',
    description: 'ChatGPT, Claude ou outra que você já usa. A ligação fica em Configurações › Conexões.',
  },
  {
    id: 'praxia',
    title: 'Com a PraxIA',
    description: 'A IA que já vem dentro da Praxis para organizar e responder sobre o seu dia.',
  },
  {
    id: 'manual',
    title: 'Sem IA, eu mesmo organizo',
    description: 'Tudo direto na sua mão, sem assistente nem sugestões automáticas.',
  },
]);

export const VALID_AI_MODE_IDS = Object.freeze(AI_MODES.map((m) => m.id));

export const ONBOARDING_GOALS = Object.freeze([
  {
    id: 'rotina',
    label: 'Rotina e hábitos',
    description: 'Constância diária e blocos de foco.',
    modules: Object.freeze(['habitos-tarefas', 'foco']),
  },
  {
    id: 'tarefas',
    label: 'Tarefas do dia a dia',
    description: 'O que precisa sair hoje, em ordem.',
    modules: Object.freeze(['habitos-tarefas']),
  },
  {
    id: 'estudos',
    label: 'Estudos',
    description: 'Sessões de foco, metas e revisão da semana.',
    modules: Object.freeze(['foco', 'metas', 'revisao']),
  },
  {
    id: 'metas',
    label: 'Metas e projetos pessoais',
    description: 'Objetivos com prazo e acompanhamento.',
    modules: Object.freeze(['metas', 'revisao']),
  },
  {
    id: 'dinheiro',
    label: 'Meu dinheiro',
    description: 'Contas, cartões e lista de compras.',
    modules: Object.freeze(['financas', 'compras']),
  },
  {
    id: 'ideias',
    label: 'Ideias e anotações',
    description: 'Um lugar calmo para guardar o que surgir.',
    modules: Object.freeze(['ideias']),
  },
  {
    id: 'trabalho',
    label: 'Trabalho e clientes',
    description: 'Negócios, propostas e carteira de clientes.',
    modules: Object.freeze(['negocios', 'crm']),
  },
  {
    id: 'conteudo',
    label: 'Criar conteúdo',
    description: 'Ideias e quadro de produção editorial.',
    modules: Object.freeze(['conteudo', 'ideias']),
  },
]);

const GOAL_BY_ID = new Map(ONBOARDING_GOALS.map((goal) => [goal.id, goal]));
const ALWAYS_ON_SET = new Set(ALWAYS_ON_ONBOARDING_MODULES);
const NEVER_SET = new Set(NEVER_ONBOARDING_MODULES);
const AI_MODE_SET = new Set(VALID_AI_MODE_IDS);

/** Filtra ids válidos de objetivos, preservando a ordem única, sem duplicatas (máx. 8). */
export function normalizeGoalIds(rawGoals) {
  if (!Array.isArray(rawGoals)) return [];
  const out = [];
  const seen = new Set();
  for (const item of rawGoals) {
    const id = String(item || '').trim();
    if (!GOAL_BY_ID.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= ONBOARDING_GOALS.length) break;
  }
  return out;
}

/** Devolve os objetivos efetivos: se a pessoa não marcou nada, aplica `rotina` (FROZEN 7.3). */
export function effectiveGoalIds(rawGoals) {
  const valid = normalizeGoalIds(rawGoals);
  return valid.length > 0 ? valid : [...DEFAULT_GOAL_IDS];
}

export function normalizeAiMode(rawMode, fallback = 'praxia') {
  const value = String(rawMode || '').trim();
  return AI_MODE_SET.has(value) ? value : fallback;
}

/**
 * Constrói o mapa completo de módulos da conta a partir dos objetivos marcados (FROZEN 7.2).
 * - Hoje, Hábitos e tarefas, Configurações, Histórico e PraxIA ficam sempre ligados.
 * - Frentes e Jota Fit nunca entram por onboarding.
 * - Sem marcar nada -> padrão `rotina`.
 */
export function goalIdsToModulesMap(rawGoals) {
  const goals = effectiveGoalIds(rawGoals);
  const turnedOn = new Set(ALWAYS_ON_ONBOARDING_MODULES);

  for (const goalId of goals) {
    const goal = GOAL_BY_ID.get(goalId);
    if (!goal) continue;
    for (const modId of goal.modules) {
      if (!NEVER_SET.has(modId)) turnedOn.add(modId);
    }
  }

  const map = {};
  for (const mod of MODULE_CATALOG) {
    if (mod.core || ALWAYS_ON_SET.has(mod.id)) {
      map[mod.id] = true;
    } else if (NEVER_SET.has(mod.id)) {
      map[mod.id] = false;
    } else {
      map[mod.id] = turnedOn.has(mod.id);
    }
  }
  return map;
}

/**
 * Mapa padrão aplicado quando a conta pula a apresentação inicial.
 * Contas no plano Business já entram com Negócios e Conteúdo ligados no menu.
 */
export function defaultSkipModulesMap(userOrAccess) {
  const map = goalIdsToModulesMap([]);
  if (isBusinessPlanUser(userOrAccess)) {
    for (const modId of BUSINESS_INCLUDED_MODULE_IDS) {
      map[modId] = true;
    }
  }
  return map;
}

/**
 * Verifica se um objetivo da etapa 2 inclui algum módulo travado pelo plano atual.
 * Retorna o selo ("no Pro" / "no Business") quando `access.enforced` barra, ou `null`.
 */
export function getGoalPlanBadge(goalId, userOrAccess) {
  const goal = GOAL_BY_ID.get(goalId);
  if (!goal) return null;

  let highestBadge = null;
  let highestPlan = null;
  for (const modId of goal.modules) {
    const state = getModulePlanState(modId, userOrAccess);
    if (state.access === 'locked' && state.onboardingBadge) {
      if (state.requiredPlan === 'business' || !highestPlan) {
        highestPlan = state.requiredPlan;
        highestBadge = state.onboardingBadge;
      }
    }
  }
  return highestBadge ? { requiredPlan: highestPlan, label: highestBadge } : null;
}

/** Rótulo amigável de um modo de IA para a etapa 5 (resumo). */
export function aiModeLabel(modeId) {
  const found = AI_MODES.find((m) => m.id === modeId);
  return found ? found.title : AI_MODES[1].title;
}

/** Lista legível dos módulos ligados a partir de um mapa de módulos (excluindo Configurações). */
export function summarizeActiveModules(modulesMap) {
  if (!modulesMap || typeof modulesMap !== 'object') return [];
  return MODULE_CATALOG
    .filter((mod) => Boolean(modulesMap[mod.id]) && mod.id !== 'configuracoes')
    .map((mod) => ({
      id: mod.id,
      label: mod.id === 'negocios' ? 'Negócios' : mod.label,
    }));
}
