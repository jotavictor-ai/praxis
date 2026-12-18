/**
 * Chips de pergunta da abertura de conversa com a PraxIA.
 * Devolve sempre de 4 a 6 chips curtos conforme os módulos ativos e liberados na conta.
 * Sem React e com imports relativos com extensão .js para rodar direto no Node.
 */
import { getModulePlanState, normalizeModulesMap } from './planAccess.js';

export const CORE_PRAXIA_CHIPS = Object.freeze([
  Object.freeze({
    id: 'habitos-semana',
    label: 'Como estão meus hábitos esta semana?',
    text: 'Como estão meus hábitos esta semana?',
    mode: 'send',
    featured: true,
    moduleId: null,
  }),
  Object.freeze({
    id: 'hoje',
    label: 'O que tenho hoje?',
    text: 'O que tenho hoje?',
    mode: 'send',
    featured: true,
    moduleId: null,
  }),
  Object.freeze({
    id: 'atrasadas',
    label: 'Qual tarefa está atrasada?',
    text: 'Qual tarefa está atrasada?',
    mode: 'send',
    featured: true,
    moduleId: null,
  }),
  Object.freeze({
    id: 'foco',
    label: 'Como foi meu foco?',
    text: 'Como foi meu foco?',
    mode: 'send',
    featured: false,
    moduleId: 'foco',
  }),
]);

export const FALLBACK_PRAXIA_CHIP = Object.freeze({
  id: 'adiamentos',
  label: 'O que estou adiando?',
  text: 'O que estou adiando?',
  mode: 'send',
  featured: false,
  moduleId: null,
});

export const MODULE_PRAXIA_CHIPS = Object.freeze({
  financas: Object.freeze({
    id: 'financas-gastar',
    label: 'Quanto posso gastar?',
    text: 'Quanto posso gastar?',
    mode: 'send',
    featured: false,
    moduleId: 'financas',
  }),
  negocios: Object.freeze({
    id: 'negocios-resumo',
    label: 'Como estão meus negócios?',
    text: 'Como estão meus negócios?',
    mode: 'send',
    featured: false,
    moduleId: 'negocios',
  }),
});

function hasModuleAvailable(moduleId, modules, user) {
  if (!modules[moduleId]) return false;
  const planState = getModulePlanState(moduleId, user);
  return planState.access !== 'locked';
}

/**
 * Monta de 4 a 6 chips de pergunta sobre os dados reais da conta.
 * Finanças e negócios só aparecem quando o módulo está ativo e liberado no plano.
 */
export function buildPraxiaQuestionChips({ user = null, enabledModules = null } = {}) {
  const modules = normalizeModulesMap(enabledModules);
  const chips = [];

  for (const chip of CORE_PRAXIA_CHIPS) {
    if (chip.moduleId && !hasModuleAvailable(chip.moduleId, modules, user)) {
      continue;
    }
    chips.push(chip);
  }

  if (chips.length < 4) {
    chips.push(FALLBACK_PRAXIA_CHIP);
  }

  if (hasModuleAvailable('financas', modules, user) && chips.length < 6) {
    chips.push(MODULE_PRAXIA_CHIPS.financas);
  }

  if (hasModuleAvailable('negocios', modules, user) && chips.length < 6) {
    chips.push(MODULE_PRAXIA_CHIPS.negocios);
  }

  return chips.slice(0, 6);
}
