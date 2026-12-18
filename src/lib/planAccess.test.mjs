import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_ENABLED_MODULES } from './modules.js';
import {
  getEntitlementAccess,
  getModulePlanState,
  getPlanRequiredInfo,
  hiddenBusinessModules,
  isBusinessPlanUser,
  isLegacyOwnerUser,
  isPlanEnforced,
  isPlanRequiredError,
  planDisplayName,
  requiredPlanForEntitlement,
  resolveMenuAccess,
  resolveNavItemsWithAccess,
  resolvePreferredModules,
  summarizeReadOnlyAccess,
} from './planAccess.js';

const FREE_ENFORCED_USER = {
  id: 'u-free',
  legacy_owner: false,
  is_demo: false,
  access: {
    plan: 'free',
    effective_plan: 'free',
    status: 'active',
    enforced: true,
    entitlements: ['core', 'praxia_basic'],
    read_only: [],
  },
  onboarding: {
    status: 'done',
    preferences: {
      modules: { ...DEFAULT_ENABLED_MODULES, financas: false, compras: false, negocios: true, crm: true, conteudo: false },
      ai_mode: 'praxia',
      goals: ['rotina', 'trabalho'],
    },
  },
};

const PRO_ENFORCED_USER = {
  id: 'u-pro',
  legacy_owner: false,
  is_demo: false,
  access: {
    plan: 'pro',
    effective_plan: 'pro',
    status: 'active',
    enforced: true,
    entitlements: ['core', 'praxia_basic', 'praxia_plus', 'voice', 'mcp', 'finance_full', 'reviews_smart'],
    read_only: [],
  },
};

const BUSINESS_ENFORCED_USER = {
  id: 'u-biz',
  legacy_owner: false,
  is_demo: false,
  access: {
    plan: 'business',
    effective_plan: 'business',
    status: 'active',
    enforced: true,
    entitlements: ['core', 'praxia_basic', 'praxia_plus', 'voice', 'mcp', 'finance_full', 'reviews_smart', 'crm', 'content', 'business', 'governance'],
    read_only: [],
  },
};

const LEGACY_OWNER_USER = {
  id: 'u-owner',
  legacy_owner: true,
  is_demo: false,
  access: {
    plan: 'interno',
    effective_plan: 'interno',
    status: 'active',
    enforced: true,
    entitlements: ['core', 'praxia_basic', 'praxia_plus', 'voice', 'mcp', 'finance_full', 'reviews_smart', 'crm', 'content', 'business', 'governance'],
    read_only: [],
  },
};

test('conta legada (titular) nunca sofre trava de plano mesmo com enforced ligado', () => {
  assert.equal(isLegacyOwnerUser(LEGACY_OWNER_USER), true);
  assert.equal(isPlanEnforced(LEGACY_OWNER_USER), false);
  assert.equal(getEntitlementAccess(LEGACY_OWNER_USER, 'crm'), 'allowed');
  assert.equal(getEntitlementAccess(LEGACY_OWNER_USER, 'business'), 'allowed');
  assert.equal(getModulePlanState('crm', LEGACY_OWNER_USER).access, 'allowed');
  assert.equal(getModulePlanState('negocios', LEGACY_OWNER_USER).badgeLabel, null);

  const menu = resolveMenuAccess(DEFAULT_ENABLED_MODULES, LEGACY_OWNER_USER);
  assert.equal(menu.locked.length, 0);
  assert.equal(menu.readOnly.length, 0);
  assert.ok(menu.active.includes('crm'));
  assert.ok(menu.active.includes('negocios'));
  assert.ok(menu.active.includes('conteudo'));
});

test('sem enforcement tudo o que está ligado fica ativo sem selo', () => {
  const userOff = {
    ...FREE_ENFORCED_USER,
    access: { ...FREE_ENFORCED_USER.access, enforced: false },
  };
  assert.equal(isPlanEnforced(userOff), false);
  const menu = resolveMenuAccess(DEFAULT_ENABLED_MODULES, userOff);
  assert.equal(menu.locked.length, 0);
  assert.equal(menu.active.includes('crm'), false, 'CRM é exclusivo da conta legacy');
  assert.ok(menu.active.includes('negocios'));
  assert.ok(menu.active.includes('conteudo'));
});

test('com enforcement ligado separa módulos ligados com direito, só leitura e travados com selo', () => {
  assert.equal(requiredPlanForEntitlement('voice'), 'pro');
  assert.equal(requiredPlanForEntitlement('mcp'), 'pro');
  assert.equal(requiredPlanForEntitlement('crm'), 'business');
  assert.equal(planDisplayName('business'), 'Business');
  assert.equal(planDisplayName('pro'), 'Pro');

  // Free com enforcement: negocios ligado vira locked com selo Business; crm é exclusivo da conta legacy e não entra.
  const freeMenu = resolveMenuAccess(
    { ...DEFAULT_ENABLED_MODULES, negocios: true, crm: true, conteudo: false },
    FREE_ENFORCED_USER,
  );
  assert.equal(freeMenu.active.includes('hoje'), true);
  assert.equal(freeMenu.active.includes('negocios'), false);
  assert.equal(freeMenu.active.includes('crm'), false);
  assert.deepEqual(
    freeMenu.locked.map((item) => [item.moduleId, item.badgeLabel]),
    [
      ['negocios', 'Business'],
    ],
  );

  // Pro com enforcement: voice/mcp liberados, mas crm/negocios seguem travados no Business
  assert.equal(getEntitlementAccess(PRO_ENFORCED_USER, 'voice'), 'allowed');
  assert.equal(getEntitlementAccess(PRO_ENFORCED_USER, 'mcp'), 'allowed');
  assert.equal(getEntitlementAccess(PRO_ENFORCED_USER, 'crm'), 'locked');

  // Business com enforcement: negócios e conteúdo liberados; crm segue oculto (só conta legacy)
  const bizMenu = resolveMenuAccess(DEFAULT_ENABLED_MODULES, BUSINESS_ENFORCED_USER);
  assert.equal(bizMenu.locked.length, 0);
  assert.equal(bizMenu.active.includes('crm'), false);
  assert.ok(bizMenu.active.includes('conteudo'));
  assert.ok(bizMenu.active.includes('negocios'));
});

test('direito em read_only mantém módulo acessível para consulta e gera resumo humano para Assinatura', () => {
  const readOnlyUser = {
    legacy_owner: false,
    access: {
      plan: 'business',
      effective_plan: 'free',
      status: 'past_due',
      enforced: true,
      entitlements: ['core', 'praxia_basic'],
      read_only: ['business', 'crm', 'content'],
    },
  };

  assert.equal(getEntitlementAccess(readOnlyUser, 'crm'), 'read_only');
  const state = getModulePlanState('crm', readOnlyUser);
  assert.equal(state.access, 'read_only');
  assert.equal(state.badgeLabel, 'Só leitura');

  const summary = summarizeReadOnlyAccess(readOnlyUser.access);
  assert.deepEqual(summary, {
    labels: ['Negócios', 'CRM', 'Conteúdo'],
    modulesText: 'Negócios, CRM e Conteúdo',
    requiredPlan: 'business',
    planName: 'Business',
  });
});

test('preferências do servidor vencem o localStorage para contas não legadas; legado usa escolha local', () => {
  const staleLocal = { ...DEFAULT_ENABLED_MODULES, financas: true, compras: true, negocios: false };
  const resolved = resolvePreferredModules({ user: FREE_ENFORCED_USER, localModules: staleLocal });
  assert.equal(resolved.financas, false, 'servidor vence localStorage');
  assert.equal(resolved.compras, false, 'servidor vence localStorage');
  assert.equal(resolved.negocios, true, 'servidor vence localStorage');
  assert.equal(resolved.hoje, true, 'core sempre ligado');

  const legacyResolved = resolvePreferredModules({
    user: { ...LEGACY_OWNER_USER, onboarding: { status: 'legacy', preferences: { modules: { financas: false } } } },
    localModules: staleLocal,
  });
  assert.equal(legacyResolved.financas, true, 'titular mantém escolha local');
  assert.equal(legacyResolved.negocios, false, 'titular mantém escolha local');
});

test('resolveNavItemsWithAccess direciona módulo ligado sem direito para /assinatura e mantém o resto intacto', () => {
  const items = [
    { path: '/financas', label: 'Finanças', moduleId: 'financas' },
    { path: '/negocios', label: 'Negócios', moduleId: 'negocios' },
    { path: '/crm', label: 'CRM', moduleId: 'crm' },
    { path: '/conteudo', label: 'Conteúdo', moduleId: 'conteudo' },
  ];
  const enabledModules = resolvePreferredModules({ user: FREE_ENFORCED_USER });
  const nav = resolveNavItemsWithAccess(items, { enabledModules, user: FREE_ENFORCED_USER });

  // financas e conteudo estão desligados -> somem; crm é só da conta legacy -> some; negocios abre a vitrine honesta em /negocios com selo Business
  assert.deepEqual(nav.map((i) => i.moduleId), ['negocios']);
  assert.equal(nav[0].isPlanLocked, true);
  assert.equal(nav[0].planState.badgeLabel, 'Business');
  assert.equal(nav[0].targetPath, '/negocios');

  // Titular mantém caminhos reais
  const ownerNav = resolveNavItemsWithAccess(items, { enabledModules: DEFAULT_ENABLED_MODULES, user: LEGACY_OWNER_USER });
  assert.deepEqual(ownerNav.map((i) => i.targetPath), ['/financas', '/negocios', '/crm', '/conteudo']);
  assert.equal(ownerNav.every((i) => !i.isPlanLocked), true);
});

test('detecção e leitura de erro 402 plan_required', () => {
  const err402 = {
    status: 402,
    body: {
      error: 'Este recurso faz parte do plano Business.',
      code: 'plan_required',
      entitlement: 'crm',
      required_plan: 'business',
    },
  };
  assert.equal(isPlanRequiredError(err402), true);
  assert.deepEqual(getPlanRequiredInfo(err402), {
    entitlement: 'crm',
    requiredPlan: 'business',
    planName: 'Business',
    readOnly: false,
  });

  const readOnly402 = { status: 402, body: { code: 'plan_required', entitlement: 'voice', read_only: true } };
  assert.deepEqual(getPlanRequiredInfo(readOnly402), {
    entitlement: 'voice',
    requiredPlan: 'pro',
    planName: 'Pro',
    readOnly: true,
  });

  assert.equal(isPlanRequiredError({ status: 500 }), false);
});

test('plano Business identifica conta ativa e lista módulos Business ocultos no menu', () => {
  assert.equal(isBusinessPlanUser(BUSINESS_ENFORCED_USER), true);
  assert.equal(isBusinessPlanUser(FREE_ENFORCED_USER), false);
  assert.equal(isBusinessPlanUser(PRO_ENFORCED_USER), false);
  assert.equal(isBusinessPlanUser(LEGACY_OWNER_USER), false);

  assert.deepEqual(hiddenBusinessModules(DEFAULT_ENABLED_MODULES, BUSINESS_ENFORCED_USER), []);
  assert.deepEqual(
    hiddenBusinessModules({ ...DEFAULT_ENABLED_MODULES, negocios: false, conteudo: false }, BUSINESS_ENFORCED_USER),
    ['negocios', 'conteudo'],
  );
  assert.deepEqual(
    hiddenBusinessModules({ ...DEFAULT_ENABLED_MODULES, negocios: false, conteudo: true }, BUSINESS_ENFORCED_USER),
    ['negocios'],
  );
  assert.deepEqual(
    hiddenBusinessModules({ ...DEFAULT_ENABLED_MODULES, negocios: false, conteudo: false }, FREE_ENFORCED_USER),
    [],
  );
});
