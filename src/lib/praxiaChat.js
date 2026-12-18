/**
 * Regras puras da conversa da PraxIA (Fase 5, FROZEN seções 2, 3, 5.1 e 8).
 * Sem React e só imports relativos com extensão .js para rodar direto no Node.
 */
import { fortalezaDateKey, fortalezaNowTimeHHMM } from './dates.js';

export const MAX_MESSAGE_LENGTH = 1000;
export const MAX_HISTORY_SENT = 8;
export const MAX_HISTORY_TEXT_LENGTH = 2000;
export const MAX_STORED_MESSAGES = 40;
export const CHAT_STORAGE_PREFIX = 'praxis:praxia-chat:';

const VALID_ACTION_STATUSES = new Set(['done', 'pending', 'blocked', 'canceled', 'failed']);
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/;

/**
 * Atalhos da conversa aberta (FROZEN 5.1):
 * inclui os 4 atalhos principais e preserva todas as 4 perguntas prontas de hoje.
 * `mode: 'send'` envia direto; `mode: 'prefill'` preenche o campo para a pessoa completar.
 */
export const PRAXIA_SHORTCUTS = Object.freeze([
  Object.freeze({
    id: 'hoje',
    label: 'O que tenho hoje?',
    text: 'O que tenho hoje?',
    mode: 'send',
    featured: true,
  }),
  Object.freeze({
    id: 'semana',
    label: 'Como foi minha semana?',
    text: 'Como foi minha semana?',
    mode: 'send',
    featured: true,
    readyQuestion: true,
  }),
  Object.freeze({
    id: 'adiamentos',
    label: 'O que estou adiando?',
    text: 'O que estou adiando?',
    mode: 'send',
    featured: true,
    readyQuestion: true,
  }),
  Object.freeze({
    id: 'anotar',
    label: 'Anota uma tarefa',
    text: 'Anota uma tarefa: ',
    mode: 'prefill',
    featured: true,
  }),
  Object.freeze({
    id: 'habito',
    label: 'Qual hábito priorizar hoje?',
    text: 'Qual hábito priorizar hoje?',
    mode: 'send',
    featured: false,
    readyQuestion: true,
  }),
  Object.freeze({
    id: 'foco',
    label: 'Como está meu foco?',
    text: 'Como está meu foco?',
    mode: 'send',
    featured: false,
    readyQuestion: true,
  }),
]);

function defaultSessionStorage() {
  try {
    return typeof globalThis.sessionStorage !== 'undefined' ? globalThis.sessionStorage : null;
  } catch {
    return null;
  }
}

/** Chave de histórico no sessionStorage isolada por conta (limpa automaticamente ao sair/trocar conta). */
export function chatStorageKey(accountOrUser) {
  if (!accountOrUser) return null;
  const raw = typeof accountOrUser === 'string'
    ? accountOrUser
    : (accountOrUser.id || accountOrUser.username || '');
  const clean = String(raw || '').trim();
  return clean ? `${CHAT_STORAGE_PREFIX}${clean}` : null;
}

/**
 * Trava de link interno no front (FROZEN 8.3):
 * aceita somente caminho interno começando com `/` e nunca `//`, `/\`, esquema ou caractere de controle.
 */
export function isSafeInternalLink(link) {
  if (typeof link !== 'string') return false;
  if (!link || CONTROL_CHARS_RE.test(link) || link !== link.trim()) return false;
  if (!link.startsWith('/') || link.startsWith('//') || link.startsWith('/\\')) return false;
  if (link.includes('\\')) return false;

  try {
    const parsed = new URL(link, 'https://praxis.internal');
    if (parsed.origin !== 'https://praxis.internal') return false;
    return parsed.pathname.startsWith('/');
  } catch {
    return false;
  }
}

/** Retorna o link interno validado ou null quando inválido. */
export function safeInternalLink(link) {
  return isSafeInternalLink(link) ? link : null;
}

/**
 * Sanitiza `actions[]` vindas do servidor (FROZEN 8.2 e 8.3).
 * Botões e links nascem só desta lista; nunca do `reply`.
 */
export function sanitizeChatActions(actions) {
  if (!Array.isArray(actions)) return [];
  const clean = [];

  for (const raw of actions) {
    if (!raw || typeof raw !== 'object') continue;
    const status = typeof raw.status === 'string' ? raw.status.trim() : '';
    if (!VALID_ACTION_STATUSES.has(status)) continue;

    const tool = typeof raw.tool === 'string' ? raw.tool.trim() : '';
    const label = typeof raw.label === 'string' ? raw.label.trim() : '';
    const summary = typeof raw.summary === 'string' ? raw.summary.trim() : '';
    const link = safeInternalLink(raw.link);

    const item = { status, tool, label, summary };
    if (link) item.link = link;

    if (status === 'pending') {
      const actionId = typeof raw.action_id === 'string' ? raw.action_id.trim() : '';
      const expiresAt = typeof raw.expires_at === 'string' ? raw.expires_at.trim() : '';
      if (actionId) item.action_id = actionId;
      if (expiresAt) item.expires_at = expiresAt;
    }

    clean.push(item);
  }

  return clean;
}

function sanitizeStoredMessage(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const role = raw.role === 'user' || raw.role === 'assistant' ? raw.role : null;
  if (!role) return null;

  const text = typeof raw.text === 'string' ? raw.text : '';
  const id = typeof raw.id === 'string' && raw.id.trim()
    ? raw.id.trim()
    : `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

  const msg = {
    id,
    role,
    text,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : null,
  };

  if (role === 'assistant') {
    if (typeof raw.route === 'string') msg.route = raw.route;
    msg.actions = sanitizeChatActions(raw.actions);
    if (raw.facts && typeof raw.facts === 'object' && !Array.isArray(raw.facts)) {
      msg.facts = raw.facts;
    }
    if (raw.usage && typeof raw.usage === 'object' && !Array.isArray(raw.usage)) {
      msg.usage = raw.usage;
    }
    if (raw.isError) msg.isError = true;
    if (typeof raw.retryMessage === 'string' && raw.retryMessage.trim()) {
      msg.retryMessage = raw.retryMessage.trim();
    }
    if (raw.resolvedActionIds && typeof raw.resolvedActionIds === 'object') {
      msg.resolvedActionIds = { ...raw.resolvedActionIds };
    }
  }

  return msg;
}

/** Lê o histórico da conversa desta conta no sessionStorage. Ignora lixo salvo ou erro de storage. */
export function loadChatHistory(accountOrUser, storage = defaultSessionStorage()) {
  const key = chatStorageKey(accountOrUser);
  if (!key || !storage) return [];
  try {
    const raw = storage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(sanitizeStoredMessage)
      .filter(Boolean)
      .slice(-MAX_STORED_MESSAGES);
  } catch {
    return [];
  }
}

/** Grava o histórico da conta no sessionStorage. */
export function saveChatHistory(accountOrUser, messages, storage = defaultSessionStorage()) {
  const key = chatStorageKey(accountOrUser);
  if (!key || !storage) return false;
  try {
    const list = Array.isArray(messages)
      ? messages.map(sanitizeStoredMessage).filter(Boolean).slice(-MAX_STORED_MESSAGES)
      : [];
    storage.setItem(key, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

/** Limpa o histórico da conta atual no sessionStorage. */
export function clearChatHistory(accountOrUser, storage = defaultSessionStorage()) {
  const key = chatStorageKey(accountOrUser);
  if (!key || !storage) return false;
  try {
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/**
 * Monta o `history` enviado ao servidor (FROZEN §2):
 * no máximo 8 falas mais recentes (`user` ou `assistant`), cada uma com texto <= 2000 caracteres.
 * Mensagens de erro local não entram no histórico enviado.
 */
export function buildRequestHistory(messages) {
  if (!Array.isArray(messages)) return [];
  const eligible = [];

  for (const msg of messages) {
    if (!msg || typeof msg !== 'object') continue;
    if (msg.isError) continue;
    if (msg.role !== 'user' && msg.role !== 'assistant') continue;
    const text = String(msg.text || '').trim();
    if (!text) continue;
    eligible.push({
      role: msg.role,
      text: text.slice(0, MAX_HISTORY_TEXT_LENGTH),
    });
  }

  return eligible.slice(-MAX_HISTORY_SENT);
}

/** Formata a contagem discreta "N de M conversas hoje" quando houver limite diário. */
export function formatUsageCounter(usage) {
  if (!usage || typeof usage !== 'object') return null;
  if (usage.limit_today == null) return null;
  const limit = Number(usage.limit_today);
  if (!Number.isFinite(limit) || limit <= 0) return null;
  const used = Math.max(0, Math.floor(Number(usage.used_today) || 0));
  const roundedLimit = Math.floor(limit);
  const unit = roundedLimit === 1 ? 'conversa' : 'conversas';
  return `${used} de ${roundedLimit} ${unit} hoje`;
}

/** Formata a hora em que o limite diário zera no fuso America/Fortaleza (HH:mm). */
export function formatResetTime(resetsAt) {
  if (!resetsAt) return '';
  const date = new Date(resetsAt);
  if (!Number.isFinite(date.getTime())) return '';
  return fortalezaNowTimeHHMM(date);
}

/** Frase curta com o horário de reinício do limite em America/Fortaleza. */
export function formatResetLabel(resetsAt, now = Date.now()) {
  if (!resetsAt) return '';
  const date = new Date(resetsAt);
  if (!Number.isFinite(date.getTime())) return '';
  const hhmm = fortalezaNowTimeHHMM(date);
  const resetDay = fortalezaDateKey(date);
  const today = fortalezaDateKey(new Date(now));
  if (resetDay !== today) {
    return `Zera amanhã às ${hhmm}`;
  }
  return `Zera às ${hhmm}`;
}

/** Segundos restantes até `expires_at` (0 se expirado ou inválido). */
export function remainingSeconds(expiresAt, now = Date.now()) {
  if (!expiresAt) return 0;
  const ms = Date.parse(expiresAt);
  if (!Number.isFinite(ms)) return 0;
  return Math.max(0, Math.ceil((ms - now) / 1000));
}

/** Formata contagem regressiva discreta mm:ss; devolve null quando zerou. */
export function formatCountdown(seconds) {
  const safe = Math.floor(Number(seconds) || 0);
  if (safe <= 0) return null;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/** Indica se uma ação pendente já expirou no relógio atual. */
export function isActionExpired(action, now = Date.now()) {
  if (!action || action.status !== 'pending') return false;
  if (!action.expires_at) return false;
  return remainingSeconds(action.expires_at, now) <= 0;
}

/** Traduz erros de POST /api/praxia/chat para frases humanas curtas, sem termo técnico nem travessão. */
export function formatChatError(err) {
  const code = String(err?.body?.code || err?.code || '').trim();
  const status = err?.status;
  const kind = err?.kind;

  if (code === 'invalid_message' || status === 400) {
    return 'Não consegui entender essa mensagem. Escreva um pedido curto de até 1000 caracteres.';
  }
  if (code === 'action_not_found' || status === 404) {
    return 'Essa confirmação expirou ou já foi usada. Peça de novo se ainda precisar.';
  }
  if (code === 'local_failed' && typeof err?.body?.error === 'string' && err.body.error.trim()) {
    return err.body.error.trim();
  }
  if (code === 'ai_unavailable' || status === 503) {
    return 'A conversa inteligente está indisponível agora. Os atalhos rápidos continuam funcionando.';
  }
  if (code === 'needs_session' || status === 403) {
    return 'Entre na sua conta pelo navegador para confirmar ações por aqui.';
  }
  if (kind === 'session' || status === 401) {
    return 'Sua sessão terminou. Entre de novo para continuar a conversa.';
  }
  if (kind === 'offline') {
    return 'Você está sem conexão. Tente de novo quando a rede voltar.';
  }
  if (kind === 'network') {
    return 'A conexão caiu antes da resposta voltar. Tente de novo.';
  }
  return 'Não consegui responder agora. Tente de novo em instantes.';
}
