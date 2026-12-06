import { expect, test } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Usa a pilha local descartável.');

test('Hábitos e Tarefas partilham progresso do dia, check acessível e tarefas agrupadas por prazo', async ({ page, context }) => {
  await context.addInitScript(id => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Fortaleza' });
  const tomorrow = new Date(`${today}T12:00:00Z`);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const next = tomorrow.toISOString().slice(0, 10);
  expect((await page.request.post('/api/habits', { data: { title: 'Ler por dez minutos' } })).ok()).toBe(true);
  expect((await page.request.post('/api/tasks', { data: { title: 'Tarefa de hoje', date: today, status: 'pending', source: 'manual' } })).ok()).toBe(true);
  expect((await page.request.post('/api/tasks', { data: { title: 'Tarefa de amanhã', date: next, status: 'pending', source: 'manual' } })).ok()).toBe(true);

  await page.goto('/habitos');
  await expect(page.locator('main h1')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Hábitos', exact: true })).toHaveCount(1);
  await expect(page.getByTestId('hero-stat')).toContainText('Progresso de hoje');
  await expect(page.getByTestId('hero-stat')).toContainText('0 de 2');
  const check = page.getByRole('button', { name: 'Concluir Ler por dez minutos' });
  await expect(check).toBeVisible();
  const box = await check.boundingBox();
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  const card = await check.locator('xpath=ancestor::*[contains(@class, "praxis-board-card")]').boundingBox();
  expect(card.height).toBeLessThanOrEqual(96);
  await check.click();
  await expect(page.getByTestId('hero-stat')).toContainText('1 de 2');

  await page.goto('/tarefas');
  await expect(page.locator('main h1')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Tarefas', exact: true })).toHaveCount(1);
  await expect(page.getByTestId('hero-stat')).toContainText('Progresso de hoje');
  await page.getByRole('button', { name: 'Agrupar por prazo' }).click();
  await page.getByRole('button', { name: 'Todas', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Hoje', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Amanhã', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2)).toBe(false);
  await page.setViewportSize({ width: 1440, height: 900 });
  const tiles = page.locator('.praxis-page-hero .praxis-stat-tile');
  const firstTile = await tiles.first().boundingBox();
  const lastTile = await tiles.last().boundingBox();
  expect(Math.abs(firstTile.y - lastTile.y)).toBeLessThan(2);
});

test('a rota combinada apresenta um único título principal no celular', async ({ page, context }) => {
  await context.addInitScript(id => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
  await page.goto('/habitos-tarefas');
  await expect(page.locator('main h1')).toHaveCount(1);
});
