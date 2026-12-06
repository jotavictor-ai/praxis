import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Usa a pilha local descartável.');

for (const width of [390, 1440]) {
  test(`Negócios destaca a quantidade real de negócios ativos em ${width}px`, async ({ browser }) => {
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
    const deal = await page.request.post('/api/business/deals', {
      data: { title: `Negócio ativo W5 ${width}`, type: 'produto_proprio', category: 'software', stage: 'operacao' },
    });
    expect(deal.ok()).toBe(true);
    const overviewResponse = await page.request.get('/api/business/overview');
    expect(overviewResponse.ok()).toBe(true);
    const overview = await overviewResponse.json();
    const expectedActive = (overview.counts?.deals_portfolio || 0) + (overview.counts?.deals_opportunities || 0);
    await page.goto('/negocios');
    await expect(page.getByTestId('numero-portfolio')).toBeVisible();
    if (process.env.PRAXIS_W5_SHOT_PHASE) {
      const folder = join('.agent-context', 'prints');
      mkdirSync(folder, { recursive: true });
      await page.screenshot({ path: join(folder, `negocios-${width}-${process.env.PRAXIS_W5_SHOT_PHASE}.png`), animations: 'disabled' });
    }
    const hero = page.getByTestId('negocios-cabecalho').getByTestId('hero-stat');
    await expect(hero).toContainText('Negócios ativos');
    await expect(hero.getByTestId('hero-value')).toHaveText(String(expectedActive));
    const action = page.getByTestId('negocios-cabecalho').getByRole('button', { name: 'Novo negócio' });
    expect((await action.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await context.close();
  });
}

test('Negócios reserva espaço para o número durante a leitura', async ({ page, context }) => {
  await context.addInitScript(id => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
  let release;
  await page.route('**/api/business/overview', route => new Promise(resolve => {
    release = () => { route.continue(); resolve(); };
  }));
  await page.goto('/negocios');
  await expect(page.getByTestId('negocios-hero-skeleton')).toBeVisible();
  release();
  await expect(page.getByTestId('negocios-cabecalho').getByTestId('hero-stat')).toBeVisible();
});
