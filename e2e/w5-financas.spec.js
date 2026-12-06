import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Usa a pilha local descartável.');

for (const width of [390, 1440]) {
  test(`Finanças destaca caixa livre com data e ação em ${width}px`, async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: process.env.PRAXIS_E2E_BASE,
      viewport: { width, height: width === 390 ? 844 : 900 },
      isMobile: width === 390,
      hasTouch: width === 390,
    });
    await context.addInitScript(id => {
      localStorage.setItem('praxis:last-seen-release', id);
      localStorage.setItem('praxis:pwa-install-dismissed', '1');
    }, latestRelease.id);
    const page = await context.newPage();
    expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
    await page.goto('/financas');
    await expect(page.getByRole('tablist', { name: 'Áreas de Finanças' })).toBeVisible();
    const phase = process.env.PRAXIS_W5_SHOT_PHASE;
    if (phase) {
      const folder = join('.agent-context', 'prints');
      mkdirSync(folder, { recursive: true });
      await page.screenshot({ path: join(folder, `financas-${width}-${phase}.png`), animations: 'disabled' });
    }
    const hero = page.getByTestId('finance-free-hero');
    await expect(hero).toBeVisible();
    await expect(hero.getByRole('heading', { name: 'Caixa livre' })).toBeVisible();
    const overviewResponse = await page.request.get('/api/finance/overview');
    expect(overviewResponse.ok()).toBe(true);
    const overview = await overviewResponse.json();
    const expected = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(overview.livre);
    await expect(hero.getByText(expected, { exact: true })).toBeVisible();
    await expect(hero).toContainText(/\d{2}\/\d{2}/);
    expect(await hero.locator('dl > div').count()).toBe(2);
    const heroSize = await hero.getByText(expected, { exact: true }).evaluate(node => parseFloat(getComputedStyle(node).fontSize));
    expect(heroSize).toBeGreaterThanOrEqual(36);
    await expect(page.getByRole('button', { name: 'Lançar gasto', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await context.close();
  });
}

test('Finanças reserva o espaço do número principal durante a leitura', async ({ page, context }) => {
  await context.addInitScript(id => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
  let release;
  await page.route('**/api/finance/overview', route => new Promise(resolve => {
    release = () => { route.continue(); resolve(); };
  }));
  await page.goto('/financas');
  const skeleton = page.getByTestId('financas-skeleton');
  await expect(skeleton).toBeVisible();
  await expect(skeleton.getByTestId('finance-skeleton-hero')).toBeVisible();
  release();
  await expect(page.getByTestId('finance-free-hero')).toBeVisible();
});
