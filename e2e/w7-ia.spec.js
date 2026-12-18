import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Requer a pilha local descartável.');

test('Praxis IA mostra conversa aberta, atalhos, evidência local e links de voz e conexões', async ({ page }) => {
  await page.addInitScript((id) => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
  expect((await page.request.post('/api/habits', { data: { title: 'Ler dez minutos' } })).ok()).toBe(true);
  await page.goto('/praxis-ia');

  await expect(page.getByRole('heading', { name: 'Praxis IA', level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: /captura por voz/i })).toHaveAttribute('href', '/captura');
  await expect(page.getByRole('link', { name: /conexões/i })).toHaveAttribute('href', '/conexoes');

  await page.getByRole('button', { name: 'Como estão meus hábitos esta semana?', exact: true }).click();
  await expect(page.getByTestId('praxia-evidence')).toBeVisible();
  await expect(page.getByTestId('praxia-period')).toContainText('Período:');
  await expect(page.getByTestId('fact-habits')).toContainText('hábitos previstos');

  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    if (process.env.PRAXIS_W7_SHOT_PHASE) {
      await mkdir('.agent-context/prints', { recursive: true });
      await page.screenshot({ path: `.agent-context/prints/w7-ia-${process.env.PRAXIS_W7_SHOT_PHASE}-${width}.png`, fullPage: true, animations: 'disabled' });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  }
});
