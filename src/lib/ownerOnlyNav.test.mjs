import test from 'node:test';
import assert from 'node:assert/strict';
import { filterSecondaryNav, secondaryNavItems } from './praxisNav.js';
import { DEFAULT_ENABLED_MODULES, MODULE_CATALOG, visibleModulesForUser } from './modules.js';
import { resolveMenuAccess, resolveNavItemsWithAccess } from './planAccess.js';
import { resolveBusinessTab, visibleBusinessTabs } from './business.js';

const LEGACY_OWNER = {
  id: 'u-owner',
  legacy_owner: true,
  is_demo: false,
  access: {
    plan: 'interno',
    effective_plan: 'interno',
    enforced: true,
    entitlements: ['core', 'praxia_basic', 'praxia_plus', 'voice', 'mcp', 'finance_full', 'reviews_smart', 'crm', 'content', 'business', 'governance'],
    read_only: [],
  },
};

const BUSINESS_GUEST = {
  id: 'u-biz',
  legacy_owner: false,
  is_demo: false,
  access: {
    plan: 'business',
    effective_plan: 'business',
    enforced: true,
    entitlements: ['core', 'praxia_basic', 'praxia_plus', 'voice', 'mcp', 'finance_full', 'reviews_smart', 'crm', 'content', 'business', 'governance'],
    read_only: [],
  },
};

const FREE_GUEST = {
  id: 'u-free',
  legacy_owner: false,
  is_demo: false,
  access: {
    plan: 'free',
    effective_plan: 'free',
    enforced: true,
    entitlements: ['core', 'praxia_basic'],
    read_only: [],
  },
};

const DEMO_USER = {
  id: 'u-demo',
  legacy_owner: false,
  is_demo: true,
  access: {
    plan: 'demo',
    effective_plan: 'demo',
    enforced: true,
    entitlements: ['core', 'praxia_basic', 'praxia_plus', 'voice', 'mcp', 'finance_full', 'reviews_smart', 'crm', 'content', 'business', 'governance'],
    read_only: [],
  },
};

test('menu lateral: CRM nunca aparece para convidado Business, Free ou Demo mesmo se habilitado nos módulos', () => {
  const allOn = { ...DEFAULT_ENABLED_MODULES, crm: true, negocios: true, conteudo: true };

  for (const user of [BUSINESS_GUEST, FREE_GUEST, DEMO_USER]) {
    const resolved = resolveNavItemsWithAccess(secondaryNavItems, { enabledModules: allOn, user });
    assert.equal(resolved.some((item) => item.path === '/crm' || item.moduleId === 'crm'), false, `CRM oculto para ${user.id}`);
    assert.equal(resolved.some((item) => item.path === '/negocios'), true, `Negócios visível para ${user.id}`);
    assert.equal(resolved.some((item) => item.path === '/conteudo'), true, `Conteúdo visível para ${user.id}`);

    const filtered = filterSecondaryNav(secondaryNavItems, { enabledModules: allOn, user });
    assert.equal(filtered.some((item) => item.path === '/crm'), false, `filterSecondaryNav oculta CRM para ${user.id}`);

    const menuAccess = resolveMenuAccess(allOn, user);
    assert.equal(menuAccess.active.includes('crm'), false, `resolveMenuAccess oculta CRM ativo para ${user.id}`);
    assert.equal(menuAccess.locked.some((item) => item.moduleId === 'crm'), false, `resolveMenuAccess não mostra CRM travado para ${user.id}`);
  }
});

test('menu lateral: conta legacy do João continua vendo CRM, Negócios e Conteúdo', () => {
  const allOn = { ...DEFAULT_ENABLED_MODULES, crm: true, negocios: true, conteudo: true };
  const resolved = resolveNavItemsWithAccess(secondaryNavItems, { enabledModules: allOn, user: LEGACY_OWNER });
  assert.equal(resolved.some((item) => item.path === '/crm'), true);
  assert.equal(resolved.some((item) => item.path === '/negocios'), true);
  assert.equal(resolved.some((item) => item.path === '/conteudo'), true);

  const filtered = filterSecondaryNav(secondaryNavItems, { enabledModules: allOn, user: LEGACY_OWNER });
  assert.equal(filtered.some((item) => item.path === '/crm'), true);
});

test('catálogo de módulos visíveis em Configurações oculta itens exclusivos do dono para não-legacy', () => {
  const guestModules = visibleModulesForUser(MODULE_CATALOG, BUSINESS_GUEST);
  assert.equal(guestModules.some((m) => m.id === 'crm'), false);
  assert.equal(guestModules.some((m) => m.id === 'frentes'), false);
  assert.equal(guestModules.some((m) => m.id === 'negocios'), true);
  assert.equal(guestModules.some((m) => m.id === 'conteudo'), true);

  const ownerModules = visibleModulesForUser(MODULE_CATALOG, LEGACY_OWNER);
  assert.equal(ownerModules.some((m) => m.id === 'crm'), true);
  assert.equal(ownerModules.some((m) => m.id === 'frentes'), true);
});

test('abas de Negócios: Infra e Quadro de agentes só existem para conta legacy', () => {
  const guestTabs = visibleBusinessTabs({ isLegacyOwner: false }).map((t) => t.id);
  assert.equal(guestTabs.includes('infra'), false);
  assert.equal(guestTabs.includes('quadro'), false);
  assert.notEqual(resolveBusinessTab('infra', { isLegacyOwner: false }), 'infra');
  assert.notEqual(resolveBusinessTab('quadro', { isLegacyOwner: false }), 'quadro');

  const ownerTabs = visibleBusinessTabs({ isLegacyOwner: true }).map((t) => t.id);
  assert.equal(ownerTabs.includes('infra'), true);
  assert.equal(ownerTabs.includes('quadro'), true);
  assert.equal(resolveBusinessTab('infra', { isLegacyOwner: true }), 'infra');
  assert.equal(resolveBusinessTab('quadro', { isLegacyOwner: true }), 'quadro');
});
