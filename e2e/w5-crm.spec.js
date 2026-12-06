import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';
import { localDay } from '../src/lib/apiShared/crmFreshness.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Usa a pilha local descartável.');
test.describe.configure({ mode: 'serial' });

async function login(page, context) {
  await context.addInitScript(id => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
  expect((await page.request.post('/api/auth/login', { data: { password: process.env.PRAXIS_E2E_PASSWORD } })).ok()).toBe(true);
}

async function createAction(page, name, due) {
  const created = await page.request.post('/api/crm/accounts', { data: { name } });
  expect(created.ok()).toBe(true);
  const account = await created.json();
  const action = await page.request.put(`/api/crm/accounts/${account.id}/next-action`, {
    data: { title: 'Conferir retorno', due, revision: account.revision },
  });
  expect(action.ok()).toBe(true);
  return account;
}

for (const width of [390, 1440]) {
  test(`CRM mostra fila do dia e número vencido em ${width}px`, async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: process.env.PRAXIS_E2E_BASE,
      viewport: { width, height: width === 390 ? 844 : 900 },
      isMobile: width === 390,
      hasTouch: width === 390,
    });
    const page = await context.newPage();
    await login(page, context);
    const today = localDay(new Date());
    const yesterday = localDay(new Date(Date.now() - 86400000));
    const overdue = await createAction(page, `Retorno vencido ${width}`, yesterday);
    await createAction(page, `Retorno de hoje ${width}`, today);
    await page.goto('/crm');
    await expect(page.getByTestId('hero-stat')).toContainText('Ações vencidas');
    const phase = process.env.PRAXIS_W5_SHOT_PHASE;
    if (phase) {
      const folder = join('.agent-context', 'prints');
      mkdirSync(folder, { recursive: true });
      await page.screenshot({ path: join(folder, `crm-${width}-${phase}.png`), animations: 'disabled' });
    }
    const queue = page.getByTestId('crm-day-queue');
    await expect(queue).toBeVisible();
    await expect(queue.getByRole('button', { name: new RegExp(overdue.name) })).toBeVisible();
    await queue.getByRole('button', { name: new RegExp(overdue.name) }).click();
    await expect(page.getByRole('dialog').getByRole('heading', { name: overdue.name })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await context.close();
  });
}

test('CRM explica a trava de resultado incerto antes de qualquer reenvio', async ({ page, context }) => {
  await login(page, context);
  await page.route('**/api/crm/campaigns', route => route.fulfill({ status: 200, json: {
    server_mode: 'real',
    campaigns: [{ id: 'pg04', name: 'Conferência PG-04', status: 'incerta', mode: 'real', total: 1 }],
  } }));
  await page.route('**/api/crm/campaigns/pg04', route => route.fulfill({ status: 200, json: {
    id: 'pg04', name: 'Conferência PG-04', status: 'incerta', mode: 'real', total: 1,
    counts: { pendente: 0, enviando: 0, enviado: 0, simulado: 0, incerto: 1, falhou: 0, pulado: 0 },
    sent_today: 0, daily_limit: 200, window_open: false, revision: 1,
    items: [{ id: 'item-pg04', account_id: 'conta-pg04', account_name: 'Conta de teste', status: 'incerto', rendered_text: 'Mensagem de teste.' }],
  } }));
  await page.goto('/crm?aba=disparos&campanha=pg04');
  const stop = page.getByTestId('crm-uncertain-stop');
  await expect(stop).toBeVisible();
  await expect(stop).toContainText('fila está travada');
  await expect(stop).toContainText('envio duplicado');
  await expect(page.getByRole('button', { name: 'Retomar', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Cancelar', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Confirmar enviado' })).toBeVisible();
});

test('CRM preserva o espaço do número vencido durante a leitura', async ({ page, context }) => {
  await login(page, context);
  let release;
  await page.route('**/api/crm/summary', route => new Promise(resolve => {
    release = () => { route.continue(); resolve(); };
  }));
  await page.goto('/crm');
  const skeleton = page.getByTestId('crm-skeleton');
  await expect(skeleton).toBeVisible();
  await expect(skeleton.getByTestId('crm-skeleton-hero')).toBeVisible();
  release();
  await expect(page.getByTestId('hero-stat')).toBeVisible();
});
