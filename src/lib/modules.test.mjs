import test from 'node:test';
import assert from 'node:assert/strict';
import { filterMobileNav, filterSecondaryNav, mobileNavItems, secondaryNavItems } from './praxisNav.js';
import { DEFAULT_ENABLED_MODULES, MODULE_CATALOG, readEnabledModules, writeEnabledModules } from './modules.js';
import { adoptAccount, releaseAccount } from './accountScope.js';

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

test('barra de baixo do celular esconde Finanças quando o módulo está desligado', () => {
  const all = filterMobileNav(mobileNavItems, DEFAULT_ENABLED_MODULES).map((item) => item.path);
  assert.deepEqual(all, ['/', '/habitos', '/tarefas', '/financas']);
  const semFinancas = filterMobileNav(mobileNavItems, { ...DEFAULT_ENABLED_MODULES, financas: false }).map((item) => item.path);
  assert.deepEqual(semFinancas, ['/', '/habitos', '/tarefas']);
});

function fakeStorage() {
  const map = new Map();
  return {
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test('a escolha de módulos sobrevive à troca de conta e não vaza para outra conta', () => {
  const local = fakeStorage();
  const session = fakeStorage();
  const storages = { local, session };
  const previousWindow = globalThis.window;
  globalThis.window = { localStorage: local, dispatchEvent: () => true };
  try {
    adoptAccount('conta-a', storages);
    writeEnabledModules({ ...DEFAULT_ENABLED_MODULES, financas: false });
    assert.equal(readEnabledModules().financas, false);

    adoptAccount('conta-b', storages);
    assert.equal(readEnabledModules().financas, true, 'a conta B não herda a escolha da A');

    releaseAccount(storages);
    assert.equal(readEnabledModules().financas, true, 'sem conta confirmada, vale o padrão');
    writeEnabledModules({ ...DEFAULT_ENABLED_MODULES, financas: false });
    assert.equal(local.getItem('praxis:modules:default'), null, 'sem conta, nada é gravado');

    adoptAccount('conta-a', storages);
    assert.equal(readEnabledModules().financas, false, 'a conta A volta e encontra a própria escolha');
  } finally {
    globalThis.window = previousWindow;
  }
});
