import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Exige a pilha local descartável.');
test.use({
  timezoneId: 'America/Fortaleza', serviceWorkers: 'block',
  launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    args: ['--no-sandbox', '--disable-background-networking', '--disable-component-update', '--disable-sync',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost',
      '--proxy-server=http://127.0.0.1:19399', '--proxy-bypass-list=127.0.0.1;localhost'] },
});

test('busca global identifica conta CRM e peça de Conteúdo pelo tipo correto', async ({ page, context }) => {
  const origin = new URL(process.env.PRAXIS_E2E_BASE).origin;
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    if (route.request().resourceType() === 'stylesheet') return route.fulfill({ contentType: 'text/css', body: '' });
    return route.abort('blockedbyclient');
  });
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
