import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Usa a pilha local descartável.');

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza' }).format(new Date());
const printDir = '.agent-context/prints';

test('Hoje mostra progresso verificável, semana e mapa antes da trilha', async ({ page }) => {
  mkdirSync(printDir, { recursive: true });
  await page.addInitScript(id => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
  expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
  const postTask = async title => {
    const response = await page.request.post('/api/tasks', { data: { title, date: today, status: 'pending', source: 'manual' } });
    expect(response.status()).toBe(201);
    return response.json();
  };
  await postTask('Organizar prioridade');
  await postTask('Revisar proposta');
  const done = await postTask('Planejar semana');
  expect((await page.request.put(`/api/tasks/${done.id}`, { data: { status: 'completed' } })).ok()).toBe(true);
  const habit = await page.request.post('/api/habits', { data: { title: 'Ler quinze minutos', category: 'estudo' } });
  expect(habit.status()).toBe(201);
  await page.goto('/');
  const hero = page.getByTestId('day-strip');
  await expect(hero.getByTestId('day-left')).toContainText('3');
  await expect(page.getByTestId('compact-year-map')).toBeVisible();
  await expect(page.getByTestId('week-panel')).toBeVisible();

  const layouts = [];
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.screenshot({ path: `${printDir}/w5-hoje-atual-${width}.png`, fullPage: true });
    const positions = await page.evaluate(() => {
      const top = selector => document.querySelector(selector).getBoundingClientRect().top + scrollY;
      return { week: top('[data-testid="week-panel"]'), map: top('[data-testid="compact-year-map"]'), trail: top('#trilha-do-dia') };
    });
    layouts.push({ positions, overflow: await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2) });
  }
  for (const { positions, overflow } of layouts) {
    expect(positions.week).toBeLessThan(positions.trail);
    expect(positions.map).toBeLessThan(positions.trail);
    expect(overflow).toBe(false);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const numberBottom = (await hero.getByTestId('hero-value').boundingBox()).y + (await hero.getByTestId('hero-value').boundingBox()).height;
  const actionTop = (await hero.getByRole('link', { name: 'Ver trilha do dia' }).boundingBox()).y;
  expect(actionTop).toBeGreaterThan(numberBottom);
  await expect(page.getByTestId('week-panel')).toContainText('Esta semana');
  await expect(page.getByTestId('day-tools').getByTestId('tools-grid')).toBeHidden();
  const progress = hero.getByRole('progressbar', { name: 'Progresso do dia' });
  await expect(progress).toHaveAttribute('aria-valuenow', '1');
  await expect(progress).toHaveAttribute('aria-valuemax', '4');
  await expect(hero).toContainText('1 de 4 resolvidos');
  await page.getByTestId('now-complete').click();
  await expect(progress).toHaveAttribute('aria-valuenow', '2');
  await expect(hero.getByTestId('day-left')).toContainText('2');
});

test('Hoje mantém a silhueta de progresso, semana e mapa durante a leitura', async ({ page }) => {
  await page.addInitScript(id => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
  await page.route('**/api/tasks?*', () => {});
  await page.route('**/api/habits?*', () => {});
  await page.goto('/');
  const skeleton = page.getByTestId('dashboard-skeleton');
  await expect(skeleton).toBeVisible();
  await expect(skeleton.getByTestId('dashboard-week-skeleton')).toBeVisible();
  await expect(skeleton.getByTestId('dashboard-map-skeleton')).toBeVisible();
});
