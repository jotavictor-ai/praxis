import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_ENABLED_MODULES } from './modules.js';
import { resolveNavItemsWithAccess, shouldShowBusinessShowcase } from './planAccess.js';
import { BUSINESS_SHOWCASE_CONTENT, SHOWCASE_PLANS_HREF } from './businessShowcase.js';

const FREE_USER = {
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
};

const PRO_USER = {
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

const BUSINESS_USER = {
  id: 'u-biz',
  legacy_owner: false,
  is_demo: false,
  access: {
    plan: 'business',
    effective_plan: 'business',
    status: 'active',
    enforced: true,
    entitlements: ['core', 'praxia_basic', 'praxia_plus', 'voice', 'mcp', 'finance_full', 'reviews_smart', 'content', 'business'],
    read_only: [],
  },
};

const READ_ONLY_USER = {
  id: 'u-ro',
  legacy_owner: false,
  is_demo: false,
  access: {
    plan: 'business',
    effective_plan: 'free',
    status: 'past_due',
    enforced: true,
    entitlements: ['core', 'praxia_basic'],
    read_only: ['content', 'business'],
  },
};

const OWNER_USER = {
  id: 'u-owner',
  legacy_owner: true,
  is_demo: false,
  access: { plan: 'interno', effective_plan: 'interno', status: 'active', enforced: true, entitlements: ['core', 'content', 'business'], read_only: [] },
};

const DEMO_USER = {
  id: 'u-demo',
  legacy_owner: false,
  is_demo: true,
  access: { plan: 'demo', effective_plan: 'demo', status: 'active', enforced: true, entitlements: ['core', 'content', 'business'], read_only: [] },
};

test('vitrine aparece apenas para contas Free e Pro sem direito ao módulo (nunca para Business, read_only, dono ou demo)', () => {
  for (const entitlement of ['content', 'business']) {
    assert.equal(shouldShowBusinessShowcase(FREE_USER, entitlement), true, `free ${entitlement}`);
    assert.equal(shouldShowBusinessShowcase(PRO_USER, entitlement), true, `pro ${entitlement}`);
    assert.equal(shouldShowBusinessShowcase(BUSINESS_USER, entitlement), false, `business ${entitlement}`);
    assert.equal(shouldShowBusinessShowcase(READ_ONLY_USER, entitlement), false, `read_only ${entitlement}`);
    assert.equal(shouldShowBusinessShowcase(OWNER_USER, entitlement), false, `owner ${entitlement}`);
    assert.equal(shouldShowBusinessShowcase(DEMO_USER, entitlement), false, `demo ${entitlement}`);
    assert.equal(
      shouldShowBusinessShowcase({ ...FREE_USER, access: { ...FREE_USER.access, enforced: false } }, entitlement),
      false,
      `enforcement desligado ${entitlement}`,
    );
  }
});

test('conteúdo da vitrine tem exatamente três frases curtas, selo Exemplo, link para Configurações › Assinatura e zero dados reais', () => {
  assert.equal(SHOWCASE_PLANS_HREF, '/configuracoes#settings-assinatura');
  for (const key of ['conteudo', 'negocios']) {
    const spec = BUSINESS_SHOWCASE_CONTENT[key];
    assert.ok(spec, key);
    assert.equal(spec.exampleBadge, 'Exemplo');
    assert.equal(spec.ctaLabel, 'Ver planos');
    assert.equal(spec.sentences.length, 3, `${key} deve ter 3 frases`);
    const serialized = JSON.stringify(spec);
    assert.equal(/[—–]/.test(serialized), false, `${key} sem travessão`);
    assert.equal(/\b(jotav|RCA|Midas|Argos|Athena|Íris|dashboard|token|endpoint|skeleton)\b/i.test(serialized), false, `${key} sem dado real nem jargão`);
    for (const sentence of spec.sentences) {
      assert.ok(sentence.length <= 120, `${key}: frase curta`);
      assert.ok(sentence.endsWith('.'), `${key}: frase termina com ponto`);
    }
  }
});

test('menu abre Conteúdo e Negócios na própria rota de vitrine para Free e Pro, mantendo o selo Business', () => {
  const items = [
    { path: '/negocios', label: 'Negócios', moduleId: 'negocios' },
    { path: '/conteudo', label: 'Conteúdo', moduleId: 'conteudo' },
  ];
  const modules = { ...DEFAULT_ENABLED_MODULES, negocios: true, conteudo: true };
  for (const user of [FREE_USER, PRO_USER]) {
    const nav = resolveNavItemsWithAccess(items, { enabledModules: modules, user });
    assert.deepEqual(nav.map(i => [i.moduleId, i.isPlanLocked, i.targetPath]), [
      ['negocios', true, '/negocios'],
      ['conteudo', true, '/conteudo'],
    ]);
  }
});
