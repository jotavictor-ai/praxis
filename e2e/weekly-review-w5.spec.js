import { expect, test } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';
import { mkdirSync } from 'node:fs';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Usa a pilha local descartável.');

test('Revisão resume o período e abre a reflexão desde o cabeçalho, inclusive sem registros', async ({ page, context }) => {
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await context.addInitScript(id => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/revisao-semanal');

  await expect(page.getByTestId('hero-stat')).toContainText('Sem registro');
  await expect(page.getByText('Nenhuma revisão salva')).toBeVisible();
  const action = page.getByTestId('review-hero-action');
  await expect(action).toHaveText('Escrever revisão');
  expect((await action.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await action.click();
  await expect(page.getByLabel('Foco da próxima semana')).toBeFocused();

  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Fortaleza' });
  const habitResponse = await page.request.post('/api/habits', { data: { title: 'Ler dez minutos' } });
  expect(habitResponse.ok()).toBe(true);
  const habit = await habitResponse.json();
  expect((await page.request.post('/api/habit-logs', { data: { habit_id: habit.id, date: today, outcome: 'done', completed: true } })).ok()).toBe(true);
  expect((await page.request.post('/api/tasks', { data: { title: 'Fechar relatório', date: today, status: 'completed', source: 'manual' } })).ok()).toBe(true);
  expect((await page.request.post('/api/focus', { data: { date: today, duration_seconds: 1500 } })).ok()).toBe(true);

  await page.reload();
  await expect(page.getByTestId('hero-stat')).toContainText('Tarefas concluídas');
  await expect(page.getByTestId('hero-value')).toHaveText('1');
  // Semana em andamento conta só os dias já passados (6b97335): o total é o número de dias de segunda até hoje.
  const elapsedDays = ((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
  await expect(page.getByTestId('review-hero-habits')).toContainText(`1/${elapsedDays}`);
  await expect(page.getByTestId('review-hero-focus')).toContainText('25 min');
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2)).toBe(false);
  mkdirSync('.agent-context/prints', { recursive: true });
  await page.screenshot({ path: '.agent-context/prints/revisao-depois-390.png', fullPage: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2)).toBe(false);
  await page.screenshot({ path: '.agent-context/prints/revisao-depois-1440.png', fullPage: true });
  await page.getByRole('tab', { name: 'Mês' }).click();
  await expect(page.getByTestId('review-hero-deferred')).toContainText('Adiadas');
  await expect(page.getByTestId('review-hero-overdue')).toContainText('Ainda atrasadas');
  expect(pageErrors).toEqual([]);
});
