import { expect, test } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Usa a pilha local descartável.');
test.describe.configure({ mode: 'serial' });
test.beforeEach(async ({ page }) => {
  expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
  await page.addInitScript(id => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
});

test('Histórico sem registros convida a registrar hoje e abre Hoje', async ({ page }) => {
  await page.goto('/historico');
  const empty = page.getByTestId('historico-vazio');
  await expect(empty).toBeVisible();
  await expect(empty).toContainText('Conclua um hábito, registre uma sessão de foco ou faça um check-in hoje.');
  await empty.getByRole('link', { name: 'Registrar hoje' }).click();
  await expect(page).toHaveURL(/\/$/);
});

test('Histórico com check-in apenas de água não afirma que faltam registros', async ({ page }) => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza' }).format(new Date());
  const check = await page.request.post('/api/wellness', { data: {
    date: today, sleep_hours: null, sleep_quality: null, mood: null, productivity: null, water_ml: 1500,
  } });
  expect(check.status()).toBe(201);
  await page.goto('/historico');
  await page.getByRole('button', { name: 'Bem-estar', exact: true }).click();
  await page.getByLabel('Cor por').selectOption('water_ml');
  await expect(page.getByRole('button', { name: /1,5 L de água/ })).toBeVisible();
  await expect(page.getByTestId('historico-vazio')).toHaveCount(0);
});

test('Atividade de Negócios sem registros oferece ação que abre cadastro', async ({ page }) => {
  expect((await page.request.post('/api/business/clients', { data: { name: 'Cliente do vazio', kind: 'empresa', status: 'ativo' } })).ok()).toBe(true);
  await page.route('**/api/business/activity?*', route => route.fulfill({ status: 200, json: [] }));
  await page.goto('/negocios');
  const empty = page.getByTestId('negocios-atividade-vazia');
  await expect(empty).toBeVisible();
  await empty.getByRole('button', { name: 'Criar negócio' }).click();
  await expect(page.getByRole('dialog', { name: 'Novo negócio' })).toBeVisible();
});

test('ficha CRM sem contato abre formulário pelo estado vazio', async ({ page }) => {
  const response = await page.request.post('/api/crm/accounts', { data: { name: 'Conta sem contato' } });
  expect(response.ok()).toBe(true);
  const account = await response.json();
  await page.goto(`/crm?conta=${account.id}`);
  const empty = page.getByTestId('crm-contatos-vazio');
  await expect(empty).toBeVisible();
  await empty.getByRole('button', { name: 'Adicionar contato' }).click();
  await expect(page.getByLabel('Telefone com DDD')).toBeVisible();
});
