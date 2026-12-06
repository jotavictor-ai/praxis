import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Requer a pilha local descartável.');

test('Praxis IA mostra número do fato, origem legível e entrada por voz', async ({ page }) => {
  await page.addInitScript(id => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
  expect((await page.request.post('/api/habits', { data: { title: 'Ler dez minutos' } })).ok()).toBe(true);
  await page.goto('/praxis-ia');
  await expect(page.getByTestId('praxia-evidence')).toBeVisible();
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    if (process.env.PRAXIS_W7_SHOT_PHASE) {
      await mkdir('.agent-context/prints', { recursive: true });
      await page.screenshot({ path: `.agent-context/prints/w7-ia-${process.env.PRAXIS_W7_SHOT_PHASE}-${width}.png`, fullPage: true, animations: 'disabled' });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    if (width === 390) expect((await page.getByTestId('hero-stat').boundingBox()).y).toBeLessThan((await page.getByRole('button', { name: 'Como foi minha semana?' }).boundingBox()).y);
  }
  await expect(page.getByTestId('hero-stat')).toBeVisible();
  await expect(page.getByTestId('hero-value')).toContainText('0/1');
  await expect(page.getByRole('link', { name: /captura por voz/i })).toHaveAttribute('href', '/captura');
  await expect(page.getByTestId('praxia-period')).toContainText('Período:');
  await expect(page.getByTestId('fact-habits')).toContainText('hábitos previstos');
});
