import { expect, test } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Usa a pilha local descartável.');
test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

test('um único check-in de bem-estar aparece como ponto no gráfico', async ({ page, context }) => {
  await context.addInitScript(id => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  const login = await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } });
  expect(login.ok()).toBe(true);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza' }).format(new Date());
  const check = await page.request.post('/api/wellness', { data: { date: today, mood: 4, sleep_quality: null, productivity: null } });
  expect(check.status()).toBe(201);
  await page.goto('/historico');
  const chart = page.locator('.recharts-surface').first();
  await expect(chart.locator('.recharts-cartesian-axis')).toHaveCount(2);
  await expect(chart.locator('.recharts-dot')).toHaveCount(1);
});
