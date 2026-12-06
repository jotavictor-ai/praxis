import { expect, test } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';
import { mkdirSync } from 'node:fs';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Usa a pilha local descartável.');

test('Histórico mostra três séries reais, mapa coerente e leitura de 90 dias', async ({ page, context }) => {
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await context.addInitScript(id => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Fortaleza' });
  const older = new Date(`${today}T12:00:00Z`);
  older.setUTCDate(older.getUTCDate() - 45);
  const oldDay = older.toISOString().slice(0, 10);
  const habitResponse = await page.request.post('/api/habits', { data: { title: 'Ler dez minutos' } });
  expect(habitResponse.ok()).toBe(true);
  const habit = await habitResponse.json();
  expect((await page.request.post('/api/habit-logs', { data: { habit_id: habit.id, date: today, outcome: 'done', completed: true } })).ok()).toBe(true);
  expect((await page.request.post('/api/focus', { data: { date: today, duration_seconds: 1500 } })).ok()).toBe(true);
  expect((await page.request.post('/api/wellness', { data: { date: today, mood: 4, sleep_quality: 3, productivity: 4 } })).ok()).toBe(true);
  expect((await page.request.post('/api/wellness', { data: { date: oldDay, mood: 2, sleep_quality: 2, productivity: 3 } })).ok()).toBe(true);

  const oldChecks = await (await page.request.get(`/api/wellness?from=${oldDay}&to=${today}`)).json();
  expect(oldChecks.some(check => check.date === oldDay)).toBe(true);

  await page.goto('/historico');
  await expect(page.getByTestId('hero-stat')).toContainText('Dias com registros');
  await expect(page.getByTestId('hero-stat')).toContainText('1 de 30');
  await expect(page.getByTestId('year-map').getByRole('button', { name: /1 de 1 feitos \(100%\)/ })).toBeVisible();
  for (const name of ['Bem-estar', 'Taxa de Hábitos', 'Sessões de Foco']) {
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  }
  await expect(page.locator('.recharts-line-dot').first()).toBeVisible();
  await page.getByRole('button', { name: '90 dias' }).click();
  await expect(page.getByTestId('hero-stat')).toContainText('2 de 90');
  await expect(page.locator('.recharts-line-dot').first()).toBeVisible();
  await expect(page.locator('.recharts-line-curve').first()).toHaveAttribute('d', /L/);
  const mobileCharts = await page.locator('.recharts-surface').evaluateAll(nodes => nodes.map(node => ({
    x: node.getBoundingClientRect().x,
    width: node.getBoundingClientRect().width,
    gridLines: node.querySelectorAll('.recharts-cartesian-grid line').length,
  })));
  expect(mobileCharts).toHaveLength(3);
  expect(mobileCharts.every(chart => chart.x >= 0 && chart.x + chart.width <= 390 && chart.gridLines > 0)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2)).toBe(false);
  mkdirSync('.agent-context/prints', { recursive: true });
  await page.locator('.recharts-surface').first().screenshot({ path: '.agent-context/prints/historico-grafico-mobile-390.png' });
  const pageHeight = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width: 390, height: pageHeight });
  await expect(page.locator('.recharts-line-dot').first()).toBeInViewport();
  await page.screenshot({ path: '.agent-context/prints/historico-depois-390.png', fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 1440, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2)).toBe(false);
  await page.screenshot({ path: '.agent-context/prints/historico-depois-1440.png', fullPage: true });
  expect(pageErrors).toEqual([]);
});
