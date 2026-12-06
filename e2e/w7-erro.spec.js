import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Requer a pilha local descartável.');

async function shot(page, name) {
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    if (process.env.PRAXIS_W7_SHOT_PHASE) {
      await mkdir('.agent-context/prints', { recursive: true });
      await page.screenshot({ path: `.agent-context/prints/w7-${name}-${process.env.PRAXIS_W7_SHOT_PHASE}-${width}.png`, animations: 'disabled' });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  }
}

test('404 anuncia o código e oferece captura por voz', async ({ page }) => {
  await page.addInitScript(id => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
  await page.goto('/rota-ausente-w7');
  await expect(page.getByRole('link', { name: 'Ir para o Hoje' })).toBeVisible();
  await shot(page, '404');
  await expect(page.getByRole('heading', { name: 'Erro 404: Página não encontrada' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Capturar por voz' })).toHaveAttribute('href', '/captura');
});

test('erro de conexão informa falha sem afirmar causa não verificada', async ({ page }) => {
  await page.route('**/api/auth/config', route => route.abort('failed'));
  await page.goto('/configuracoes');
  await shot(page, 'erro-conexao');
  await expect(page.getByRole('button', { name: 'Tentar de novo' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Não foi possível abrir a Praxis' })).toBeVisible();
  await expect(page.getByRole('alert')).not.toContainText('Failed to fetch');
  await page.setViewportSize({ width: 390, height: 844 });
  expect((await page.getByRole('button', { name: 'Tentar de novo' }).boundingBox()).height).toBeGreaterThanOrEqual(44);
  await page.unroute('**/api/auth/config');
  await page.getByRole('button', { name: 'Tentar de novo' }).click();
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
});
