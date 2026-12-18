// Praxis API Client — unified client for the Praxis backend
import { tasksApiModule } from './tasksApi';
import { financeApiModule } from './financeApi';
import { projectsApiModule } from './projectsApi';
import { crmApiModule } from './crmApi';
import { contentApiModule } from './contentApi';
import { businessApiModule } from './businessApi';
import { infraApiModule } from './infraApi';
import { businessMoneyApiModule } from './businessMoneyApi';
import { kindFromStatus } from '@/lib/apiFailure';
import { queryClientInstance } from '@/lib/query-client';
import { isSessionLost, markSessionLost } from '@/lib/sessionGate';
import { markTermsRequired } from '@/lib/termsGate';
import { activeAccount, isForeignResponse, readOfflineEntry, reportAccountChanged, writeOfflineEntry } from '@/lib/accountScope';

// Em produção, usa API relativa para passar pelo proxy /api do Vercel.
// Em dev local, .env define VITE_PRAXIS_API/VITE_FORJA_API para o backend da Praxis.
// Nunca colocar segredo administrativo em VITE_*: tudo que começa com VITE é exposto no bundle.
const PRAXIS_API = import.meta.env.PROD ? '' : (import.meta.env.VITE_PRAXIS_API || import.meta.env.VITE_FORJA_API || '');

// Endpoints whose GET responses we mirror to localStorage so the UI keeps
// working when the backend is unreachable (Tailscale offline, VPS down, etc).
const OFFLINE_CACHEABLE = [
  '/api/tasks',
  '/api/habits',
  '/api/habit-logs',
  '/api/wellness',
  '/api/goals',
  '/api/gamification',
  '/api/calendar/today',
  '/api/focus/stats',
  '/api/insights/best-hours',
  '/api/insights/correlation',
  '/api/insights/weekly',
  '/api/insights/avoidance',
  '/api/weekly-reviews',
  '/api/finance/overview',
  '/api/projects',
];

const OFFLINE_KEY_PREFIX = 'praxis:offline:';

function isCacheable(path) {
  if (path.startsWith('/api/projects/guidance')) return false;
  return OFFLINE_CACHEABLE.some(p => path === p || path.startsWith(p + '?') || path.startsWith(p + '/'));
}

// A cópia offline tem dono: só é lida e gravada para a conta que o servidor confirmou
// (src/lib/accountScope.js). Cópia sem dono, ou de outra conta, não existe para a tela.
const readOfflineCache = (path) => readOfflineEntry(path);
const writeOfflineCache = (path, data, account) => writeOfflineEntry(path, data, account);

export function getOfflineStatus() {
  // Heuristic: most-recently-cached entry; UI uses this to show a stale banner.
  let mostRecent = 0;
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key || !(key.startsWith('praxis:offline:') || key.startsWith('forja:offline:'))) continue;
    try {
      const entry = JSON.parse(localStorage.getItem(key));
      if (entry?.timestamp > mostRecent) mostRecent = entry.timestamp;
    } catch {}
  }
  return { lastSyncAt: mostRecent || null };
}

// ---------------------------------------------------------------------------
// Stale-serving signal.
// A cacheable GET that falls back to localStorage returns data flagged with
// __stale, but every screen would have to read that flag to warn the user.
// Instead the client broadcasts the transition once and OfflineBanner (mounted
// in AppLayout) renders the warning for whatever page is open.
// ---------------------------------------------------------------------------
const OFFLINE_STATE_EVENT = 'praxis:offline-state';
let servingStale = false;
let servingStaleSince = null;
let serverFailure = false;
let serverCopyRequested = false;

function emitOfflineState(stale, cachedAt = null, serverError = false) {
  if (stale === servingStale && cachedAt === servingStaleSince && serverError === serverFailure) return;
  servingStale = stale;
  servingStaleSince = stale ? cachedAt : null;
  serverFailure = serverError;
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(OFFLINE_STATE_EVENT, {
      detail: { stale: servingStale, cachedAt: servingStaleSince, serverError: serverFailure },
    }),
  );
}

/** Current stale state — for components mounting after the last transition. */
export function getStaleState() {
  return { stale: servingStale, cachedAt: servingStaleSince, serverError: serverFailure };
}

/** O usuário escolheu ver a cópia após uma falha HTTP do servidor. */
export function showServerCopy() {
  serverCopyRequested = true;
  return queryClientInstance.invalidateQueries();
}

/** Subscribe to stale transitions. Returns an unsubscribe function. */
export function subscribeStaleState(listener) {
  if (typeof window === 'undefined') return () => {};
  const handler = (event) => listener(event.detail);
  window.addEventListener(OFFLINE_STATE_EVENT, handler);
  return () => window.removeEventListener(OFFLINE_STATE_EVENT, handler);
}

// Versão do front que fez a chamada; aparece no registro da API junto da correlação.
const CLIENT_TAG = `web-${import.meta.env.VITE_PRAXIS_BUILD || 'dev'}`;
// Rotas que funcionam sem sessão: nunca são cortadas nem contam como "sessão perdida".
const SESSION_FREE = ['/api/auth/', '/api/health'];

function newRequestId() {
  try {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  } catch {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  }
}

function apiError(message, fields) {
  return Object.assign(new Error(message), fields);
}

/** Cabeçalhos de correlação, também para as chamadas com fetch direto (áudio). */
function traceHeaders(requestId = newRequestId()) {
  return { 'X-Request-Id': requestId, 'X-Praxis-Client': CLIENT_TAG };
}

/** Resposta com erro vira Error com status, classe e correlação; 401 protegido fecha a sessão. */
function failedResponse(res, body, path, requestId, fallbackMessage) {
  const sessionFree = SESSION_FREE.some((prefix) => path.startsWith(prefix));
  if (res.status === 401 && !sessionFree) markSessionLost(body?.reason || null);
  if (res.status === 403 && body?.code === 'terms_required' && !sessionFree) markTermsRequired(body);
  return apiError(body?.error || body?.detail || fallbackMessage || `API error: ${res.status}`, {
    status: res.status,
    kind: kindFromStatus(res.status),
    body,
    requestId,
  });
}

/**
 * Opções além das do fetch:
 *  - fresh: GET que não aceita resposta do cache offline (confirmar estado real).
 *  - requestId: correlação escolhida por quem chama.
 */
async function request(path, options = {}) {
  const { fresh = false, requestId: givenRequestId, ...fetchOptions } = options;
  const requestId = givenRequestId || newRequestId();
  const headers = { 'Content-Type': 'application/json', ...traceHeaders(requestId), ...fetchOptions.headers };

  const isGet = !fetchOptions.method || fetchOptions.method === 'GET';
  const sessionFree = SESSION_FREE.some((prefix) => path.startsWith(prefix));
  // De quem é este pedido: a conta ativa quando ele sai. A resposta só vale para ela.
  const account = activeAccount();

  // A sessão já caiu: mandar mais chamadas só renderia uma fila de 401.
  if (!sessionFree && isSessionLost()) {
    throw apiError('Sessão encerrada', { status: 401, kind: 'session', blocked: true, requestId });
  }
  // Sem rede, escrita não sai: quem chamou fica sabendo na hora, sem "talvez tenha ido".
  if (!isGet && typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw apiError('Sem conexão', { kind: 'offline', sent: false, requestId });
  }

  try {
    if (isGet && typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw apiError('Sem conexão', { kind: 'offline', sent: false, requestId });
    }
    let res;
    try {
      res = await fetch(`${PRAXIS_API}${path}`, {
        ...fetchOptions,
        headers,
        credentials: 'include',
      });
    } catch (cause) {
      // Saiu do aparelho e a resposta não voltou: o resultado é desconhecido.
      throw apiError(cause?.message || 'Falha de rede', { kind: 'network', sent: true, requestId, cause });
    }
    // O servidor diz por qual conta respondeu. Se não é a desta aba (outra aba trocou de conta),
    // a resposta não é mostrada nem guardada: a tela recomeça com a conta certa.
    if (!sessionFree && isForeignResponse(res.headers.get('X-Praxis-Account'), account)) {
      reportAccountChanged({ source: 'resposta' });
      throw apiError('A conta deste navegador mudou', { kind: 'session', accountChanged: true, requestId });
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw failedResponse(res, body, path, requestId);
    }
    if (!isGet) {
      const routineChanged = /^\/api\/(tasks|habits|habit-logs|rituals|goals|ideas|projects)(\/|$)/.test(path);
      if (routineChanged) queryClientInstance.invalidateQueries({ queryKey: ['dayStreak'] });
      if (routineChanged || /^\/api\/(focus|wellness)(\/|$)/.test(path)) {
        queryClientInstance.invalidateQueries({ queryKey: ['yearMap'] });
      }
      if (path === '/api/focus') queryClientInstance.invalidateQueries({ queryKey: ['focusDaily'] });
    }
    if (res.status === 204) return null;
    const data = await res.json();
    if (isGet && isCacheable(path)) {
      writeOfflineCache(path, data, account);
      serverCopyRequested = false;
      emitOfflineState(false);
    }
    return data;
  } catch (err) {
    // O erro HTTP sobe ao chamador; a cópia só aparece após escolha explícita.
    if (err?.status >= 500) {
      emitOfflineState(false, null, true);
      if (!serverCopyRequested) throw err;
    } else if (err?.status || err?.accountChanged) throw err;
    // Fall back to cached payload only on cacheable GETs — never silently swallow writes.
    if (isGet && !fresh && isCacheable(path) && (err?.kind === 'network' || err?.kind === 'offline' || (serverCopyRequested && err?.status >= 500))) {
      const cached = readOfflineCache(path);
      if (cached) {
        emitOfflineState(true, cached.timestamp, err?.status >= 500);
        const stale = { __stale: true, __cachedAt: cached.timestamp };
        return Array.isArray(cached.data)
          ? Object.assign(cached.data.slice(), stale)
          : { ...cached.data, ...stale };
      }
    }
    throw err;
  }
}

export const praxisApi = {
  // Health
  health: () => request('/api/health'),

  push: {
    publicKey: () => request('/api/push/public-key', { fresh: true }),
    status: endpoint => request('/api/push/status', { fresh: true, headers: endpoint ? { 'X-Praxis-Push-Endpoint': endpoint } : {} }),
    subscribe: subscription => request('/api/push/subscriptions', { method: 'POST', body: JSON.stringify(subscription) }),
    unsubscribe: endpoint => request('/api/push/subscriptions', { method: 'DELETE', body: JSON.stringify({ endpoint }) }),
    preferences: fields => request('/api/push/preferences', { method: 'PUT', body: JSON.stringify(fields) }),
    test: () => request('/api/push/test', { method: 'POST' }),
  },

  auth: {
    config: () => request('/api/auth/config'),
    me: () => request('/api/auth/me'),
    login: (password, username = '') => {
      const name = String(username ?? '').trim();
      return request('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ password: String(password ?? '').trim(), ...(name ? { username: name } : {}) }),
      });
    },
    logout: () => request('/api/auth/logout', { method: 'POST', body: '{}' }),
    // Porta de entrada (contrato FROZEN da obra lp). Rotas públicas ficam sob /api/auth/:
    // SESSION_FREE, então um 401 aqui não derruba a sessão de quem está no app.
    demo: () => request('/api/auth/demo', { method: 'POST', body: '{}' }),
    accessRequest: (payload) => request('/api/auth/access-request', { method: 'POST', body: JSON.stringify(payload || {}) }),
    checkInvite: (token) => request(`/api/auth/invite/${encodeURIComponent(token)}`, { fresh: true }),
    acceptInvite: (token, payload) => request(`/api/auth/invite/${encodeURIComponent(token)}/accept`, { method: 'POST', body: JSON.stringify(payload || {}) }),
    onboarding: (actionOrPayload) => {
      const payload = typeof actionOrPayload === 'string'
        ? { action: actionOrPayload }
        : (actionOrPayload || {});
      return request('/api/auth/onboarding', { method: 'POST', body: JSON.stringify(payload) });
    },
    // Launch Foundation Fase 1 (FROZEN seções 5 e 12): login externo, identidades, termos e exclusão.
    firebase: (body) => request('/api/auth/firebase', { method: 'POST', body: JSON.stringify(body || {}) }),
    identities: () => request('/api/auth/identities', { fresh: true }),
    linkFirebase: (idTokenOrPayload, password) => {
      const payload = typeof idTokenOrPayload === 'string'
        ? { id_token: idTokenOrPayload, ...(password !== undefined ? { password } : {}) }
        : { ...(idTokenOrPayload || {}) };
      return request('/api/auth/identities/firebase', { method: 'POST', body: JSON.stringify(payload) });
    },
    unlinkFirebase: (password) => {
      const payload = typeof password === 'string' ? { password } : (password || {});
      return request('/api/auth/identities/firebase', { method: 'DELETE', body: JSON.stringify(payload) });
    },
    acceptTerms: (version) => request('/api/auth/terms', { method: 'POST', body: JSON.stringify({ version }) }),
    deleteAccount: (body) => request('/api/auth/account', { method: 'DELETE', body: JSON.stringify(body || {}) }),
  },

  // Planos e assinatura (Launch Foundation Fase 3, FROZEN seção 6 + Fase F).
  billing: {
    plans: () => request('/api/billing/plans', { fresh: true, cache: 'no-store' }),
    subscription: () => request('/api/billing/subscription', { fresh: true, cache: 'no-store' }),
    payments: () => request('/api/billing/payments', { fresh: true, cache: 'no-store' }),
    checkout: (payload, { idempotencyKey } = {}) => request('/api/billing/checkout', {
      method: 'POST',
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
      body: JSON.stringify(payload || {}),
    }),
    change: (payload, { idempotencyKey } = {}) => request('/api/billing/change', {
      method: 'POST',
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
      body: JSON.stringify(payload || {}),
    }),
    cancel: () => request('/api/billing/cancel', { method: 'POST', body: '{}' }),
  },

  // Convites e pedidos de acesso: só a sessão web do titular (chave de agente recebe 403 needs_session).
  access: {
    listRequests: () => request('/api/access/requests', { fresh: true }),
    dismissRequest: (id) => request(`/api/access/requests/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    listInvites: () => request('/api/access/invites', { fresh: true }),
    createInvite: (payload) => request('/api/access/invites', { method: 'POST', body: JSON.stringify(payload || {}) }),
    revokeInvite: (id) => request(`/api/access/invites/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    listFounders: () => request('/api/access/founders', { fresh: true }),
    revokeFounder: (id) => request(`/api/access/founders/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  },

  // Conexões de IA (OAuth/MCP): rotas autenticadas pela sessão web da conta.
  oauth: {
    getRequest: (id) => request(`/api/oauth/requests/${encodeURIComponent(id)}`, { fresh: true }),
    decide: (id, { approve, scopes } = {}, csrf) => request(`/api/oauth/requests/${encodeURIComponent(id)}/decision`, {
      method: 'POST',
      headers: csrf ? { 'X-Praxis-CSRF': csrf } : {},
      body: JSON.stringify({ approve, ...(scopes !== undefined ? { scopes } : {}) }),
    }),
    listConnections: () => request('/api/oauth/connections', { fresh: true }),
    disconnect: (clientId) => request(`/api/oauth/connections/${encodeURIComponent(clientId)}`, { method: 'DELETE' }),
    testConnection: () => request('/api/oauth/connections/test', { fresh: true }),
  },

  ...tasksApiModule(request),
  ...financeApiModule(request),
  ...projectsApiModule(request),
  ...businessApiModule(request),
  ...crmApiModule(request),
  ...contentApiModule(request),
  ...infraApiModule(request),
  ...businessMoneyApiModule(request),


  ideas: {
    list: (params = {}) => {
      const query = new URLSearchParams({ category: 'ideias', limit: 100, ...params }).toString();
      return request(`/api/tasks?${query}`);
    },
    promoteToTask: (id, data = {}) =>
      request(`/api/ideas/${id}/to-task`, { method: 'POST', body: JSON.stringify(data) }),
  },

  purchases: {
    list: (params = {}) => {
      const query = new URLSearchParams(params).toString();
      return request(`/api/purchases${query ? `?${query}` : ''}`);
    },
    create: (data) => request('/api/purchases', { method: 'POST', body: JSON.stringify(data) }),
    update: (id, data) => request(`/api/purchases/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    delete: (id) => request(`/api/purchases/${id}`, { method: 'DELETE' }),
  },

  // Habits
  habits: {
    list: (params = {}) => {
      const query = new URLSearchParams(params).toString();
      return request(`/api/habits${query ? '?' + query : ''}`);
    },
    create: (data) => request('/api/habits', { method: 'POST', body: JSON.stringify(data) }),
    update: (id, data) => request(`/api/habits/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    reorder: (orderedIds) => request('/api/habits/reorder', { method: 'PATCH', body: JSON.stringify({ ordered_ids: orderedIds }) }),
    reorderChildren: (id, orderedIds) =>
      request(`/api/habits/${id}/children`, {
        method: 'PATCH',
        body: JSON.stringify({ ordered_ids: orderedIds }),
      }),
    delete: (id) => request(`/api/habits/${id}`, { method: 'DELETE' }),
  },

  // Habit Logs — body: { habit_id, date, outcome?: 'done'|'skipped', skip_reason?, note?, completed?, value? }
  habitLogs: {
    list: (params = {}) => {
      const query = new URLSearchParams(params).toString();
      return request(`/api/habit-logs${query ? '?' + query : ''}`);
    },
    create: (data) => request('/api/habit-logs', { method: 'POST', body: JSON.stringify(data) }),
    delete: (id) => request(`/api/habit-logs/${id}`, { method: 'DELETE' }),
  },

  // Wellness
  wellness: {
    list: (params = {}) => {
      const query = new URLSearchParams(params).toString();
      return request(`/api/wellness${query ? '?' + query : ''}`);
    },
    create: (data) => request('/api/wellness', { method: 'POST', body: JSON.stringify(data) }),
  },

  // Focus Sessions
  focus: {
    daily: (date) => request(`/api/focus/daily${date ? '?date=' + encodeURIComponent(date) : ''}`),
    list: (params = {}) => {
      const query = new URLSearchParams(params).toString();
      return request(`/api/focus${query ? '?' + query : ''}`);
    },
    create: (data) => request('/api/focus', { method: 'POST', body: JSON.stringify(data) }),
    stats: (days = 30) => request(`/api/focus/stats?days=${days}`),
  },

  // Goals
  goals: {
    list: (params = {}) => {
      const query = new URLSearchParams(params).toString();
      return request(`/api/goals${query ? '?' + query : ''}`);
    },
    get: (id) => request(`/api/goals/${id}`),
    create: (data) => request('/api/goals', { method: 'POST', body: JSON.stringify(data) }),
    update: (id, data) => request(`/api/goals/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id) => request(`/api/goals/${id}`, { method: 'DELETE' }),
  },

  // User Settings
  ops: {
    backupMeta: () => request('/api/ops/backup-meta'),
    agentBoard: () => request('/api/ops/agent-board', { fresh: true, cache: 'no-store' }),
    governance: () => request('/api/ops/governance', { fresh: true, cache: 'no-store' }),
    exportData: () => request('/api/export', { fresh: true, cache: 'no-store' }),
  },

  user: {
    getSettings: () => request('/api/user/settings'),
    updateSettings: (data) => request('/api/user/settings', { method: 'PUT', body: JSON.stringify(data) }),
  },

  // Parse Voice (LLM)
  parseVoice: (text) => request('/api/parse-voice', { method: 'POST', body: JSON.stringify({ text }) }),

  captures: {
    list: (params = {}) => {
      const q = new URLSearchParams(params).toString();
      return request(`/api/captures${q ? `?${q}` : ''}`);
    },
    pendingCount: () => request('/api/captures/pending-count'),
    get: (id) => request(`/api/captures/${id}`),
    createText: (text, source = 'share') =>
      request('/api/captures/text', {
        method: 'POST',
        body: JSON.stringify({ text, source }),
      }),
    retry: async (id) => {
      const res = await fetch(`${PRAXIS_API}/api/captures/${id}/retry`, {
        method: 'POST',
        body: '{}',
        headers: { 'Content-Type': 'application/json', ...traceHeaders() },
        credentials: 'include',
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw failedResponse(res, body, '/api/captures', res.headers.get('x-request-id'), 'Retry failed');
      return body;
    },
    saveParsed: (id, parsedItems) =>
      request(`/api/captures/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ parsed_items: parsedItems }),
      }),
    archive: (id) =>
      request(`/api/captures/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'archived' }),
      }),
    submitAudio: async (audioBlob) => {
      const formData = new FormData();
      formData.append('audio', audioBlob, 'audio.webm');
      const res = await fetch(`${PRAXIS_API}/api/captures`, {
        method: 'POST',
        body: formData,
        headers: traceHeaders(),
        credentials: 'include',
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw failedResponse(res, body, '/api/captures', res.headers.get('x-request-id'), 'Capture failed');
      return body;
    },
  },

  // Gamification
  gamification: {
    get: () => request('/api/gamification'),
    addXp: (amount, reason) =>
      request('/api/gamification/add-xp', {
        method: 'POST',
        body: JSON.stringify({ amount, reason }),
      }),
    checkAchievements: () =>
      request('/api/gamification/check-achievements', {
        method: 'POST',
      }),
    setFeaturedAchievements: (achievement_ids) =>
      request('/api/gamification/featured-achievements', {
        method: 'PUT',
        body: JSON.stringify({ achievement_ids }),
      }),
    shop: () => request('/api/gamification/shop'),
    buyItem: (item_id) =>
      request('/api/gamification/shop/buy', {
        method: 'POST',
        body: JSON.stringify({ item_id }),
      }),
    equipItem: (item_id) =>
      request('/api/gamification/shop/equip', {
        method: 'POST',
        body: JSON.stringify({ item_id }),
      }),
    ranking: () => request('/api/gamification/ranking', { fresh: true, cache: 'no-store' }),
    joinRanking: (nickname) =>
      request('/api/gamification/ranking/join', {
        method: 'POST',
        body: JSON.stringify({ nickname }),
      }),
    leaveRanking: () =>
      request('/api/gamification/ranking', {
        method: 'DELETE',
      }),
  },

  // Insights
  insights: {
    dayStreak: () => request('/api/insights/day-streak'),
    yearMap: () => request('/api/insights/year-map'),
    bestHours: () => request('/api/insights/best-hours'),
    correlation: (days = 60) => request(`/api/insights/correlation?days=${days}`),
    weekly: (weekStart) =>
      request(`/api/insights/weekly${weekStart ? `?week_start=${encodeURIComponent(weekStart)}` : ''}`),
    avoidance: (params = {}) => {
      const q = new URLSearchParams(params).toString();
      return request(`/api/insights/avoidance${q ? `?${q}` : ''}`);
    },
  },

  search: (q, signal) => request('/api/search?' + new URLSearchParams({ q }), { signal, fresh: true }),
  praxia: {
    ask: (question_id, signal) => request('/api/praxia/ask', { method: 'POST', body: JSON.stringify({ question_id }), signal }),
    confront: (body = {}) =>
      request('/api/praxia/confront', { method: 'POST', body: JSON.stringify(body) }),
    chat: (body = {}, signal) =>
      request('/api/praxia/chat', { method: 'POST', body: JSON.stringify(body), signal }),
    usage: (signal) =>
      request('/api/praxia/usage', { fresh: true, cache: 'no-store', signal }),
  },

  // Weekly reviews
  review: {
    summary: (period, date, source) => {
      const params = new URLSearchParams({ period, date });
      if (source) params.set('source', source);
      return request('/api/review/summary?' + params);
    },
  },

  weeklyReviews: {
    list: (limit = 12) => request(`/api/weekly-reviews?limit=${limit}`),
    current: (date) => request(`/api/weekly-reviews/current${date ? '?date=' + date : ''}`),
    save: (data) => request('/api/weekly-reviews', { method: 'POST', body: JSON.stringify(data) }),
    delete: (id) => request(`/api/weekly-reviews/${id}`, { method: 'DELETE' }),
  },

  // Calendar
  getTodayCalendar: () => request('/api/calendar/today'),

  // Transcription
  transcribe: async (audioBlob) => {
    const formData = new FormData();
    formData.append('audio', audioBlob, 'audio.webm');
    const res = await fetch(`${PRAXIS_API}/api/transcribe`, {
      method: 'POST',
      body: formData,
      headers: traceHeaders(),
      credentials: 'include',
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw failedResponse(res, body, '/api/transcribe', res.headers.get('x-request-id'), 'Transcription failed');
    }
    return res.json();
  },

  // Today panel summary
  today: {
    summary: () => request('/api/today/summary', { fresh: true, cache: 'no-store' }),
  },

  // Ajuda e pedidos de suporte (Fase G)
  support: {
    config: () => request('/api/support/config', { fresh: true, cache: 'no-store' }),
    createRequest: (data) => request('/api/support/requests', { method: 'POST', body: JSON.stringify(data) }),
    listRequests: () => request('/api/support/requests', { fresh: true, cache: 'no-store' }),
    resolveRequest: (id) => request(`/api/support/requests/${encodeURIComponent(id)}/resolve`, { method: 'POST' }),
  },
};

export default praxisApi;
