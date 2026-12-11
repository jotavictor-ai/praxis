/**
 * Regras puras do onboarding e dos primeiros passos da conta nova.
 * Sem React e só imports relativos com extensão .js para rodar direto no Node.
 */
import { activeAccount } from './accountScope.js';
import { isHabitLogDone } from './apiShared/habitStreaks.js';
import { fortalezaDateKey } from './dates.js';
import { MODULE_CATALOG } from './modules.js';
import { isTaskDone } from './tasks.js';

export const MAX_ONBOARDING_HABITS = 3;
export const MAX_HABIT_TITLE_LENGTH = 60;
export const MAX_ONBOARDING_TASKS = 10;
export const PARSE_VOICE_TIMEOUT_MS = 8000;
export const DEFAULT_ONBOARDING_CATEGORY = 'pessoal';

export const ALWAYS_ON_MODULE_IDS = Object.freeze([
  'hoje',
  'habitos-tarefas',
  'revisao',
  'praxis-ia',
  'historico',
  'configuracoes',
]);

export const ALWAYS_OFF_NEW_ACCOUNT_MODULE_IDS = Object.freeze([
  'crm',
  'conteudo',
  'jota-fit',
  'frentes',
]);

export const SELECTABLE_MODULE_IDS = Object.freeze([
  'foco',
  'financas',
  'metas',
  'ideias',
  'compras',
  'negocios',
]);

export const DEFAULT_SELECTED_MODULE_IDS = Object.freeze(['foco']);

export const ONBOARDING_MODULE_CARDS = Object.freeze([
  { id: 'tarefas-sempre', moduleId: 'habitos-tarefas', title: 'Tarefas do dia', description: 'Tudo o que precisa sair hoje.', alwaysOn: true },
  { id: 'habitos-sempre', moduleId: 'habitos-tarefas', title: 'Hábitos', description: 'O que você quer repetir todo dia.', alwaysOn: true },
  { id: 'foco', moduleId: 'foco', title: 'Modo Foco', description: 'Blocos de concentração com tempo.', alwaysOn: false, defaultSelected: true },
  { id: 'financas', moduleId: 'financas', title: 'Finanças', description: 'Contas, cartões e quanto dá para gastar.', alwaysOn: false, defaultSelected: false },
  { id: 'metas', moduleId: 'metas', title: 'Metas', description: 'Objetivos com prazo e progresso.', alwaysOn: false, defaultSelected: false },
  { id: 'ideias', moduleId: 'ideias', title: 'Ideias', description: 'Um lugar para o que surgir.', alwaysOn: false, defaultSelected: false },
  { id: 'compras', moduleId: 'compras', title: 'Compras', description: 'A lista do que comprar.', alwaysOn: false, defaultSelected: false },
  { id: 'negocios', moduleId: 'negocios', title: 'Negócios', description: 'Clientes, propostas e o dinheiro do negócio.', alwaysOn: false, defaultSelected: false },
]);

export const SUGGESTED_HABITS = Object.freeze([
  'Beber 2 litros de água',
  'Ler 10 minutos',
  'Treinar',
  'Dormir antes da meia-noite',
  'Caminhar 20 minutos',
  'Revisar o dia',
]);

const ALWAYS_ON_SET = new Set(ALWAYS_ON_MODULE_IDS);
const ALWAYS_OFF_SET = new Set(ALWAYS_OFF_NEW_ACCOUNT_MODULE_IDS);
const SELECTABLE_SET = new Set(SELECTABLE_MODULE_IDS);
const VALID_PRIORITIES = new Set(['high', 'medium', 'low']);
const FIRST_STEPS_PREFIX = 'praxis:first-steps:';
const FIRST_STEPS_KEYS = new Set(['praxia', 'installed']);

/**
 * Monta o mapa completo de módulos da conta nova a partir das escolhas do passo 1.
 * Tarefas, Hábitos, Revisar, Praxis IA, Histórico e Configurações ficam sempre ligados.
 * CRM, Conteúdo, Jota Fit e Frentes ficam sempre desligados para conta nova.
 */
export function buildOnboardingModulesMap(selectedIds = DEFAULT_SELECTED_MODULE_IDS) {
  const chosen = new Set(Array.isArray(selectedIds) ? selectedIds : []);
  const map = {};
  for (const mod of MODULE_CATALOG) {
    if (mod.core || ALWAYS_ON_SET.has(mod.id)) {
      map[mod.id] = true;
    } else if (ALWAYS_OFF_SET.has(mod.id)) {
      map[mod.id] = false;
    } else if (SELECTABLE_SET.has(mod.id)) {
      map[mod.id] = chosen.has(mod.id);
    } else {
      map[mod.id] = false;
    }
  }
  return map;
}

/** Mapa padrão aplicado quando a pessoa pula o passo 1 ou o onboarding inteiro. */
export function buildDefaultOnboardingModulesMap() {
  return buildOnboardingModulesMap(DEFAULT_SELECTED_MODULE_IDS);
}

export function normalizeHabitTitle(raw) {
  return String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_HABIT_TITLE_LENGTH);
}

function habitKey(title) {
  return normalizeHabitTitle(title).toLocaleLowerCase('pt-BR');
}

export function toggleOnboardingHabit(selected = [], rawTitle, limit = MAX_ONBOARDING_HABITS) {
  const list = Array.isArray(selected) ? selected : [];
  const title = normalizeHabitTitle(rawTitle);
  if (!title) return list;
  const targetKey = habitKey(title);
  const exists = list.some((item) => habitKey(item) === targetKey);
  if (exists) {
    return list.filter((item) => habitKey(item) !== targetKey);
  }
  if (list.length >= limit) return list;
  return [...list, title];
}

export function addCustomOnboardingHabit(selected = [], rawTitle, limit = MAX_ONBOARDING_HABITS) {
  const list = Array.isArray(selected) ? selected : [];
  const title = normalizeHabitTitle(rawTitle);
  if (!title) return { ok: false, reason: 'empty', list };
  const targetKey = habitKey(title);
  if (list.some((item) => habitKey(item) === targetKey)) {
    return { ok: false, reason: 'duplicate', list };
  }
  if (list.length >= limit) {
    return { ok: false, reason: 'limit', list };
  }
  return { ok: true, title, list: [...list, title] };
}

/** Campos aceitos por POST /api/habits para um hábito de check simples e diário. */
export function buildOnboardingHabitPayload(rawTitle) {
  const title = normalizeHabitTitle(rawTitle);
  if (!title) return null;
  return {
    title,
    kind: 'simple',
    tracking_mode: 'check',
    frequency: 'daily',
    category: DEFAULT_ONBOARDING_CATEGORY,
    source: 'manual',
  };
}

function normalizeDateKey(value) {
  if (!value) return null;
  const text = String(value).trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

function normalizeTimeHHMM(value) {
  if (!value) return null;
  const match = String(value).trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

const FALLBACK_TIME_PATTERN = /(?:^|\s)((?:(?:[àa]s|à)\s+)?(\d{1,2})(?::(\d{2})|h(\d{2})?))(?=$|\s|[.,!?)\]])/gi;

function extractFallbackTime(rawTitle) {
  const text = rawTitle.normalize('NFC');
  for (const match of text.matchAll(FALLBACK_TIME_PATTERN)) {
    const expression = match[1];
    const hour = Number(match[2]);
    const minute = Number(match[3] ?? match[4] ?? 0);
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) continue;

    const matchIndex = match.index ?? 0;
    const beforeRaw = text.slice(0, matchIndex);
    const hasPreposition = /^(?:[àa]s|à)\s/i.test(expression);
    const isColonFormat = match[3] !== undefined;
    // Sem "às" e sem o formato 15:30, "2h" ou "1h30" antes das 6h é duração ("estudar 2h"), não horário.
    if (!hasPreposition && !isColonFormat && hour < 6) continue;
    if (!hasPreposition && !isColonFormat && /(?:^|\s)(?:por|durante)$/i.test(beforeRaw.trimEnd())) {
      continue;
    }

    const before = beforeRaw.trimEnd();
    const after = text.slice(matchIndex + match[0].length).trimStart();
    let title;
    if (before && after) {
      title = /^[.,!?)\]]/.test(after) ? `${before}${after}` : `${before} ${after}`;
    } else {
      title = before || after;
    }
    title = title.replace(/\s+/g, ' ').trim();
    if (!title) return { title: text, time: null };

    return {
      title,
      time: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    };
  }
  return { title: text, time: null };
}

/**
 * Separador de reserva quando a praxIA falha ou passa de 8 s:
 * quebra por linha, vírgula, ponto e vírgula e " e " entre ações; extrai hora válida; limpa espaços; até 10 itens.
 */
export function splitFallbackTasks(text, maxItems = MAX_ONBOARDING_TASKS) {
  if (typeof text !== 'string' || !text.trim()) return [];
  const items = [];
  const primarySegments = text.split(/(?:\r?\n|[,;])/);
  for (const segment of primarySegments) {
    const trimmedSegment = segment.trim().replace(/^e\s+/i, '');
    if (!trimmedSegment) continue;
    const subParts = trimmedSegment.split(/\s+e\s+/i);
    for (const rawPart of subParts) {
      const cleaned = rawPart
        .replace(/^[-•*]\s+/, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!cleaned || /^e$/i.test(cleaned)) continue;
      const { title, time } = extractFallbackTime(cleaned);
      const finalTitle = title.slice(0, 180).trim();
      if (!finalTitle) continue;
      items.push({
        title: finalTitle,
        date: null,
        time,
        priority: 'medium',
      });
      if (items.length >= maxItems) return items;
    }
  }
  return items;
}

/** Normaliza itens devolvidos por /api/parse-voice, descartando category pessoal do titular. */
export function normalizeParsedVoiceItems(items, maxItems = MAX_ONBOARDING_TASKS) {
  if (!Array.isArray(items)) return [];
  const normalized = [];
  for (const item of items) {
    const title = String(item?.title ?? '')
      .replace(/^[-•*]\s+/, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 180);
    if (!title) continue;
    const priority = VALID_PRIORITIES.has(String(item?.priority || '')) ? item.priority : 'medium';
    normalized.push({
      title,
      date: normalizeDateKey(item?.date),
      time: normalizeTimeHHMM(item?.time),
      priority,
    });
    if (normalized.length >= maxItems) break;
  }
  return normalized;
}

/**
 * Monta o corpo de POST /api/tasks para uma tarefa do passo 3.
 * Usa a data de hoje em America/Fortaleza quando vier sem data e sempre a categoria padrão da conta.
 */
export function buildOnboardingTaskPayload(item, options = {}) {
  const title = String(item?.title ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
  if (!title) return null;

  const fallbackToday = normalizeDateKey(options.today) || fortalezaDateKey(options.now || new Date());
  const date = normalizeDateKey(item?.date) || fallbackToday;
  const time = normalizeTimeHHMM(item?.time);
  const priority = VALID_PRIORITIES.has(String(item?.priority || '')) ? item.priority : 'medium';

  const payload = {
    title,
    date,
    priority,
    category: DEFAULT_ONBOARDING_CATEGORY,
    status: 'pending',
    source: 'manual',
    recurrence: 'none',
  };
  if (time) payload.time = time;
  return payload;
}

/**
 * Chama parseVoice com limite de tempo (8 s por padrão).
 * Se falhar, estourar o prazo ou devolver lista vazia, cai no separador de reserva.
 */
export async function parseTasksWithTimeout(
  text,
  parseVoiceFn,
  { timeoutMs = PARSE_VOICE_TIMEOUT_MS, maxItems = MAX_ONBOARDING_TASKS } = {},
) {
  const cleanText = String(text ?? '').trim();
  if (!cleanText) return { items: [], usedFallback: false };

  let timerId = null;
  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => reject(new Error('parse_voice_timeout')), timeoutMs);
  });

  try {
    const response = await Promise.race([
      Promise.resolve().then(() => parseVoiceFn(cleanText)),
      timeoutPromise,
    ]);
    const normalized = normalizeParsedVoiceItems(response?.items, maxItems);
    if (normalized.length > 0) {
      // O parser heurístico do servidor colapsa quebras de linha e ignora vírgulas.
      // Se ele devolveu um bloco só para uma entrada com vários itens, usa o separador local.
      if (response?.parser === 'heuristic' && normalized.length === 1) {
        const split = splitFallbackTasks(cleanText, maxItems);
        if (split.length > 1) return { items: split, usedFallback: false };
      }
      return { items: normalized, usedFallback: false };
    }
    return { items: splitFallbackTasks(cleanText, maxItems), usedFallback: true };
  } catch {
    return { items: splitFallbackTasks(cleanText, maxItems), usedFallback: true };
  } finally {
    if (timerId !== null) clearTimeout(timerId);
  }
}

/**
 * Cria itens em sequência sem perder o que já foi gravado e sem duplicar em retentativas.
 * Conflito 409 (já existente) conta como criado para não travar a conta nova.
 */
export async function createPendingOnboardingItems(items, alreadyCreatedKeys, createFn, keyOf) {
  const createdKeys = new Set(alreadyCreatedKeys || []);
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const key = keyOf(item, index);
    if (createdKeys.has(key)) continue;
    try {
      await createFn(item, index);
      createdKeys.add(key);
    } catch (error) {
      if (error?.status === 409) {
        createdKeys.add(key);
        continue;
      }
      return { ok: false, createdKeys, failedIndex: index, error };
    }
  }
  return { ok: true, createdKeys, failedIndex: -1, error: null };
}

export function firstNameOf(user) {
  const full = String(user?.display_name || '').trim() || String(user?.username || '').trim();
  if (!full) return '';
  return full.split(/\s+/)[0] || '';
}

export function isStandaloneDisplay(win = typeof window !== 'undefined' ? window : null) {
  if (!win) return false;
  if (win.navigator?.standalone === true) return true;
  try {
    return Boolean(win.matchMedia?.('(display-mode: standalone)')?.matches);
  } catch {
    return false;
  }
}

function defaultStorage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function firstStepsStorageKey() {
  const account = activeAccount();
  return account ? `${FIRST_STEPS_PREFIX}${account}` : null;
}

export function readFirstStepsMarks(storage = defaultStorage()) {
  const empty = { praxia: false, installed: false };
  const key = firstStepsStorageKey();
  if (!key || !storage) return empty;
  try {
    const raw = storage.getItem(key);
    if (!raw) return empty;
    const parsed = JSON.parse(raw);
    return {
      praxia: Boolean(parsed?.praxia),
      installed: Boolean(parsed?.installed),
    };
  } catch {
    return empty;
  }
}

export function writeFirstStepsMark(stepKey, value = true, storage = defaultStorage()) {
  if (!FIRST_STEPS_KEYS.has(stepKey)) return readFirstStepsMarks(storage);
  const key = firstStepsStorageKey();
  const current = readFirstStepsMarks(storage);
  if (!key || !storage) return current;
  const next = { ...current, [stepKey]: Boolean(value) };
  try {
    storage.setItem(key, JSON.stringify(next));
  } catch {
    // sem armazenamento: segue só em memória nesta sessão
  }
  return next;
}

export function computeFirstStepsProgress({
  habitLogs = [],
  tasks = [],
  today = '',
  localMarks = {},
  isStandalone = false,
} = {}) {
  const habit = Array.isArray(habitLogs)
    && habitLogs.some((log) => log && (!today || !log.date || log.date === today) && isHabitLogDone(log));
  const task = Array.isArray(tasks) && tasks.some((item) => isTaskDone(item));
  const praxia = Boolean(localMarks?.praxia);
  const install = Boolean(isStandalone || localMarks?.installed);
  const doneCount = [habit, task, praxia, install].filter(Boolean).length;
  return {
    habit,
    task,
    praxia,
    install,
    doneCount,
    allDone: doneCount === 4,
  };
}
