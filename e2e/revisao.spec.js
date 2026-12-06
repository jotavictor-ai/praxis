import { expect, test } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Usa a pilha local descartável.');
test.beforeEach(async ({ page }) => {
  const login = await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } });
  expect(login.ok()).toBe(true);
  await page.addInitScript(id => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
});

test('a revisão alterna Semana e Mês, volta um mês e preserva a reflexão da semana', async ({ page }) => {
  // O aparelho já virou o mês em UTC. Em Fortaleza ainda é 30 de novembro.
  await page.clock.setFixedTime(new Date('2026-12-01T02:59:59Z'));
  await page.goto('/revisao-semanal');
  await expect(page.getByRole('tab', { name: 'Semana' })).toHaveAttribute('aria-selected', 'true', { timeout: 3000 });
  await expect(page.getByRole('button', { name: 'Próxima semana' })).toBeDisabled();
  await page.getByRole('button', { name: /Sua reflexão/ }).click();
  await page.getByLabel('O que foi bem?').fill('Guardei o foco da semana.');
  await page.getByRole('tab', { name: 'Mês' }).click();
  await expect(page.getByRole('heading', { name: 'Revisão mensal' })).toBeVisible();
  await expect(page.getByText('Novembro de 2026', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Sua reflexão/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Próximo mês' })).toBeDisabled();
  await page.getByRole('button', { name: 'Mês anterior' }).click();
  await expect(page.getByText('Outubro de 2026', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Próximo mês' }).click();
  await expect(page.getByRole('button', { name: 'Este mês' })).toBeDisabled();
  await page.getByRole('tab', { name: 'Semana' }).click();
  await expect(page.getByLabel('O que foi bem?')).toHaveValue('Guardei o foco da semana.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('a revisão mostra o foco enquanto o CRM carrega, falha e recupera só o próprio bloco', async ({ page }) => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza' }).format(new Date());
  const added = await page.request.post('/api/focus', { data: { date: today, duration_seconds: 1500 } });
  expect(added.status()).toBe(201);
  let release, failed = true, focusRequests = 0;
  const waiting = new Promise(resolve => { release = resolve; });
  page.on('request', req => {
    const url = new URL(req.url());
    if (url.pathname === '/api/review/summary' && url.searchParams.get('source') === 'focus') focusRequests++;
  });
  await page.route('**/api/review/summary?*source=crm*', async route => {
    await waiting;
    if (failed) return route.fulfill({ status: 503, json: { error: 'Falha de teste' } });
    return route.continue();
  });
  try {
    await page.goto('/revisao-semanal?aba=mes');
    const focus = page.getByRole('region', { name: 'Foco', exact: true });
    const crm = page.getByRole('region', { name: 'CRM', exact: true });
    await expect(focus.getByText('25 min', { exact: true }).first()).toBeVisible({ timeout: 4000 });
    await expect(focus.locator('svg.recharts-surface').first()).toBeVisible();
    await expect(focus.getByRole('link', { name: 'Abrir Foco' })).toHaveAttribute('href', '/foco');
    await expect(crm.getByRole('status', { name: 'Carregando o CRM' })).toBeVisible();
    await expect(crm.getByText(/Nenhuma atividade/)).toHaveCount(0);
    release();
    const error = crm.getByRole('alert');
    await expect(error).toBeVisible();
    await expect(focus.getByText('25 min', { exact: true }).first()).toBeVisible();
    failed = false;
    await error.getByRole('button', { name: 'Tentar novamente' }).click();
    await expect(crm.getByText('Nenhuma atividade de CRM registrada neste período.')).toBeVisible();
    expect(focusRequests).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  } finally {
    release();
  }
});

test('a revisão semanal sem foco mantém o vazio e permite salvar, reabrir e remover a reflexão', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2025-01-15T12:00:00Z'));
  await page.goto('/revisao-semanal');
  const focus = page.getByRole('region', { name: 'Foco', exact: true });
  await expect(focus.getByText('Nenhuma sessão de foco neste período.')).toBeVisible();
  const balance = page.locator('.praxis-panel').filter({ has: page.getByText(/^Resumo automático ·/) }).last();
  await expect(balance.getByRole('button', { name: 'Criar 3 tarefas da semana' })).toBeVisible();
  await expect(balance.locator('dd').filter({ hasText: /^0\s*min$/ })).toHaveCount(0, { timeout: 2000 });
  await expect(balance.getByText(/ — /)).toHaveCount(0);
  await page.getByRole('button', { name: 'Ir para a reflexão' }).click();
  await page.getByLabel('O que foi bem?').fill('Fechei a leitura.');
  await page.getByRole('button', { name: 'Bom', exact: true }).click();
  await page.getByRole('button', { name: 'Salvar revisão' }).click();
  await expect(page.getByText('Revisão salva', { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: /Sua reflexão.*Salva/ }).click();
  await expect(page.getByLabel('O que foi bem?')).toHaveValue('Fechei a leitura.');
  await expect(page.getByRole('button', { name: 'Bom', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Remover', exact: true }).click();
  await expect(page.getByRole('button', { name: /Sua reflexão.*Ainda não escrita/ })).toBeVisible();
  // Uma sessão curta pode arredondar para zero minutos. A sessão foi registrada.
  const short = await page.request.post('/api/focus', { data: { date: '2025-01-15', duration_seconds: 10 } });
  expect(short.status()).toBe(201);
  await page.reload();
  await expect(balance.locator('dd').filter({ hasText: /^1\s*sessão$/ })).toBeVisible({ timeout: 3000 });
});
