import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';
import { DEFAULT_ENABLED_MODULES } from '../src/lib/modules.js';
import { stubF23 } from './f23-stubs.js';

const BASE = process.env.PRAXIS_E2E_BASE || '';
test.skip(!BASE || /dopraxis\.(vercel\.app|app)|onepraxis\.app/i.test(BASE), 'Defina PRAXIS_E2E_BASE local (nunca produção).');

async function expectNoOverflow(page, label) {
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(extra, `${label}: sem rolagem lateral`).toBeLessThanOrEqual(1);
}

for (const planCase of [
  { name: 'Free', billingState: 'free_billing' },
  { name: 'Pro', billingState: 'active' },
]) {
  test(`conta ${planCase.name} vê vitrine honesta de Conteúdo e Negócios marcada Exemplo e zero 402 no console`, async ({ browser }) => {
    for (const vp of [
      { width: 360, height: 780, mobile: true },
      { width: 390, height: 844, mobile: true },
      { width: 1440, height: 900, mobile: false },
    ]) {
      const ctx = await browser.newContext({
        baseURL: BASE,
        viewport: { width: vp.width, height: vp.height },
        isMobile: vp.mobile,
        hasTouch: vp.mobile,
        timezoneId: 'America/Fortaleza',
        locale: 'pt-BR',
      });
      await ctx.addInitScript(id => {
        localStorage.setItem('praxis:last-seen-release', id);
        localStorage.setItem('praxis:pwa-install-dismissed', '1');
      }, latestRelease.id);
      const page = await ctx.newPage();

      const consoleErrors = [];
      const blockedApiHits = [];
      page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
      page.on('pageerror', err => consoleErrors.push(err.message));
      page.on('response', res => {
        if (res.status() === 402) blockedApiHits.push(`${res.status()} ${res.url()}`);
      });

      await stubF23(page, {
        billingState: planCase.billingState,
        enforced: true,
        onboardingStatus: 'done',
        preferences: {
          modules: { ...DEFAULT_ENABLED_MODULES, negocios: true, conteudo: true },
          ai_mode: 'praxia',
          goals: ['trabalho', 'conteudo'],
        },
        plan402Routes: {
          '/api/content': { entitlement: 'content', required_plan: 'business' },
          '/api/business': { entitlement: 'business', required_plan: 'business' },
        },
      });

      // Vitrine de Conteúdo
      await page.goto('/conteudo');
      const contentVitrine = page.getByTestId('vitrine-conteudo');
      await expect(contentVitrine).toBeVisible();
      await expect(contentVitrine.getByTestId('vitrine-badge-exemplo')).toHaveText('Exemplo');
      await expect(contentVitrine.locator('[data-testid="vitrine-frases"] li')).toHaveCount(3);
      await expect(contentVitrine.getByRole('link', { name: 'Ver planos' }).first()).toHaveAttribute('href', '/configuracoes#settings-assinatura');
      await expectNoOverflow(page, `${planCase.name} /conteudo ${vp.width}`);

      // Vitrine de Negócios
      await page.goto('/negocios');
      const bizVitrine = page.getByTestId('vitrine-negocios');
      await expect(bizVitrine).toBeVisible();
      await expect(bizVitrine.getByTestId('vitrine-badge-exemplo')).toHaveText('Exemplo');
      await expect(bizVitrine.locator('[data-testid="vitrine-frases"] li')).toHaveCount(3);
      await expectNoOverflow(page, `${planCase.name} /negocios ${vp.width}`);

      if (vp.width === 1440) {
        await bizVitrine.getByRole('link', { name: 'Ver planos' }).first().click();
        await expect(page).toHaveURL(/\/configuracoes#settings-assinatura/);
        await expect(page.locator('#settings-assinatura')).toBeVisible();
      }

      // Zero 402 e zero erros de console!
      expect(blockedApiHits, `${planCase.name} ${vp.width}: zero 402`).toEqual([]);
      expect(consoleErrors, `${planCase.name} ${vp.width}: zero console errors`).toEqual([]);
      await ctx.close();
    }
  });
}
