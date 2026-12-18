import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';
import { fortalezaDateKey } from '../src/lib/dates.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Usa a pilha local descartável.');
test.use({ timezoneId: 'America/Fortaleza', locale: 'pt-BR', serviceWorkers: 'block' });

async function login(page, context, data) {
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  await context.addInitScript(id => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
  const res = await page.request.post('/api/auth/login', { data });
  expect(res.ok(), `login falhou: ${res.status()}`).toBe(true);
  return errors;
}

async function expectNoOverflow(page, label) {
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(extra, `${label}: sem rolagem lateral`).toBeLessThanOrEqual(1);
}

test('Negócios do cliente: tela única visual, meta do mês, recebimentos e marcar recebido em 360/390/1440', async ({ browser }) => {
  test.setTimeout(90_000);
  const today = fortalezaDateKey();

  const ctx = await browser.newContext({
    baseURL: process.env.PRAXIS_E2E_BASE,
    viewport: { width: 1440, height: 900 },
    timezoneId: 'America/Fortaleza',
    locale: 'pt-BR',
  });
  const page = await ctx.newPage();
  const errors = await login(page, ctx, {
    username: process.env.PRAXIS_E2E_USER2,
    password: process.env.PRAXIS_E2E_PASSWORD2,
  });

  await page.goto('/negocios');
  await expect(page.getByTestId('negocios-resumo')).toBeVisible();
  // Tela única sem abas de infra ou agentes.
  await expect(page.getByRole('tablist', { name: 'Áreas de Negócios' })).toHaveCount(0);
  await expect(page.getByText('Infra', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Quadro', { exact: true })).toHaveCount(0);

  // Sem dado honesto antes de cadastrar meta ou recebimentos (nunca R$ 0 inventado).
  await expect(page.getByTestId('business-monthly-goal')).toContainText('Sem dado');
  await expect(page.getByTestId('business-receivables-summary')).toContainText('Sem dado');
  await expectNoOverflow(page, 'negocios cliente vazio 1440');

  // Define meta do mês em reais -> centavos inteiros.
  await page.getByRole('button', { name: 'Definir meta' }).click();
  await page.getByLabel('Valor da meta (em R$)').fill('10.000,00');
  await page.getByRole('button', { name: 'Salvar meta' }).click();
  await expect(page.getByTestId('business-monthly-goal')).toContainText('R$ 10.000,00');
  await expect(page.getByRole('progressbar', { name: 'Progresso da meta do mês' })).toHaveAttribute('aria-valuenow', '0');

  // Ação: Novo cliente.
  await page.getByRole('button', { name: 'Novo cliente' }).first().click();
  const sheet = page.getByTestId('painel-negocios');
  await expect(sheet).toBeVisible();
  await sheet.getByLabel('Nome').fill('Estúdio Lua');
  await sheet.getByRole('button', { name: 'Criar cliente' }).click();
  await expect(sheet.getByRole('heading', { name: 'Estúdio Lua' })).toBeVisible();
  await sheet.getByRole('button', { name: 'Fechar' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByTestId('business-clients-section')).toContainText('Estúdio Lua');

  // Ação: Nova proposta.
  await page.getByRole('button', { name: 'Nova proposta' }).first().click();
  await expect(sheet).toBeVisible();
  await sheet.getByLabel('Título').fill('Site institucional Lua');
  await sheet.getByLabel('Cliente', { exact: true }).click();
  await page.getByRole('option', { name: 'Estúdio Lua', exact: true }).click();
  await sheet.getByLabel('Categoria', { exact: true }).click();
  await page.getByRole('option', { name: 'Site', exact: true }).click();
  await sheet.getByLabel('Valor estimado').fill('4.000,00');
  await sheet.getByRole('button', { name: /Criar oportunidade|Criar negócio/ }).click();
  await expect(sheet.getByRole('heading', { name: 'Site institucional Lua' })).toBeVisible();
  await sheet.getByRole('button', { name: 'Fechar' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByTestId('business-proposals-section')).toContainText('Site institucional Lua');
  await expect(page.getByTestId('business-proposals-section')).toContainText('R$ 4.000,00');

  // Lança recebimento de R$ 2.500,00 para hoje e marca como recebido.
  await page.getByTestId('business-receivables-list').getByRole('button', { name: 'Novo recebimento' }).first().click();
  const form = page.getByTestId('new-receivable-form');
  await form.getByLabel('Valor (R$)').fill('2.500,00');
  await form.getByLabel('Vencimento').fill(today);
  await form.getByLabel('Descrição (opcional)').fill('Entrada 50%');
  await form.getByRole('button', { name: 'Salvar recebimento' }).click();
  await expect(form).toHaveCount(0);

  await expect(page.getByTestId('business-receivables-summary')).toContainText('R$ 2.500,00');
  await page.getByRole('button', { name: 'Marcar recebido' }).first().click();
  await expect(page.getByTestId('business-monthly-goal')).toContainText('R$ 2.500,00');
  await expect(page.getByRole('progressbar', { name: 'Progresso da meta do mês' })).toHaveAttribute('aria-valuenow', '25');

  // Persiste após recarregar.
  await page.reload();
  await expect(page.getByRole('progressbar', { name: 'Progresso da meta do mês' })).toHaveAttribute('aria-valuenow', '25');
  await expect(page.getByTestId('business-monthly-goal')).toContainText('R$ 10.000,00');
  await expectNoOverflow(page, 'negocios cliente preenchido 1440');
  expect(errors).toEqual([]);
  await ctx.close();

  // Confere 390 e 360 sem rolagem lateral nem texto cortado.
  for (const width of [390, 360]) {
    const mCtx = await browser.newContext({
      baseURL: process.env.PRAXIS_E2E_BASE,
      viewport: { width, height: width === 360 ? 780 : 844 },
      isMobile: true,
      hasTouch: true,
      timezoneId: 'America/Fortaleza',
      locale: 'pt-BR',
    });
    const mPage = await mCtx.newPage();
    const mErrors = await login(mPage, mCtx, {
      username: process.env.PRAXIS_E2E_USER2,
      password: process.env.PRAXIS_E2E_PASSWORD2,
    });
    await mPage.goto('/negocios');
    await expect(mPage.getByTestId('negocios-resumo')).toBeVisible();
    await expect(mPage.getByTestId('business-monthly-goal')).toContainText('25%');
    await expectNoOverflow(mPage, `negocios cliente ${width}`);
    expect(mErrors).toEqual([]);
    await mCtx.close();
  }

  // Confere que a conta legada do João mantém suas abas e ganha "Resumo" no começo.
  const ownerCtx = await browser.newContext({
    baseURL: process.env.PRAXIS_E2E_BASE,
    viewport: { width: 1440, height: 900 },
    timezoneId: 'America/Fortaleza',
    locale: 'pt-BR',
  });
  const ownerPage = await ownerCtx.newPage();
  const ownerErrors = await login(ownerPage, ownerCtx, { password: process.env.PRAXIS_E2E_PASSWORD });
  await ownerPage.goto('/negocios');
  const tablist = ownerPage.getByRole('tablist', { name: 'Áreas de Negócios' });
  await expect(tablist).toBeVisible();
  const firstTab = tablist.getByRole('tab').first();
  await expect(firstTab).toContainText('Resumo');
  await firstTab.click();
  await expect(ownerPage.getByTestId('negocios-resumo')).toBeVisible();
  expect(ownerErrors).toEqual([]);
  await ownerCtx.close();
});
