// Regras puras do tour da conta de demonstração (sem React).
// Textos canônicos de COPY-PRIMEIRO-MINUTO.md parte C.

export const TOUR_STORAGE_PREFIX = 'praxis:tour:';
export const TOUR_OPEN_EVENT = 'praxis:tour-open';
export const TOUR_TARGET_TIMEOUT_MS = 3000;
export const TOUR_MOBILE_HEADER_MARGIN = 8;
export const TOUR_MOBILE_CARD_MARGIN = 8;
export const TOUR_MOBILE_CARD_FALLBACK_OFFSET = 320;

export const TOUR_STEPS = Object.freeze([
  Object.freeze({
    id: 'hoje',
    route: '/',
    target: 'hoje-agora',
    title: 'Isto é o Hoje',
    body: 'O que importa agora fica no topo. Embaixo, o dia em linha do tempo.',
  }),
  Object.freeze({
    id: 'habitos',
    route: '/habitos',
    target: 'habitos-lista',
    title: 'Hábitos com sequência',
    body: 'Um toque marca. Dia ruim? "Não rolou" registra sem quebrar a sequência.',
  }),
  Object.freeze({
    id: 'tarefas',
    route: '/tarefas',
    target: 'tarefas-lista',
    title: 'Tarefas do dia e da semana',
    body: 'O que venceu continua aqui até você resolver.',
  }),
  Object.freeze({
    id: 'financas',
    route: '/financas',
    target: 'financas-caixa',
    title: 'Quanto dá para gastar',
    body: 'Contas, cartões e o que vence nos próximos 7 dias.',
  }),
  Object.freeze({
    id: 'negocios',
    route: '/negocios',
    target: 'negocios-visao',
    title: 'Clientes num painel só',
    body: 'Propostas, contratos e o dinheiro de cada cliente.',
  }),
  Object.freeze({
    id: 'praxia',
    route: '/praxis-ia',
    target: 'praxia-perguntas',
    title: 'Pergunte sobre a semana',
    body: 'Na conta de exemplo, as respostas seguem regras simples. Na sua conta, a praxIA lê os seus registros.',
  }),
]);

export const TOUR_END = Object.freeze({
  title: 'Gostou?',
  body: 'Peça seu convite e use o Praxis com a sua rotina.',
  ctaLabel: 'Pedir convite',
  ctaRoute: '/pedir-acesso',
  dismissLabel: 'Continuar explorando',
});

function defaultStorage() {
  try {
    return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

export function clampTourStep(step) {
  const num = Number(step);
  if (!Number.isFinite(num)) return 1;
  return Math.min(TOUR_STEPS.length, Math.max(1, Math.trunc(num)));
}

export function tourAccountId(userOrId) {
  if (typeof userOrId === 'string' || typeof userOrId === 'number') {
    return String(userOrId).trim();
  }
  if (userOrId && typeof userOrId === 'object') {
    return String(userOrId.id || userOrId.username || '').trim();
  }
  return '';
}

export function tourStorageKey(userOrId) {
  const id = tourAccountId(userOrId);
  return id ? `${TOUR_STORAGE_PREFIX}${id}` : null;
}

export function initialTourState() {
  return { step: 1, done: false, showEnd: false };
}

export function normalizeTourState(raw) {
  if (!raw || typeof raw !== 'object') return initialTourState();
  return {
    step: clampTourStep(raw.step),
    done: Boolean(raw.done),
    showEnd: false,
  };
}

export function getTourStep(step) {
  const index = clampTourStep(step) - 1;
  return TOUR_STEPS[index] || null;
}

export function isLastTourStep(step) {
  return clampTourStep(step) === TOUR_STEPS.length;
}

export function nextTourStep(state) {
  const current = state || initialTourState();
  if (current.showEnd) {
    return { step: TOUR_STEPS.length, done: Boolean(current.done), showEnd: true };
  }
  const step = clampTourStep(current.step);
  if (step >= TOUR_STEPS.length) {
    return { step: TOUR_STEPS.length, done: Boolean(current.done), showEnd: true };
  }
  return { step: step + 1, done: false, showEnd: false };
}

export function prevTourStep(state) {
  const current = state || initialTourState();
  if (current.showEnd) {
    return { step: TOUR_STEPS.length, done: Boolean(current.done), showEnd: false };
  }
  const step = clampTourStep(current.step);
  return { step: Math.max(1, step - 1), done: Boolean(current.done), showEnd: false };
}

export function completeTour(state) {
  return {
    step: clampTourStep(state?.step),
    done: true,
    showEnd: false,
  };
}

export function reopenTour() {
  return { step: 1, done: false, showEnd: false };
}

export function shouldAutoOpenTour(state) {
  return !state?.done;
}

export function loadTourState(userOrId, storage = defaultStorage()) {
  const key = tourStorageKey(userOrId);
  if (!key || !storage) return initialTourState();
  try {
    const raw = storage.getItem(key);
    if (!raw) return initialTourState();
    return normalizeTourState(JSON.parse(raw));
  } catch {
    return initialTourState();
  }
}

export function saveTourState(userOrId, state, storage = defaultStorage()) {
  const key = tourStorageKey(userOrId);
  if (!key || !storage) return false;
  try {
    const payload = {
      step: clampTourStep(state?.step),
      done: Boolean(state?.done),
    };
    storage.setItem(key, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function reopenTourForAccount(userOrId, storage = defaultStorage()) {
  const next = reopenTour();
  saveTourState(userOrId, next, storage);
  return next;
}

export function openDemoTour(target = typeof window !== 'undefined' ? window : null) {
  if (!target?.dispatchEvent) return;
  const evt = typeof CustomEvent === 'function'
    ? new CustomEvent(TOUR_OPEN_EVENT)
    : { type: TOUR_OPEN_EVENT };
  target.dispatchEvent(evt);
}

/** Decide se vale rolar o alvo para a vista sem mexer na tela quando ele já aparece bem. */
export function isRectOutsideViewport(rect, viewportHeight, { topOffset = 12, bottomOffset = 12 } = {}) {
  if (!rect || !Number.isFinite(viewportHeight) || viewportHeight <= 0) return false;
  const usableTop = Math.max(0, topOffset);
  const usableBottom = Math.max(usableTop + 40, viewportHeight - Math.max(0, bottomOffset));
  if (rect.bottom <= usableTop || rect.top >= usableBottom) return true;
  if (rect.top < usableTop) return true;
  if (rect.height <= usableBottom - usableTop && rect.bottom > usableBottom) return true;
  return false;
}

/**
 * Calcula a rolagem vertical (scrollY) para manter o alvo visível na área livre entre o
 * cabeçalho fixo e o cartão do tour (celular/tablet). Devolve null quando não precisa rolar.
 */
export function computeTourScrollTarget(rect, currentScrollY, freeArea) {
  if (!rect || !freeArea) return null;
  const top = Number(rect.top);
  const scrollY = Number(currentScrollY);
  const rawFreeTop = Number(freeArea.top);
  const rawFreeBottom = Number(freeArea.bottom);
  if (
    !Number.isFinite(top)
    || !Number.isFinite(scrollY)
    || !Number.isFinite(rawFreeTop)
    || !Number.isFinite(rawFreeBottom)
  ) {
    return null;
  }

  const hasHeight = rect.height != null && Number.isFinite(Number(rect.height));
  const hasBottom = rect.bottom != null && Number.isFinite(Number(rect.bottom));
  const height = hasHeight ? Number(rect.height) : hasBottom ? Number(rect.bottom) - top : NaN;
  if (!Number.isFinite(height) || height <= 0) return null;

  const bottom = hasBottom ? Number(rect.bottom) : top + height;
  const freeTop = Math.max(0, rawFreeTop);
  const freeBottom = rawFreeBottom;
  const freeHeight = freeBottom - freeTop;

  // Área livre mínima/negativa ou alvo maior que a área: alinha o topo ao topo da área livre.
  if (freeHeight <= 0 || height > freeHeight) {
    const desiredScrollY = Math.max(0, Math.round(scrollY + (top - freeTop)));
    return Math.abs(desiredScrollY - scrollY) < 1 ? null : desiredScrollY;
  }

  // Alvo já inteiro dentro da área livre: não precisa rolar.
  if (top >= freeTop && bottom <= freeBottom) {
    return null;
  }

  // Alvo cabe na área livre, mas está fora (acima ou abaixo): centraliza na área livre.
  const desiredTop = freeTop + (freeHeight - height) / 2;
  const desiredScrollY = Math.max(0, Math.round(scrollY + (top - desiredTop)));
  return Math.abs(desiredScrollY - scrollY) < 1 ? null : desiredScrollY;
}

/** Caixa do realce presa dentro da largura da janela para nunca criar rolagem lateral. */
export function computeSpotlightBox(rect, viewportWidth, viewportHeight, pad = 6) {
  const margin = 4;
  const maxRight = Math.max(margin + 1, viewportWidth - margin);
  const left = Math.max(margin, rect.left - pad);
  const right = Math.min(maxRight, rect.right + pad);
  const top = rect.top - pad;
  const height = Math.max(24, rect.height + pad * 2);
  return {
    x: Math.round(left),
    y: Math.round(top),
    width: Math.max(24, Math.round(right - left)),
    height: Math.round(Math.min(height, Math.max(viewportHeight * 2, height))),
    radius: 18,
  };
}
