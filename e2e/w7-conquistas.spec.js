import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Requer a pilha local descartável.');

test('Conquistas destaca o nível real e mantém a grade legível', async ({ page }) => {
  await page.addInitScript(id => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
  const habit = await (await page.request.post('/api/habits', { data: { title: 'Ler um capítulo' } })).json();
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza' }).format(new Date());
  expect((await page.request.post('/api/habit-logs', { data: { habit_id: habit.id, date: today, outcome: 'done' } })).ok()).toBe(true);
  const gamification = await (await page.request.get('/api/gamification')).json();
  await page.goto('/conquistas');
  await expect(page.getByRole('heading', { name: 'Conquistas' })).toBeVisible();
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    if (process.env.PRAXIS_W7_SHOT_PHASE) {
      await mkdir('.agent-context/prints', { recursive: true });
      await page.screenshot({ path: `.agent-context/prints/w7-conquistas-${process.env.PRAXIS_W7_SHOT_PHASE}-${width}.png`, fullPage: true, animations: 'disabled' });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  }
  await expect(page.getByTestId('hero-value')).toContainText(String(gamification.level));
  await expect(page.getByTestId('hero-period')).toContainText(`${gamification.xp_total} XP`);
  await expect(page.getByRole('link', { name: 'Ver minha rotina' })).toHaveAttribute('href', '/habitos-tarefas');
});
