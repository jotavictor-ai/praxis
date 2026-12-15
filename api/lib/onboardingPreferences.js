/**
 * Preferências do onboarding (FROZEN LF2/3 7.1, 7.2 e 12.16). Função pura: o objeto gravado é montado aqui do zero,
 * nunca espalhando o corpo do pedido. Preferência nunca altera direitos (plano e acesso vêm só da cobrança).
 *
 * ONBOARDING_MODULES é cópia dos ids e do `core` de src/lib/modules.js (MODULE_CATALOG); um teste confere a paridade.
 */
export const ONBOARDING_MODULES = Object.freeze([
  { id: 'hoje', core: true },
  { id: 'habitos-tarefas', core: true },
  { id: 'foco', core: false },
  { id: 'revisao', core: false },
  { id: 'metas', core: false },
  { id: 'ideias', core: false },
  { id: 'financas', core: false },
  { id: 'compras', core: false },
  { id: 'jota-fit', core: false },
  { id: 'negocios', core: false },
  { id: 'crm', core: false },
  { id: 'conteudo', core: false },
  { id: 'frentes', core: false },
  { id: 'praxis-ia', core: false },
  { id: 'historico', core: false },
  { id: 'configuracoes', core: true },
].map((m) => Object.freeze(m)));

/** 7.2: Frentes e Jota Fit nunca entram pelo onboarding (I4). Ficam no catálogo por paridade com o front, mas o pedido
 * que os traz é ignorado nesses dois ids, e a leitura também os tira. */
export const NEVER_BY_ONBOARDING = Object.freeze(['jota-fit', 'frentes']);
const NEVER = new Set(NEVER_BY_ONBOARDING);

export const GOAL_IDS = Object.freeze(['rotina', 'tarefas', 'estudos', 'metas', 'dinheiro', 'ideias', 'trabalho', 'conteudo']);
export const AI_MODES = Object.freeze(['own', 'praxia', 'manual']);
const MAX_GOALS = 8;
const MAX_MODULE_KEYS = 64;
const GOALS = new Set(GOAL_IDS);

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Valida e monta { modules, ai_mode, goals } a partir do corpo. Devolve { ok: true, preferences } ou { ok: false }.
 * modules: só ids do catálogo (desconhecido, Frentes e Jota Fit ignorados), valor booleano, core sempre true.
 * ai_mode: own | praxia | manual. goals: só ids da 7.2, no máximo 8, sem repetição.
 */
export function buildPreferences(body) {
  const modulesIn = body?.modules;
  if (!isPlainObject(modulesIn)) return { ok: false };
  const ownKeys = Object.keys(modulesIn);
  if (ownKeys.length > MAX_MODULE_KEYS) return { ok: false };
  const modules = {};
  for (const mod of ONBOARDING_MODULES) {
    if (mod.core) {
      modules[mod.id] = true;
      continue;
    }
    if (NEVER.has(mod.id) || !Object.hasOwn(modulesIn, mod.id)) continue;
    const value = modulesIn[mod.id];
    if (typeof value !== 'boolean') return { ok: false };
    modules[mod.id] = value;
  }

  const aiMode = body?.ai_mode;
  if (typeof aiMode !== 'string' || !AI_MODES.includes(aiMode)) return { ok: false };

  const goalsIn = body?.goals;
  if (!Array.isArray(goalsIn) || goalsIn.length > MAX_GOALS) return { ok: false };
  const goals = [];
  for (const goal of goalsIn) {
    if (typeof goal !== 'string' || !GOALS.has(goal)) return { ok: false };
    if (!goals.includes(goal)) goals.push(goal);
  }

  return { ok: true, preferences: { modules, ai_mode: aiMode, goals } };
}

/** Leitura das 3 colunas para o /api/auth/me (dado velho ou quebrado vira o vazio, nunca erro). */
export function readPreferences(row) {
  let modules = null;
  let goals = [];
  try {
    const parsed = row?.onboarding_modules_json ? JSON.parse(row.onboarding_modules_json) : null;
    if (isPlainObject(parsed)) modules = Object.fromEntries(Object.entries(parsed).filter(([id]) => !NEVER.has(id)));
  } catch { /* coluna inválida */ }
  try {
    const parsed = row?.onboarding_goals_json ? JSON.parse(row.onboarding_goals_json) : [];
    if (Array.isArray(parsed)) goals = parsed.filter((goal) => GOALS.has(goal));
  } catch { /* coluna inválida */ }
  const aiMode = AI_MODES.includes(row?.onboarding_ai_mode) ? row.onboarding_ai_mode : null;
  return { modules, ai_mode: aiMode, goals };
}
