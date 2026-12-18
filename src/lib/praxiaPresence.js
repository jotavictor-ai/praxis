/**
 * Regras puras de visibilidade, acesso, estados do mascote e geometria do botão flutuante da PraxIA.
 * Sem React e com imports relativos com extensão .js para rodar direto no Node.
 */
import { getEntitlementAccess } from './planAccess.js';

export const PRAXIA_CELEBRATION_MS = 1500;

export const DESKTOP_FAB_LAYOUT = Object.freeze({
  praxia: Object.freeze({ size: 56, right: 24, bottom: 24 }),
  voice: Object.freeze({ size: 56, right: 24, bottom: 96 }),
});

export const MOBILE_FAB_LAYOUT = Object.freeze({
  praxia: Object.freeze({ size: 48, right: 16, bottom: 88 }),
  bottomNavHeight: 76,
});

const HIDDEN_EXACT_PATHS = new Set([
  '/login',
  '/entrar',
  '/pedir-acesso',
  '/termos',
  '/privacidade',
  '/conectar-ia/autorizar',
  '/praxis-ia',
]);

const HIDDEN_PREFIX_PATHS = Object.freeze(['/convite/']);

/**
 * Avalia se a conta autenticada tem PraxIA disponível.
 * Distingue bloqueio por plano (`plan`) de módulo desligado nas configurações (`module_disabled`).
 */
export function resolvePraxiaAccess({ user = null, enabledModules = null } = {}) {
  if (!user) return { allowed: false, reason: 'unauthenticated' };

  const basicAccess = getEntitlementAccess(user, 'praxia_basic');
  const plusAccess = getEntitlementAccess(user, 'praxia_plus');
  if (basicAccess === 'locked' && plusAccess === 'locked') {
    return { allowed: false, reason: 'plan' };
  }

  if (enabledModules && Object.prototype.hasOwnProperty.call(enabledModules, 'praxis-ia') && !enabledModules['praxis-ia']) {
    return { allowed: false, reason: 'module_disabled' };
  }

  return { allowed: true, reason: 'ok' };
}

/**
 * Decide se o botão flutuante da PraxIA deve aparecer na tela atual.
 * Some na Landing deslogada, login, convite, onboarding, tela própria da PraxIA e quando a conta não tem PraxIA.
 */
export function shouldShowPraxiaFab({
  pathname = '/',
  isAuthenticated = false,
  user = null,
  enabledModules = null,
  onboardingPending = false,
} = {}) {
  if (!isAuthenticated || !user) return false;
  if (onboardingPending) return false;

  const cleanPath = String(pathname || '/').trim() || '/';
  if (HIDDEN_EXACT_PATHS.has(cleanPath)) return false;
  if (HIDDEN_PREFIX_PATHS.some((prefix) => cleanPath.startsWith(prefix))) return false;

  return resolvePraxiaAccess({ user, enabledModules }).allowed;
}

/** Calcula o estado visual do mascote da PraxIA (`parado`, `pensando`, `comemorando`). */
export function computePraxiaMascotState({
  isSending = false,
  isConfirming = false,
  celebrating = false,
} = {}) {
  if (isSending || isConfirming) return 'pensando';
  if (celebrating) return 'comemorando';
  return 'parado';
}

/** Só comemora quando a pessoa confirmou uma ação e o servidor devolveu conclusão (`done`). */
export function shouldCelebrateActionConfirm({ decision, actions } = {}) {
  if (decision !== 'confirm') return false;
  return Array.isArray(actions) && actions.some((item) => item?.status === 'done');
}

/** Verifica sobreposição geométrica entre dois retângulos `{ left, right, top, bottom }`. */
export function hasRectOverlap(a, b) {
  if (!a || !b) return false;
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}
