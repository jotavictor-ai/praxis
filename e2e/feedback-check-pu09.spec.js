// @ts-check
import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

const LOCAL = process.env.PRAXIS_E2E_LOCAL_STACK === '1';
const PASSWORD = process.env.PRAXIS_E2E_PASSWORD || '';
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza' }).format(new Date());

test.skip(!LOCAL, 'Grava dados: rode pela pilha local descartável.');
test.describe.configure({ mode: 'serial' });

async function openToday(browser, width, reducedMotion = 'no-preference') {
  const context = await browser.newContext({
    viewport: { width, height: width === 390 ? 844 : 900 },
    reducedMotion,
    timezoneId: 'America/Fortaleza',
  });
  await context.addInitScript((id) => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
  const page = await context.newPage();
  await page.goto('/entrar');
  await page.getByLabel('Senha').fill(PASSWORD);
  await page.getByRole('button', { name: /Entrar/i }).click();
  await expect(page.getByLabel('Senha')).toHaveCount(0);
  return { context, page };
}

async function makeHabit(page, title) {
  const res = await page.request.post('/api/habits', { data: { title, category: 'saude' } });
  expect(res.status()).toBe(201);
  await page.goto('/');
  await expect(page.getByTestId('day-left')).toHaveText(/\d+/);
  await expect(page.getByRole('button', { name: `Concluir ${title}`, exact: true })).toBeVisible();
  return Number(await page.getByTestId('day-left').innerText());
}

test('check liga marca e barra imediatamente, sequência só após confirmação; desfazer reverte', async ({ browser }) => {
  const { page, context } = await openToday(browser, 390);
  const title = `Check PU09 ${Date.now()}`;
  const left = await makeHabit(page, title);
  const before = await page.locator('[data-testid="day-streak-pill"]:visible').innerText();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route('**/api/habit-logs', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await gate;
    await route.continue();
  });
  await page.getByRole('button', { name: `Concluir ${title}`, exact: true }).click();
  await expect(page.getByRole('button', { name: `Desmarcar ${title}`, exact: true })).toBeVisible();
  await expect(page.getByTestId('day-left')).toHaveText(left === 1 ? '' : String(left - 1));
  expect(await page.locator('[data-testid="day-streak-pill"]:visible').innerText()).toBe(before);
  release();
  await expect.poll(async () => page.locator('[data-testid="day-streak-pill"]:visible').innerText()).toBe('1');
  await expect(page.getByTestId('day-left')).toHaveText(left === 1 ? '' : String(left - 1));
  await page.getByRole('button', { name: `Desmarcar ${title}`, exact: true }).click();
  await expect(page.getByTestId('day-left')).toHaveText(String(left));
  await expect.poll(async () => page.locator('[data-testid="day-streak-pill"]:visible').innerText()).toBe('0');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.PRAXIS_CAPTURE_PRINTS) await page.screenshot({ path: '.agent-context/prints/pu09-390.png', fullPage: true });
  await context.close();
});

test('falha de escrita devolve marca e barra, anuncia erro e movimento reduzido remove transição', async ({ browser }) => {
  const { page, context } = await openToday(browser, 1440, 'reduce');
  const title = `Falha PU09 ${Date.now()}`;
  const left = await makeHabit(page, title);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route('**/api/habit-logs', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await gate;
    await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'falha simulada' }) });
  });
  await page.getByRole('button', { name: `Concluir ${title}`, exact: true }).click();
  await expect(page.getByTestId('day-left')).toHaveText(left === 1 ? '' : String(left - 1));
  const duration = await page.getByTestId('day-strip').locator('circle.stroke-domain-gold').evaluate((el) => getComputedStyle(el).transitionDuration);
  expect(duration).toBe('1e-05s');
  release();
  await expect(page.getByRole('button', { name: `Concluir ${title}`, exact: true })).toBeVisible();
  await expect(page.getByTestId('day-left')).toHaveText(String(left));
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: /servidor falhou|não deu para atualizar o hábito/i })).toBeVisible();
  expect(await page.locator('[data-testid="day-streak-pill"]:visible').innerText()).toBe('0');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);
  if (process.env.PRAXIS_CAPTURE_PRINTS) await page.screenshot({ path: '.agent-context/prints/pu09-1440.png', fullPage: true });
  await context.close();
});

test('falhas de checks simultâneos preservam o segundo durante o envio e revertem ambos', async ({ browser }) => {
  const { page, context } = await openToday(browser, 390);
  const first = `Primeiro PU09 ${Date.now()}`;
  const second = `Segundo PU09 ${Date.now()}`;
  await makeHabit(page, first);
  const left = await makeHabit(page, second);
  let failFirst;
  let finishSecond;
  let firstSent;
  let secondSent;
  const firstGate = new Promise(resolve => { failFirst = resolve; });
  const secondGate = new Promise(resolve => { finishSecond = resolve; });
  const firstRequest = new Promise(resolve => { firstSent = resolve; });
  const secondRequest = new Promise(resolve => { secondSent = resolve; });
  let requests = 0;
  await page.route('**/api/insights/day-streak', () => {});
  await page.route('**/api/habit-logs', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    requests += 1;
    if (requests === 1) {
      firstSent();
      await firstGate;
      return route.fulfill({ status: 500, json: { error: 'falha simulada' } });
    }
    secondSent();
    await secondGate;
    return route.fulfill({ status: 500, json: { error: 'segunda falha simulada' } });
  });
  await page.getByRole('button', { name: `Concluir ${first}`, exact: true }).click();
  await firstRequest;
  await expect(page.getByRole('button', { name: `Desmarcar ${first}`, exact: true })).toBeVisible();
  await page.getByRole('button', { name: `Concluir ${second}`, exact: true }).click();
  await secondRequest;
  await expect(page.getByRole('button', { name: `Desmarcar ${second}`, exact: true })).toBeVisible();
  failFirst();
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: /servidor falhou|não deu para atualizar o hábito/i })).toBeVisible();
  await expect(page.getByRole('button', { name: `Desmarcar ${second}`, exact: true })).toBeVisible();
  await expect(page.getByTestId('day-left')).toHaveText(String(left - 1));
  finishSecond();
  await expect(page.getByRole('button', { name: `Concluir ${second}`, exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: `Concluir ${first}`, exact: true })).toBeVisible();
  await expect(page.getByTestId('day-left')).toHaveText(String(left));
  await context.close();
});
