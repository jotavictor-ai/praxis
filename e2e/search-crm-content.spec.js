import { test, expect } from './crm-local.js';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Exige a pilha local descartável.');

test('busca global identifica conta CRM e peça de Conteúdo pelo tipo correto', async ({ page, context }) => {
  await context.addInitScript(id => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
  await page.goto('/entrar');
  await page.getByLabel('Senha').fill(process.env.PRAXIS_E2E_PASSWORD);
  await page.getByRole('button', { name: /Entrar/i }).click();
  await expect(page.getByTestId('day-tools')).toBeVisible();

  const account = await page.request.post('/api/crm/accounts', { data: { name: 'Confeitaria Nebulosa' } });
  expect(account.status()).toBe(201);
  const card = await page.request.post('/api/content/cards', { data: {
    title: 'Editorial Nebuloso', profile: 'jotav.fit', format: 'reels', origin: 'radar',
  } });
  expect(card.status()).toBe(201);

  await page.getByRole('button', { name: 'Buscar na Praxis' }).click();
  await page.getByPlaceholder('Buscar na Praxis').fill('Nebulosa');
  await expect(page.getByText('Conta CRM: Confeitaria Nebulosa')).toBeVisible();
  await expect(page.getByText('Conta CRM', { exact: true })).toBeVisible();

  await page.getByPlaceholder('Buscar na Praxis').fill('Nebuloso');
  await expect(page.getByText('Peça de Conteúdo: Editorial Nebuloso')).toBeVisible();
  await expect(page.getByText('Peça de Conteúdo', { exact: true })).toBeVisible();
});
