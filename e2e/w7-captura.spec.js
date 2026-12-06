import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Requer a pilha local descartável.');

async function signIn(page) {
  await page.addInitScript(id => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
}

async function capture(page, name) {
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    if (process.env.PRAXIS_W7_SHOT_PHASE) {
      await mkdir('.agent-context/prints', { recursive: true });
      await page.screenshot({ path: `.agent-context/prints/w7-${name}-${process.env.PRAXIS_W7_SHOT_PHASE}-${width}.png`, fullPage: true, animations: 'disabled' });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  }
}

test('captura por voz destaca a fila real antes da gravação', async ({ page }) => {
  await signIn(page);
  expect((await page.request.post('/api/captures/text', { data: { text: 'Comprar papel amanhã', source: 'share' } })).ok()).toBe(true);
  await page.goto('/captura');
  await expect(page.getByRole('button', { name: 'Toque para gravar' })).toBeVisible();
  await capture(page, 'voz');
  await expect(page.getByTestId('hero-value')).toContainText('1');
  await expect(page.getByRole('main').getByRole('link', { name: /Revisar/ })).toHaveAttribute('href', '/capturas');
});

test('fila de capturas mostra quantos itens pedem revisão', async ({ page }) => {
  await signIn(page);
  expect((await page.request.post('/api/captures/text', { data: { text: 'Ler o contrato amanhã', source: 'share' } })).ok()).toBe(true);
  await page.goto('/capturas');
  await expect(page.getByText('Ler o contrato amanhã')).toBeVisible();
  await capture(page, 'fila');
  await expect(page.getByTestId('hero-stat')).toBeVisible();
  await expect(page.getByTestId('hero-value')).not.toContainText('0');
});

test('compartilhamento vazio oferece saída e informa que nada chegou', async ({ page }) => {
  await signIn(page);
  await page.goto('/compartilhar');
  await expect(page.getByText('Nada para capturar.')).toBeVisible();
  await capture(page, 'compartilhar');
  await expect(page.getByTestId('hero-value')).toContainText('0');
  await expect(page.getByRole('link', { name: 'Ir para captura' })).toHaveAttribute('href', '/captura');
});
