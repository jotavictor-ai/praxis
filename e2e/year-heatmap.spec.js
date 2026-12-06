import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';
import { fortalezaDateKey } from '../src/lib/dates.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Usa a pilha local descartável.');

test.beforeEach(async ({ context, page }) => {
  await context.addInitScript(id => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
});

test('mapa reserva a grade enquanto carrega e orienta cada modo sem registros', async ({ page }) => {
  const gate = Promise.withResolvers();
  const today = fortalezaDateKey();
  await page.route('**/api/insights/year-map', async route => {
    await gate.promise;
    await route.fulfill({ json: { today, year: Number(today.slice(0, 4)), habit_average_30: 0, days: [], history_days: [] } });
  });
  try {
    await page.goto('/historico');
    await expect(page.getByRole('status', { name: 'Carregando mapa do ano' })).toBeVisible();
    expect(await page.getByRole('status', { name: 'Carregando mapa do ano' }).locator('.praxis-skel').count()).toBeGreaterThan(10);
  } finally {
    gate.resolve();
  }
  await expect(page.getByText('Nenhum hábito previsto neste período')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ver hábitos' })).toHaveAttribute('href', '/habitos');
  await page.getByRole('button', { name: 'Foco', exact: true }).click();
  await expect(page.getByText('Nenhuma sessão de foco neste período')).toBeVisible();
  await page.getByRole('button', { name: 'Bem-estar', exact: true }).click();
  await expect(page.getByText('Nenhum registro de humor neste período')).toBeVisible();
});

test('falha do mapa oferece nova tentativa e volta a exibir o calendário', async ({ page }) => {
  let calls = 0;
  await page.route('**/api/insights/year-map', route => {
    calls += 1;
    if (calls < 3) return route.fulfill({ status: 500, json: { error: 'indisponível' } });
    return route.continue();
  });
  await page.goto('/historico');
  const alert = page.getByRole('alert').filter({ hasText: 'Não deu para carregar o mapa' });
  await expect(alert).toBeVisible();
  await alert.getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(page.getByTestId('year-map')).toBeVisible();
  expect(calls).toBe(3);
});

test('água registrada abre o indicador disponível sem afirmar que falta bem-estar', async ({ page }) => {
  const today = fortalezaDateKey();
  const check = await page.request.post('/api/wellness', { data: {
    date: today, sleep_hours: null, sleep_quality: null, mood: null, productivity: null, water_ml: 1500,
  } });
  expect(check.status()).toBe(201);
  await page.goto('/historico');
  await page.getByRole('button', { name: 'Bem-estar', exact: true }).click();
  await expect(page.getByLabel('Cor por')).toHaveValue('water_ml');
  await expect(page.getByRole('button', { name: /1,5 L de água/ })).toBeVisible();
  await page.getByLabel('Cor por').selectOption('mood');
  await expect(page.getByText('Nenhum registro de humor neste período')).toBeVisible();
});
