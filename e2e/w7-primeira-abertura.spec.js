import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Requer a pilha local descartável.');

test('primeira abertura explica o passo inicial sem repetir o guia', async ({ page }) => {
  expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
  await page.goto('/');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    if (process.env.PRAXIS_W7_SHOT_PHASE) {
      await mkdir('.agent-context/prints', { recursive: true });
      await page.screenshot({ path: `.agent-context/prints/w7-primeira-abertura-${process.env.PRAXIS_W7_SHOT_PHASE}-${width}.png`, animations: 'disabled' });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  }
  await expect(dialog.getByText('1%', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Começar' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('praxis:last-seen-release'))).toBe(latestRelease.id);
  await page.goto('/configuracoes');
  await page.getByRole('button', { name: 'Últimas atualizações' }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('1%', { exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Entendi' })).toBeVisible();
});
