// @ts-check
import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';
import { DEFAULT_ENABLED_MODULES } from '../src/lib/modules.js';
import { stubF23 } from './f23-stubs.js';

const BASE = process.env.PRAXIS_E2E_BASE || '';
test.skip(!BASE || /dopraxis\.(vercel\.app|app)|onepraxis\.app/i.test(BASE), 'Defina PRAXIS_E2E_BASE local (nunca produção).');

async function expectNoOverflow(page, label) {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(dims.scrollWidth, `${label}: sem rolagem lateral`).toBe(dims.clientWidth);
}

test('menu = escolha do servidor ∩ direito com enforced ligado; servidor vence localStorage e módulo travado leva para /assinatura', async ({ page }) => {
  const serverModules = {
    ...DEFAULT_ENABLED_MODULES,
    financas: false,
    compras: false,
    metas: true,
    negocios: true,
    crm: true,
    conteudo: false,
  };

  // Semeia localStorage velho contrário ao servidor para provar que o servidor vence.
  await page.addInitScript(({ releaseId, staleModules }) => {
    localStorage.setItem('praxis:last-seen-release', releaseId);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
    localStorage.setItem('praxis:account', 'stub-conta-f23-0001');
    localStorage.setItem('praxis:modules:stub-conta-f23-0001', JSON.stringify(staleModules));
  }, {
    releaseId: latestRelease.id,
    staleModules: { ...DEFAULT_ENABLED_MODULES, financas: true, conteudo: true, negocios: false },
  });

  await stubF23(page, {
    billingState: 'free_billing',
    enforced: true,
    onboardingStatus: 'done',
    preferences: { modules: serverModules, ai_mode: 'praxia', goals: ['metas', 'trabalho'] },
  });

  // Desktop 1440: Sidebar
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const sidebar = page.getByRole('navigation', { name: 'Navegação lateral' });
  await expect(sidebar).toBeVisible();
  await expect(sidebar.getByRole('link', { name: /Metas/ })).toBeVisible();
  await expect(sidebar.getByRole('link', { name: /Finanças/ })).toHaveCount(0);
  await expect(sidebar.getByRole('link', { name: /Conteúdo/ })).toHaveCount(0);

  const crmLink = sidebar.locator('[data-module-id="crm"]');
  await expect(crmLink).toBeVisible();
  await expect(crmLink).toHaveAttribute('data-plan-locked', 'business');
  await expect(crmLink).toContainText('Business');
  await expectNoOverflow(page, 'menu enforced 1440');

  // Clicar no módulo travado leva para /assinatura (nunca 402 cru).
  await crmLink.click();
  await expect(page).toHaveURL(/\/assinatura/);
  await expect(page.getByRole('heading', { name: 'Assinatura' })).toBeVisible();

  // Celular 390: barra de baixo esconde Finanças e drawer mostra o mesmo menu com selo.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const bottomNav = page.getByRole('navigation', { name: 'Navegação principal' });
  await expect(bottomNav.getByRole('link', { name: 'Finanças' })).toHaveCount(0);
  await expect(bottomNav.getByRole('link', { name: 'Hoje' })).toBeVisible();

  await page.getByRole('button', { name: 'Menu' }).click();
  const drawerCrm = page.locator('#praxis-menu [data-module-id="crm"]');
  await expect(drawerCrm).toBeVisible();
  await expect(drawerCrm).toHaveAttribute('data-plan-locked', 'business');
  await expectNoOverflow(page, 'menu enforced drawer 390');
});

test('sem enforcement, módulos ligados abrem normalmente sem selo de plano', async ({ page }) => {
  await page.addInitScript((id) => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);

  await stubF23(page, {
    billingState: 'beta',
    enforced: false,
    onboardingStatus: 'done',
    preferences: {
      modules: { ...DEFAULT_ENABLED_MODULES, negocios: true, crm: true, conteudo: true },
      ai_mode: 'praxia',
      goals: ['trabalho', 'conteudo'],
    },
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const sidebar = page.getByRole('navigation', { name: 'Navegação lateral' });
  await expect(sidebar.locator('[data-plan-locked]')).toHaveCount(0);
  const crmLink = sidebar.locator('[data-module-id="crm"]');
  await expect(crmLink).toHaveAttribute('href', '/crm');
});

test('conta legada (titular) mantém menu idêntico ao de hoje e ModulesCard grava só local', async ({ page }) => {
  await page.addInitScript((id) => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);

  const { calls } = await stubF23(page, {
    billingState: 'interno',
    enforced: true,
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const sidebar = page.getByRole('navigation', { name: 'Navegação lateral' });
  await expect(sidebar.locator('[data-plan-locked]')).toHaveCount(0);
  await expect(sidebar.locator('[data-module-id="negocios"]')).toHaveAttribute('href', '/negocios');
  await expect(sidebar.locator('[data-module-id="crm"]')).toHaveAttribute('href', '/crm');
  await expect(sidebar.locator('[data-module-id="conteudo"]')).toHaveAttribute('href', '/conteudo');
  await expect(sidebar.locator('[data-module-id="frentes"]')).toHaveCount(0);

  // Em Configurações, titular altera módulo só localmente (não envia save_preferences).
  await page.goto('/configuracoes');
  const comprasSwitch = page.getByRole('switch', { name: 'Compras no menu' });
  await comprasSwitch.click();
  await page.waitForTimeout(200);
  expect(calls.filter((c) => c.key === 'onboarding')).toHaveLength(0);
});

test('conta não legada grava alteração de ModulesCard pelo servidor (save_preferences)', async ({ page }) => {
  await page.addInitScript((id) => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);

  const { calls } = await stubF23(page, {
    billingState: 'free_billing',
    enforced: true,
    onboardingStatus: 'done',
    preferences: {
      modules: { ...DEFAULT_ENABLED_MODULES, compras: false },
      ai_mode: 'own',
      goals: ['rotina'],
    },
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/configuracoes');
  const comprasSwitch = page.getByRole('switch', { name: 'Compras no menu' });
  await expect(comprasSwitch).toHaveAttribute('aria-checked', 'false');
  await comprasSwitch.click();

  await expect.poll(() => calls.filter((c) => c.key === 'onboarding').length).toBe(1);
  const body = calls.find((c) => c.key === 'onboarding').body;
  expect(body.action).toBe('save_preferences');
  expect(body.modules.compras).toBe(true);
  expect(body.ai_mode).toBe('own');
  expect(body.goals).toEqual(['rotina']);
  await expectNoOverflow(page, 'Configurações ModulesCard 390');
});

test('rota direta com 402 plan_required mostra cartão "Disponível no Business" com botão "Ver planos"', async ({ page }) => {
  await page.addInitScript((id) => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);

  await stubF23(page, {
    billingState: 'free_billing',
    enforced: true,
    plan402Routes: {
      '/api/crm': { entitlement: 'crm', required_plan: 'business' },
      '/api/content': { entitlement: 'content', required_plan: 'business' },
      '/api/business': { entitlement: 'business', required_plan: 'business' },
    },
  });

  for (const vp of [
    { width: 390, height: 844, name: '390' },
    { width: 1440, height: 900, name: '1440' },
  ]) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/crm');
    const card = page.getByTestId('plan-required-card');
    await expect(card).toBeVisible();
    await expect(card).toContainText('Disponível no Business');
    await expectNoOverflow(page, `/crm 402 em ${vp.name}`);

    await page.goto('/conteudo');
    await expect(page.getByTestId('plan-required-card')).toContainText('Disponível no Business');

    await page.goto('/negocios');
    await expect(page.getByTestId('negocios-erro')).toContainText('Disponível no Business');
  }

  // Botão "Ver planos" navega para /assinatura.
  await page.getByRole('link', { name: 'Ver planos' }).first().click();
  await expect(page).toHaveURL(/\/assinatura/);
  await expect(page.getByRole('heading', { name: 'Assinatura' })).toBeVisible();
});
