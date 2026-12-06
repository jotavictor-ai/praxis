// @ts-check
import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';
import { mkdirSync } from 'node:fs';

async function printIfRequested(page, name) {
  if (!process.env.PRAXIS_CAPTURE_PRINTS) return;
  const dir = '.agent-context/prints';
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

test('Hoje mostra a semana de consistência e abre o mapa no modo Foco', async ({ page }) => {
  const pass = process.env.PRAXIS_E2E_PASSWORD;
  test.skip(!pass, 'Requer a pilha local descartável');
  await page.addInitScript(id => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  await page.goto('/entrar');
  await page.getByLabel('Senha').fill(pass);
  await page.getByRole('button', { name: /Entrar/i }).click();

  const map = page.getByTestId('compact-year-map');
  await expect(map).toBeVisible();
  await expect(map.getByTestId('compact-year-day')).toHaveCount(7);
  await expect(map.getByText(/dias fechados/i)).toBeVisible();
  await printIfRequested(page, 'pu06-hoje-390');
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(map).toBeVisible();
  await printIfRequested(page, 'pu06-hoje-1440');
  await page.setViewportSize({ width: 390, height: 844 });
  await map.getByRole('link', { name: /Foco/i }).click();
  await expect(page).toHaveURL(/\/historico\?modo=foco/);
  await expect(page.getByTestId('year-map').getByRole('button', { name: 'Foco', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await printIfRequested(page, 'pu06-historico-390');
  await page.setViewportSize({ width: 1440, height: 900 });
  await printIfRequested(page, 'pu06-historico-1440');
});
