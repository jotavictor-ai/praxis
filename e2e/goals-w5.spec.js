import { expect, test } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Usa a pilha local descartável.');

function shift(date, days) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

test('meta escolhida conduz o topo e projeções respeitam 100%', async ({ page, context }) => {
  await context.addInitScript(id => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Fortaleza' });
  const deadline = shift(today, 20);
  const fast = await page.request.post('/api/goals', { data: { title: 'Ler 12 livros', timeframe: 'long', deadline, manual_progress: 60 } });
  const steady = await page.request.post('/api/goals', { data: { title: 'Caminhar toda semana', timeframe: 'short', deadline, manual_progress: 20 } });
  expect(fast.ok()).toBe(true);
  expect(steady.ok()).toBe(true);
  const fastId = (await fast.json()).goal.id;
  const steadyId = (await steady.json()).goal.id;
  await page.route('**/api/goals', async route => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const goals = await response.json();
    await route.fulfill({ response, json: goals.map(goal => ({
      ...goal,
      created_date: goal.id === fastId ? `${shift(today, -10)} 12:00:00` : `${shift(today, -20)} 12:00:00`,
    })) });
  });

  await page.goto('/metas');
  await expect(page.getByTestId('hero-stat')).toBeVisible();
  await page.getByRole('button', { name: 'Destacar Caminhar toda semana' }).click();
  await expect(page.getByTestId('hero-stat')).toContainText('Caminhar toda semana');
  await expect(page.getByTestId('hero-stat')).toContainText('20%');
  await expect(page.getByTestId('goal-projection')).toContainText('40%');
  await page.getByRole('button', { name: 'Destacar Ler 12 livros' }).click();
  await expect(page.getByTestId('hero-stat')).toContainText('Ler 12 livros');
  await expect(page.getByTestId('hero-stat')).toContainText('60%');
  await expect(page.getByTestId('goal-projection')).toContainText('100%');
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2)).toBe(false);
});
