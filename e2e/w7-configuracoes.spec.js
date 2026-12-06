import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Requer a pilha local descartável.');

test('Configurações destaca a duração salva e atualiza após editar', async ({ page }) => {
  await page.addInitScript(id => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
  expect((await page.request.put('/api/user/settings', { data: { pomodoro_focus: 45 } })).ok()).toBe(true);
  await page.goto('/configuracoes');
  await expect(page.getByRole('heading', { name: 'Configurações' })).toBeVisible();
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    if (process.env.PRAXIS_W7_SHOT_PHASE) {
      await mkdir('.agent-context/prints', { recursive: true });
      await page.screenshot({ path: `.agent-context/prints/w7-configuracoes-${process.env.PRAXIS_W7_SHOT_PHASE}-${width}.png`, fullPage: true, animations: 'disabled' });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  }
  await expect(page.getByTestId('hero-value')).toContainText('45 min');
  await page.locator('#pomodoro-focus').click();
  await page.getByRole('option', { name: '30 min' }).click();
  await page.getByRole('button', { name: 'Salvar Configurações' }).click();
  await expect(page.getByTestId('hero-value')).toContainText('30 min');
});
