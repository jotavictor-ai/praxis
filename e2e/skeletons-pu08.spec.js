// @ts-check
import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';
import { mkdirSync } from 'node:fs';

async function checkWidths(page, name) {
  const dir = '.agent-context/prints';
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(2);
    if (process.env.PRAXIS_CAPTURE_PRINTS) {
      mkdirSync(dir, { recursive: true });
      await page.screenshot({ path: `${dir}/pu08-${name}-${width}.png`, fullPage: true });
    }
  }
}

async function login(page) {
  const pass = process.env.PRAXIS_E2E_PASSWORD;
  test.skip(!pass, 'Requer a pilha local descartável');
  await page.addInitScript(id => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  await page.goto('/entrar');
  await page.getByLabel('Senha').fill(pass);
  await page.getByRole('button', { name: /Entrar/i }).click();
  await expect(page.getByTestId('day-tools')).toBeVisible();
}

test('Finanças reserva hero, resumo e cartões durante a leitura', async ({ page }) => {
  await login(page);
  await page.route('**/api/finance/overview', () => {});
  await page.goto('/financas');
  const skeleton = page.getByTestId('financas-skeleton');
  await expect(skeleton).toBeVisible();
  await expect(skeleton.locator('.praxis-page-hero')).toBeVisible();
  // O esqueleto passou a espelhar o hero da carteira e as três abas no commit 988dafc: 17 blocos.
  await expect(skeleton.locator('.praxis-skel')).toHaveCount(17);
  await checkWidths(page, 'financas');
});

test('Histórico reserva mapa, números e gráficos durante a leitura', async ({ page }) => {
  await login(page);
  await page.route('**/api/focus/daily*', () => {});
  await page.goto('/historico');
  const skeleton = page.getByTestId('historico-skeleton');
  await expect(skeleton).toBeVisible();
  await expect(skeleton.locator('.praxis-page-hero')).toBeVisible();
  expect(await skeleton.locator('.praxis-skel').count()).toBeGreaterThan(8);
  await checkWidths(page, 'historico');
});

test('CRM reserva resumo, abas e lista durante a leitura', async ({ page }) => {
  await login(page);
  await page.route('**/api/crm/summary', () => {});
  await page.goto('/crm');
  const skeleton = page.getByTestId('crm-skeleton');
  await expect(skeleton).toBeVisible();
  await expect(skeleton.locator('.praxis-page-hero')).toBeVisible();
  expect(await skeleton.locator('.praxis-skel').count()).toBeGreaterThan(7);
  await checkWidths(page, 'crm');
});

test('Conteúdo reserva filtros e colunas do quadro durante a leitura', async ({ page }) => {
  await login(page);
  await page.route('**/api/content/cards', () => {});
  await page.goto('/conteudo');
  const skeleton = page.getByTestId('conteudo-skeleton');
  await expect(skeleton).toBeVisible();
  await expect(skeleton.locator('.praxis-page-hero')).toBeVisible();
  expect(await skeleton.locator('.praxis-skel').count()).toBeGreaterThan(8);
  await checkWidths(page, 'conteudo');
});

test('mapa do Histórico reserva dias durante a leitura interna', async ({ page }) => {
  await page.route('**/api/insights/year-map', () => {});
  await login(page);
  await page.goto('/historico');
  const map = page.getByTestId('year-map-skeleton');
  await expect(map).toBeVisible();
  expect(await map.locator('.praxis-skel').count()).toBeGreaterThan(10);
  await checkWidths(page, 'mapa');
});

for (const { pagePath, apiPath, title } of [
  { pagePath: '/financas', apiPath: '**/api/finance/overview', title: 'Finanças' },
  { pagePath: '/historico', apiPath: '**/api/focus/daily*', title: 'Histórico' },
  { pagePath: '/crm', apiPath: '**/api/crm/summary', title: 'CRM' },
  { pagePath: '/conteudo', apiPath: '**/api/content/cards', title: 'Conteúdo' },
]) {
  test(`${title} troca falha de leitura por retry`, async ({ page }) => {
    await login(page);
    await page.route(apiPath, route => route.fulfill({ status: 503, json: { error: 'Falha de leitura' } }));
    await page.goto(pagePath);
    await expect(page.getByRole('button', { name: 'Tentar novamente' }).first()).toBeVisible({ timeout: 30_000 });
  });
}
