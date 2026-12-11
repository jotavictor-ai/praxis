import test from 'node:test';
import assert from 'node:assert/strict';
import { filterSecondaryNav, secondaryNavItems } from './praxisNav.js';
import { DEFAULT_ENABLED_MODULES, MODULE_CATALOG } from './modules.js';

test('Frentes fica oculta do menu padrão por decisão de 10/12 e pode ser reativada via módulo', () => {
  const defaultVisible = filterSecondaryNav(secondaryNavItems, { unlockedAchievementCount: 0 });
  assert.equal(defaultVisible.some((item) => item.path === '/frentes'), false);
  assert.equal(defaultVisible.some((item) => item.path === '/negocios'), true);
  assert.equal(defaultVisible.some((item) => item.path === '/praxis-ia'), true);

  const withFrentes = filterSecondaryNav(secondaryNavItems, {
    unlockedAchievementCount: 0,
    enabledModules: { ...DEFAULT_ENABLED_MODULES, frentes: true },
  });
  assert.equal(withFrentes.some((item) => item.path === '/frentes'), true);
});

test('Conquistas continua condicionada a ter pelo menos uma conquista desbloqueada', () => {
  const hidden = filterSecondaryNav(secondaryNavItems, { unlockedAchievementCount: 0 });
  assert.equal(hidden.some((item) => item.path === '/conquistas'), false);

  const shown = filterSecondaryNav(secondaryNavItems, { unlockedAchievementCount: 1 });
  assert.equal(shown.some((item) => item.path === '/conquistas'), true);
});

test('catálogo modular cobre todas as áreas e mantém Frentes desligada por padrão', () => {
  assert.equal(DEFAULT_ENABLED_MODULES.frentes, false);
  assert.equal(DEFAULT_ENABLED_MODULES.hoje, true);
  assert.equal(DEFAULT_ENABLED_MODULES.negocios, true);
  assert.ok(MODULE_CATALOG.length >= 15);
});
