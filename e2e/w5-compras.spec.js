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
  test(`Compras destaca os itens para decidir em ${width}px`, async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: process.env.PRAXIS_E2E_BASE,
      viewport: { width, height: width === 390 ? 844 : 900 },
      isMobile: width === 390,
      hasTouch: width === 390,
    });
    const page = await context.newPage();
    await login(page, context);
    const response = await page.request.post('/api/purchases', { data: { title: `Compra W5 ${width}`, horizon: 'short' } });
    expect(response.ok()).toBe(true);
    const listResponse = await page.request.get('/api/purchases?status=want');
    expect(listResponse.ok()).toBe(true);
    const expected = (await listResponse.json()).length;
    await page.goto('/compras');
    await expect(page.getByRole('heading', { name: 'Compras', exact: true })).toBeVisible();
    if (process.env.PRAXIS_W5_SHOT_PHASE) {
      const folder = join('.agent-context', 'prints');
      mkdirSync(folder, { recursive: true });
      await page.screenshot({ path: join(folder, `compras-${width}-${process.env.PRAXIS_W5_SHOT_PHASE}.png`), animations: 'disabled' });
    }
    const hero = page.getByTestId('hero-stat');
    await expect(hero).toContainText('Itens para decidir');
    await expect(hero.getByTestId('hero-value')).toHaveText(String(expected));
    expect((await page.getByRole('button', { name: 'Novo item', exact: true }).first().boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await page.getByRole('combobox', { name: 'Filtrar por situação' }).click();
    await page.getByRole('option', { name: 'Comprei' }).click();
    await expect(hero).toContainText('Itens neste filtro');
    await expect(page.getByRole('button', { name: 'Ver todas as compras' })).toBeVisible();
    await page.getByRole('button', { name: 'Ver todas as compras' }).click();
    await expect(hero.getByTestId('hero-value')).toHaveText(String(expected));
    await context.close();
  });
}

test('Compras mantém a silhueta do número durante a leitura', async ({ page, context }) => {
  await login(page, context);
  let release;
  await page.route('**/api/purchases?*', route => new Promise(resolve => {
    release = () => { route.continue(); resolve(); };
  }));
  await page.goto('/compras');
  await expect(page.getByTestId('compras-hero-skeleton')).toBeVisible();
  release();
  await expect(page.getByTestId('hero-stat')).toBeVisible();
});

test('Compras conta apenas os itens do prazo visível no número principal', async ({ page, context }) => {
  await login(page, context);
  for (const [title, horizon] of [['Caderno curto', 'short'], ['Cadeira longa', 'long']]) {
    const response = await page.request.post('/api/purchases', { data: { title, horizon } });
    expect(response.status()).toBe(201);
  }
  const listResponse = await page.request.get('/api/purchases?status=want');
  expect(listResponse.ok()).toBe(true);
  const items = await listResponse.json();
  const shortCount = items.filter(item => item.horizon === 'short').length;
  await page.goto('/compras');
  const hero = page.getByTestId('hero-stat').getByTestId('hero-value');
  await expect(hero).toHaveText(String(items.length));
  await page.getByRole('combobox', { name: 'Filtrar por prazo' }).click();
  await page.getByRole('option', { name: 'Curto prazo' }).click();
  await expect(page.getByText('Caderno curto')).toBeVisible();
  await expect(page.getByText('Cadeira longa')).toBeHidden();
  await expect(hero).toHaveText(String(shortCount));
});
