import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Usa a pilha local descartável.');
test.describe.configure({ mode: 'serial' });

const dayKey = date => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza' }).format(date);
const today = dayKey(new Date());
const yesterday = dayKey(new Date(Date.now() - 86400000));
const eightDaysAgo = dayKey(new Date(Date.now() - 8 * 86400000));
const printDir = '.agent-context/prints';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(id => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
  expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
});

test('Foco vazio convida a preparar a primeira sessão', async ({ page }) => {
  await page.goto('/foco');
  const empty = page.getByTestId('focus-empty');
  await expect(empty).toContainText('histórico de foco');
  await empty.getByRole('button', { name: 'Preparar sessão' }).click();
  await expect(page.getByRole('group', { name: 'Duração' })).toBeVisible();
});

test('Foco não transforma histórico antigo em média de zero minutos', async ({ page }) => {
  const response = await page.request.post('/api/focus', {
    data: { date: eightDaysAgo, duration_seconds: 1800, task_title: 'Sessão antiga' },
  });
  expect(response.status()).toBe(201);
  await page.goto('/foco');
  await expect(page.getByText('Média/dia').locator('..')).toContainText('Sem sessão');
});

test('Foco atualiza números, barras e mapa após salvar uma sessão', async ({ page }) => {
  const history = await page.request.post('/api/focus', {
    data: { date: eightDaysAgo, duration_seconds: 1800, task_title: 'Histórico para o mapa' },
  });
  expect(history.status()).toBe(201);
  await page.goto('/foco');
  await expect(page.getByTestId('focus-metrics').getByText('Hoje', { exact: true }).locator('..')).toContainText('Sem sessão');
  await expect(page.getByTestId('year-map').locator(`[data-date="${today}"]`)).toHaveAttribute('aria-label', /0 min de foco/);
  await page.getByTestId('focus-timer-hero').getByRole('button', { name: /Iniciar/ }).click();
  await page.waitForTimeout(1400);
  await page.getByRole('button', { name: 'Encerrar' }).click();
  await expect(page.getByRole('dialog', { name: 'Sessão registrada' })).toBeVisible();
  await page.getByRole('button', { name: 'Só registrar tempo' }).click();
  await expect(page.getByTestId('focus-metrics').getByText('Hoje', { exact: true }).locator('..')).toContainText('Menos de 1 min');
  await expect(page.getByTestId('focus-metrics').getByText('Média/dia').locator('..')).toContainText('Menos de 1 min');
  await expect(page.getByTestId('focus-week-bars').locator(`[data-focus-day="${today}"]`)).toContainText('<1m');
  await expect(page.getByTestId('year-map').locator(`[data-date="${today}"]`)).toHaveAttribute('aria-label', /Menos de 1 min de foco/);
});

test('Foco dá primazia ao timer e lê três números, semana e mapa com dados reais', async ({ page }) => {
  mkdirSync(printDir, { recursive: true });
  for (const [date, duration] of [[today, 1500], [yesterday, 3600]]) {
    const response = await page.request.post('/api/focus', { data: { date, duration_seconds: duration, task_title: 'Sessão de teste' } });
    expect(response.status()).toBe(201);
  }
  await page.goto('/foco');
  await expect(page.getByTestId('focus-ready-timer')).toHaveText('25:00');
  const layouts = [];
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.screenshot({ path: `${printDir}/w5-foco-atual-${width}.png`, fullPage: true });
  }
  await expect(page.getByTestId('focus-timer-hero')).toBeVisible({ timeout: 3000 });
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    const hero = page.getByTestId('focus-timer-hero');
    const start = hero.getByRole('button', { name: /Iniciar/ });
    layouts.push({
      timerTop: (await hero.getByTestId('focus-ready-timer').boundingBox()).y,
      startTop: (await start.boundingBox()).y,
      configTop: (await page.getByTestId('focus-settings').boundingBox()).y,
      overflow: await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2),
      startHeight: (await start.boundingBox()).height,
    });
  }
  for (const layout of layouts) {
    expect(layout.startTop).toBeGreaterThan(layout.timerTop);
    expect(layout.startTop).toBeLessThan(layout.configTop);
    expect(layout.startHeight).toBeGreaterThanOrEqual(44);
    expect(layout.overflow).toBe(false);
  }
  await expect(page.getByTestId('focus-metrics')).toContainText('Média/dia');
  await expect(page.getByTestId('focus-metrics')).toContainText('Hoje');
  await expect(page.getByTestId('focus-metrics')).toContainText('Semana');
  await expect(page.getByTestId('focus-metrics')).toContainText('25 min');
  await expect(page.getByTestId('focus-metrics')).toContainText('85 min');
  await expect(page.getByTestId('focus-week-bars').locator('[data-focus-day]')).toHaveCount(7);
  await expect(page.getByTestId('year-map').getByRole('button', { name: 'Foco', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.getByRole('group', { name: 'Duração' })).toBeHidden();
  await page.getByRole('button', { name: 'Ajustar sessão' }).click();
  await page.getByRole('button', { name: /Foco profundo: 50 min/ }).click();
  await expect(page.getByTestId('focus-ready-timer')).toHaveText('50:00');
  await expect(page.getByTestId('focus-ready-timer')).toHaveCSS('transform', 'none');
  await page.getByTestId('focus-timer-hero').getByRole('button', { name: /Iniciar/ }).click();
  await expect(page.getByRole('timer', { name: /Faltam 50:/ })).toBeVisible();
  await page.getByRole('button', { name: 'Pausar' }).click();
  await expect(page.getByRole('button', { name: 'Continuar' })).toBeVisible();
});

test('Foco reserva a silhueta das métricas e do mapa durante a leitura', async ({ page }) => {
  await page.route('**/api/focus/daily*', () => {});
  await page.goto('/foco');
  await expect(page.getByTestId('focus-ready-timer')).toBeVisible();
  const skeleton = page.getByTestId('focus-history-skeleton');
  await expect(skeleton).toBeVisible({ timeout: 3000 });
  await expect(skeleton.getByTestId('focus-week-skeleton')).toBeVisible();
  await expect(skeleton.getByTestId('focus-map-skeleton')).toBeVisible();
});
