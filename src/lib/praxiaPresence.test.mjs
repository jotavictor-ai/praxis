import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DESKTOP_FAB_LAYOUT,
  MOBILE_FAB_LAYOUT,
  PRAXIA_CELEBRATION_MS,
  computePraxiaMascotState,
  hasRectOverlap,
  resolvePraxiaAccess,
  shouldCelebrateActionConfirm,
  shouldShowPraxiaFab,
} from './praxiaPresence.js';

const legacyUser = { id: 'legacy', legacy_owner: true, access: { plan: 'interno', enforced: false, entitlements: [] } };
const freeWithPraxia = {
  id: 'u-free',
  legacy_owner: false,
  access: { plan: 'free', enforced: true, entitlements: ['core', 'praxia_basic'], read_only: [] },
};
const lockedWithoutPraxia = {
  id: 'u-locked',
  legacy_owner: false,
  access: { plan: 'free', enforced: true, entitlements: ['core'], read_only: [] },
};

test('resolvePraxiaAccess libera conta com direito e identifica plano bloqueado ou módulo desligado', () => {
  assert.deepEqual(resolvePraxiaAccess({ user: null }), { allowed: false, reason: 'unauthenticated' });
  assert.deepEqual(resolvePraxiaAccess({ user: legacyUser }), { allowed: true, reason: 'ok' });
  assert.deepEqual(resolvePraxiaAccess({ user: freeWithPraxia }), { allowed: true, reason: 'ok' });
  assert.deepEqual(resolvePraxiaAccess({ user: lockedWithoutPraxia }), { allowed: false, reason: 'plan' });
  assert.deepEqual(
    resolvePraxiaAccess({ user: freeWithPraxia, enabledModules: { 'praxis-ia': false } }),
    { allowed: false, reason: 'module_disabled' },
  );
  assert.deepEqual(
    resolvePraxiaAccess({ user: freeWithPraxia, enabledModules: { 'praxis-ia': true } }),
    { allowed: true, reason: 'ok' },
  );
});

test('shouldShowPraxiaFab some na Landing deslogada, login, convite, onboarding, tela própria e sem PraxIA', () => {
  // Rotas principais autenticadas mostram o botão
  for (const pathname of ['/', '/habitos', '/tarefas', '/foco', '/financas', '/metas', '/revisao-semanal', '/configuracoes', '/captura']) {
    assert.equal(
      shouldShowPraxiaFab({ pathname, isAuthenticated: true, user: freeWithPraxia }),
      true,
      `deve aparecer em ${pathname}`,
    );
  }

  // Landing (deslogada), login, convite, pedido de acesso, onboarding e tela própria escondem
  assert.equal(shouldShowPraxiaFab({ pathname: '/', isAuthenticated: false, user: null }), false, 'Landing deslogada');
  assert.equal(shouldShowPraxiaFab({ pathname: '/entrar', isAuthenticated: true, user: freeWithPraxia }), false, 'login /entrar');
  assert.equal(shouldShowPraxiaFab({ pathname: '/login', isAuthenticated: true, user: freeWithPraxia }), false, 'login /login');
  assert.equal(shouldShowPraxiaFab({ pathname: '/convite/tok123', isAuthenticated: true, user: freeWithPraxia }), false, 'convite');
  assert.equal(shouldShowPraxiaFab({ pathname: '/pedir-acesso', isAuthenticated: true, user: freeWithPraxia }), false, 'pedir-acesso');
  assert.equal(shouldShowPraxiaFab({ pathname: '/praxis-ia', isAuthenticated: true, user: freeWithPraxia }), false, 'tela própria da PraxIA');
  assert.equal(shouldShowPraxiaFab({ pathname: '/', isAuthenticated: true, user: freeWithPraxia, onboardingPending: true }), false, 'onboarding');

  // Conta sem PraxIA (plano ou módulo desligado) esconde o botão
  assert.equal(shouldShowPraxiaFab({ pathname: '/', isAuthenticated: true, user: lockedWithoutPraxia }), false, 'sem entitlement');
  assert.equal(
    shouldShowPraxiaFab({ pathname: '/', isAuthenticated: true, user: freeWithPraxia, enabledModules: { 'praxis-ia': false } }),
    false,
    'módulo desligado',
  );
});

test('estados do mascote e comemoração de 1,5 s ao concluir ação confirmada', () => {
  assert.equal(PRAXIA_CELEBRATION_MS, 1500);
  assert.equal(computePraxiaMascotState({ isSending: false, isConfirming: false, celebrating: false }), 'parado');
  assert.equal(computePraxiaMascotState({ isSending: true, isConfirming: false, celebrating: false }), 'pensando');
  assert.equal(computePraxiaMascotState({ isSending: false, isConfirming: true, celebrating: true }), 'pensando');
  assert.equal(computePraxiaMascotState({ isSending: false, isConfirming: false, celebrating: true }), 'comemorando');

  assert.equal(shouldCelebrateActionConfirm({ decision: 'confirm', actions: [{ status: 'done' }] }), true);
  assert.equal(shouldCelebrateActionConfirm({ decision: 'confirm', actions: [{ status: 'failed' }] }), false);
  assert.equal(shouldCelebrateActionConfirm({ decision: 'cancel', actions: [{ status: 'done' }] }), false);
  assert.equal(shouldCelebrateActionConfirm({ decision: 'cancel', actions: [{ status: 'canceled' }] }), false);
  assert.equal(shouldCelebrateActionConfirm({ decision: 'confirm', actions: [] }), false);
});

test('geometria do FAB respeita 56px desktop, 48px celular, acima da barra móvel e sem sobrepor botão de voz', () => {
  assert.equal(DESKTOP_FAB_LAYOUT.praxia.size, 56);
  assert.equal(MOBILE_FAB_LAYOUT.praxia.size, 48);

  // Desktop 1440x900: PraxIA e botão de voz não se sobrepõem
  const vhDesktop = 900;
  const vwDesktop = 1440;
  const toRect = (item, vw, vh) => ({
    left: vw - item.right - item.size,
    right: vw - item.right,
    top: vh - item.bottom - item.size,
    bottom: vh - item.bottom,
  });
  const desktopPraxia = toRect(DESKTOP_FAB_LAYOUT.praxia, vwDesktop, vhDesktop);
  const desktopVoice = toRect(DESKTOP_FAB_LAYOUT.voice, vwDesktop, vhDesktop);
  assert.equal(hasRectOverlap(desktopPraxia, desktopVoice), false, 'PraxIA e voz não podem se sobrepor no desktop');
  assert.ok(desktopPraxia.top - desktopVoice.bottom >= 12, 'folga mínima de 12px entre voz e PraxIA');

  // Celular 360x780 e 390x844: PraxIA fica acima da barra inferior sem sobrepor
  for (const [vw, vh] of [[360, 780], [390, 844]]) {
    const fabRect = toRect(MOBILE_FAB_LAYOUT.praxia, vw, vh);
    const navRect = {
      left: 12,
      right: vw - 12,
      top: vh - MOBILE_FAB_LAYOUT.bottomNavHeight,
      bottom: vh,
    };
    assert.equal(hasRectOverlap(fabRect, navRect), false, `FAB não sobrepõe barra inferior em ${vw}x${vh}`);
    assert.ok(navRect.top - fabRect.bottom >= 8, `folga acima da barra inferior em ${vw}x${vh}`);
  }
});
