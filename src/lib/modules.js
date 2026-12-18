/**
 * Catálogo modular da Praxis (separação entre Praxis do titular e plataforma modular futura).
 * Permite ligar/desligar módulos na navegação sem apagar dados nem quebrar rotas diretas/agentes.
 */
import { activeAccount } from './accountScope.js';

export const MODULE_CATALOG = [
  { id: 'hoje', path: '/', label: 'Hoje', group: 'Organização pessoal', core: true, defaultOn: true },
  { id: 'habitos-tarefas', path: '/habitos-tarefas', label: 'Hábitos e tarefas', group: 'Organização pessoal', core: true, defaultOn: true },
  { id: 'foco', path: '/foco', label: 'Modo Foco', group: 'Organização pessoal', core: false, defaultOn: true },
  { id: 'revisao', path: '/revisao-semanal', label: 'Revisar', group: 'Organização pessoal', core: false, defaultOn: true },
  { id: 'metas', path: '/metas', label: 'Metas', group: 'Organização pessoal', core: false, defaultOn: true },
  { id: 'ideias', path: '/ideias', label: 'Ideias', group: 'Organização pessoal', core: false, defaultOn: true },
  { id: 'financas', path: '/financas', label: 'Finanças', group: 'Vida pessoal', core: false, defaultOn: true },
  { id: 'compras', path: '/compras', label: 'Compras', group: 'Vida pessoal', core: false, defaultOn: true },
  { id: 'jota-fit', path: '/jota-fit', label: 'Jota Fit', group: 'Vida pessoal', core: false, defaultOn: true, externalApp: true },
  { id: 'negocios', path: '/negocios', label: 'Negócios (Controle de Missão)', group: 'Trabalho e negócios', core: false, defaultOn: true },
  { id: 'crm', path: '/crm', label: 'CRM', group: 'Trabalho e negócios', core: false, defaultOn: true, ownerOnly: true },
  { id: 'conteudo', path: '/conteudo', label: 'Conteúdo', group: 'Trabalho e negócios', core: false, defaultOn: true },
  // Decisão do João (10/12): Frentes sai do menu padrão e segue ativa como memória operacional dos agentes.
  { id: 'frentes', path: '/frentes', label: 'Frentes (memória dos agentes)', group: 'Trabalho e negócios', core: false, defaultOn: false },
  { id: 'praxis-ia', path: '/praxis-ia', label: 'Praxis IA', group: 'Sistema', core: false, defaultOn: true },
  { id: 'historico', path: '/historico', label: 'Histórico', group: 'Sistema', core: false, defaultOn: true },
  { id: 'configuracoes', path: '/configuracoes', label: 'Configurações', group: 'Sistema', core: true, defaultOn: true },
];

export const OWNER_ONLY_MODULE_IDS = Object.freeze(
  MODULE_CATALOG.filter((m) => m.ownerOnly).map((m) => m.id),
);

export function isOwnerOnlyModule(moduleId) {
  return OWNER_ONLY_MODULE_IDS.includes(String(moduleId || '').trim());
}

/** Módulos exibidos em Configurações › Módulos para esta conta (oculta recursos exclusivos do dono). */
export function visibleModulesForUser(catalog = MODULE_CATALOG, user = null) {
  const isOwner = Boolean(
    user?.legacy_owner === true
    || user?.access?.plan === 'interno'
    || user?.access?.effective_plan === 'interno',
  );
  if (isOwner) return catalog;
  return catalog.filter((mod) => !mod.ownerOnly && mod.id !== 'frentes');
}

export const DEFAULT_ENABLED_MODULES = Object.freeze(
  Object.fromEntries(MODULE_CATALOG.map((m) => [m.id, m.defaultOn])),
);

const STORAGE_PREFIX = 'praxis:modules:';
const EVENT_NAME = 'praxis:modules-changed';

/** Chave da conta ativa; sem conta confirmada não há chave, e nada é lido nem gravado (evita vazar entre contas). */
function storageKey() {
  const account = activeAccount();
  return account ? `${STORAGE_PREFIX}${account}` : null;
}

export function readEnabledModules() {
  const defaults = { ...DEFAULT_ENABLED_MODULES };
  if (typeof window === 'undefined') return defaults;
  try {
    const key = storageKey();
    if (!key) return defaults;
    const raw = window.localStorage.getItem(key);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return defaults;
    const next = { ...defaults };
    for (const mod of MODULE_CATALOG) {
      if (mod.core) {
        next[mod.id] = true;
      } else if (typeof parsed[mod.id] === 'boolean') {
        next[mod.id] = parsed[mod.id];
      }
    }
    return next;
  } catch {
    return defaults;
  }
}

export function writeEnabledModules(nextMap) {
  const merged = { ...DEFAULT_ENABLED_MODULES };
  for (const mod of MODULE_CATALOG) {
    merged[mod.id] = mod.core ? true : Boolean(nextMap?.[mod.id] ?? mod.defaultOn);
  }
  if (typeof window !== 'undefined') {
    try {
      const key = storageKey();
      if (key) window.localStorage.setItem(key, JSON.stringify(merged));
      window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: merged }));
    } catch { /* ignore storage quota */ }
  }
  return merged;
}

export function subscribeEnabledModules(listener) {
  if (typeof window === 'undefined') return () => {};
  const handler = (event) => listener(event.detail || readEnabledModules());
  window.addEventListener(EVENT_NAME, handler);
  return () => window.removeEventListener(EVENT_NAME, handler);
}
