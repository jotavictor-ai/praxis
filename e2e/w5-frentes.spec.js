import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Usa a pilha local descartável.');

async function login(page, context) {
  await context.addInitScript(id => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
  expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
}

for (const width of [390, 1440]) {
  test(`Frentes mostra quantas estão no foco em ${width}px`, async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: process.env.PRAXIS_E2E_BASE,
      viewport: { width, height: width === 390 ? 844 : 900 },
      isMobile: width === 390,
      hasTouch: width === 390,
    });
    const page = await context.newPage();
    await login(page, context);
    const name = `Frente W5 ${width}`;
    const created = await page.request.post('/api/projects', { data: { slug: `frente-w5-${width}`, name, column: 'radar', focus: 0 } });
    expect(created.ok()).toBe(true);
    const listResponse = await page.request.get('/api/projects');
    expect(listResponse.ok()).toBe(true);
    const expected = (await listResponse.json()).filter(project => Boolean(project.focus)).length;
    await page.goto('/frentes');
    await expect(page.getByRole('heading', { name: 'Frentes', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: `Abrir frente ${name}` })).toBeVisible();
    if (process.env.PRAXIS_W5_SHOT_PHASE) {
      const folder = join('.agent-context', 'prints');
      mkdirSync(folder, { recursive: true });
      await page.screenshot({ path: join(folder, `frentes-${width}-${process.env.PRAXIS_W5_SHOT_PHASE}.png`), animations: 'disabled' });
    }
    const hero = page.getByTestId('hero-stat');
    await expect(hero).toContainText('Frentes no foco');
    await expect(hero.getByTestId('hero-value')).toHaveText(String(expected));
    expect((await page.getByRole('link', { name: 'Ver frentes' }).boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await context.close();
  });
}

test('Frentes reserva o número enquanto carrega a lista', async ({ page, context }) => {
  await login(page, context);
  let release;
  await page.route('**/api/projects', route => new Promise(resolve => {
    release = () => { route.continue(); resolve(); };
  }));
  await page.goto('/frentes');
  await expect(page.getByTestId('frentes-hero-skeleton')).toBeVisible();
  release();
  await expect(page.getByTestId('hero-stat')).toBeVisible();
});
