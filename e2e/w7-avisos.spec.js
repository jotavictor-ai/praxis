import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Requer a pilha local descartável.');

async function signIn(page) {
  await page.addInitScript(id => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
}

async function shot(page, name) {
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    if (process.env.PRAXIS_W7_SHOT_PHASE) {
      await mkdir('.agent-context/prints', { recursive: true });
      await page.screenshot({ path: `.agent-context/prints/w7-${name}-${process.env.PRAXIS_W7_SHOT_PHASE}-${width}.png`, animations: 'disabled' });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  }
}

test('aviso offline mantém área legível e alvo confortável', async ({ page, context }) => {
  await signIn(page);
  await page.goto('/configuracoes');
  await expect(page.getByRole('heading', { name: 'Configurações' })).toBeVisible();
  await context.setOffline(true);
  const notice = page.getByRole('status').filter({ hasText: 'Você está offline.' });
  await expect(notice).toBeVisible();
  await shot(page, 'offline');
  expect((await notice.boundingBox()).height).toBeGreaterThanOrEqual(44);
});

test('notificações reservam espaço enquanto consultam o aparelho', async ({ page }) => {
  await signIn(page);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/api/push/status', async route => { await gate; await route.continue(); });
  await page.goto('/configuracoes');
  const card = page.getByRole('region', { name: 'Notificações' });
  await expect(card).toBeVisible();
  await card.scrollIntoViewIfNeeded();
  await shot(page, 'notificacoes');
  await expect(card.getByRole('status', { name: 'Carregando notificações' })).toBeVisible();
  release();
  await expect(card.getByText('Neste aparelho', { exact: true })).toBeVisible();
});
