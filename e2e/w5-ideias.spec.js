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
  test(`Ideias destaca as ideias ativas em ${width}px`, async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: process.env.PRAXIS_E2E_BASE,
      viewport: { width, height: width === 390 ? 844 : 900 },
      isMobile: width === 390,
      hasTouch: width === 390,
    });
    const page = await context.newPage();
    await login(page, context);
    for (const idea_status of ['capturada', 'arquivada']) {
      const response = await page.request.post('/api/tasks', {
        data: { title: `Ideia W5 ${idea_status} ${width}`, category: 'ideias', priority: 'low', status: 'pending', source: 'manual_idea', idea_status, date: null, time: null },
      });
      expect(response.ok()).toBe(true);
    }
    const listResponse = await page.request.get('/api/tasks?category=ideias&limit=100');
    expect(listResponse.ok()).toBe(true);
    const expected = (await listResponse.json()).filter(idea => !['arquivada', 'virou_tarefa'].includes(idea.idea_status)).length;
    await page.goto('/ideias');
    await expect(page.getByRole('heading', { name: 'Ideias', exact: true })).toBeVisible();
    if (process.env.PRAXIS_W5_SHOT_PHASE) {
      const folder = join('.agent-context', 'prints');
      mkdirSync(folder, { recursive: true });
      await page.screenshot({ path: join(folder, `ideias-${width}-${process.env.PRAXIS_W5_SHOT_PHASE}.png`), animations: 'disabled' });
    }
    const hero = page.getByTestId('hero-stat');
    await expect(hero).toContainText('Ideias ativas');
    await expect(hero.getByTestId('hero-value')).toHaveText(String(expected));
    expect((await page.getByRole('button', { name: 'Nova ideia', exact: true }).first().boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await context.close();
  });
}

test('Ideias reserva o número no carregamento', async ({ page, context }) => {
  await login(page, context);
  let release;
  await page.route('**/api/tasks?*', route => {
    if (!route.request().url().includes('category=ideias')) return route.continue();
    return new Promise(resolve => { release = () => { route.continue(); resolve(); }; });
  });
  await page.goto('/ideias');
  await expect(page.getByTestId('ideias-hero-skeleton')).toBeVisible();
  release();
  await expect(page.getByTestId('hero-stat')).toBeVisible();
});
