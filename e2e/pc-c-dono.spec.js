import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

test.skip(process.env.PRAXIS_E2E_LOCAL_STACK !== '1', 'Usa a pilha local descartável.');
test.use({ timezoneId: 'America/Fortaleza', locale: 'pt-BR', serviceWorkers: 'block' });

async function openAs(browser, viewport, credentials) {
  const ctx = await browser.newContext({
    baseURL: process.env.PRAXIS_E2E_BASE,
    viewport,
    isMobile: viewport.width < 768,
    hasTouch: viewport.width < 768,
    timezoneId: 'America/Fortaleza',
    locale: 'pt-BR',
  });
  await ctx.addInitScript(id => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  const res = await page.request.post('/api/auth/login', { data: credentials });
  expect(res.ok(), `login falhou: ${res.status()}`).toBe(true);
  return { ctx, page, errors };
}

test('convidado Business nunca vê Infra, Agentes, CRM ou campanhas na UI nem nas rotas de API (sempre 404); conta do João segue igual', async ({ browser }) => {
  // 1) Convidado (não-legacy) em 1440 e 390
  const guestCreds = { username: process.env.PRAXIS_E2E_USER2, password: process.env.PRAXIS_E2E_PASSWORD2 };
  const guest1440 = await openAs(browser, { width: 1440, height: 900 }, guestCreds);
  try {
    await guest1440.page.goto('/');
    const sidebar = guest1440.page.getByRole('navigation', { name: 'Navegação lateral' });
    await expect(sidebar).toBeVisible();
    await expect(sidebar.locator('[data-module-id="crm"]')).toHaveCount(0);
    await expect(sidebar.getByRole('link', { name: /CRM/i })).toHaveCount(0);

    // /negocios: sem Infra, sem Quadro de agentes
    await guest1440.page.goto('/negocios');
    await expect(guest1440.page.getByTestId('negocios-resumo')).toBeVisible();
    await expect(guest1440.page.getByRole('tab', { name: /Infra|Quadro/i })).toHaveCount(0);

    // /configuracoes: sem seção Agentes e sem CRM em módulos
    await guest1440.page.goto('/configuracoes');
    await expect(guest1440.page.getByRole('heading', { name: 'Configurações' })).toBeVisible();
    await expect(guest1440.page.getByRole('heading', { name: 'Agentes', exact: true })).toHaveCount(0);
    await expect(guest1440.page.getByRole('switch', { name: /CRM/i })).toHaveCount(0);

    // /crm direto mostra página não encontrada, sem chamar /api/crm/*
    let crmCalls = 0;
    guest1440.page.on('request', req => {
      if (new URL(req.url()).pathname.startsWith('/api/crm')) crmCalls += 1;
    });
    await guest1440.page.goto('/crm');
    await expect(guest1440.page.getByText(/não encontrada|404/i).first()).toBeVisible();
    expect(crmCalls).toBe(0);
    expect(guest1440.errors).toEqual([]);

    // API responde 404 (nunca 402 nem 403) em todas as rotas exclusivas do dono.
    for (const route of [
      '/api/crm/summary',
      '/api/crm/accounts',
      '/api/crm/campaigns',
      '/api/infra/overview',
      '/api/ops/agent-board',
      '/api/ops/governance',
    ]) {
      const res = await guest1440.page.request.get(route);
      expect(res.status(), `${route} deve devolver 404 para convidado`).toBe(404);
    }
  } finally {
    await guest1440.ctx.close();
  }

  // Celular 390: menu drawer também oculta CRM
  const guest390 = await openAs(browser, { width: 390, height: 844 }, guestCreds);
  try {
    await guest390.page.goto('/');
    await guest390.page.getByRole('button', { name: 'Menu', exact: true }).click();
    await expect(guest390.page.locator('#praxis-menu [data-module-id="crm"]')).toHaveCount(0);
    expect(guest390.errors).toEqual([]);
  } finally {
    await guest390.ctx.close();
  }

  // 2) Conta do João (legacy_owner): continua vendo CRM, Infra, Quadro de agentes e Governança.
  const owner = await openAs(browser, { width: 1440, height: 900 }, { password: process.env.PRAXIS_E2E_PASSWORD });
  try {
    await owner.page.goto('/');
    const sidebar = owner.page.getByRole('navigation', { name: 'Navegação lateral' });
    await expect(sidebar.locator('[data-module-id="crm"]')).toBeVisible();

    await owner.page.goto('/negocios');
    const tablist = owner.page.getByRole('tablist', { name: 'Áreas de Negócios' });
    await expect(tablist.getByRole('tab', { name: /Infra/ })).toBeVisible();
    await expect(tablist.getByRole('tab', { name: /Quadro/ })).toBeVisible();

    await owner.page.goto('/configuracoes');
    await expect(owner.page.locator('#settings-agentes')).toBeVisible();

    for (const route of ['/api/crm/summary', '/api/crm/campaigns', '/api/infra/overview', '/api/ops/agent-board', '/api/ops/governance']) {
      const res = await owner.page.request.get(route);
      expect(res.status(), `${route} deve responder 200 para o João`).toBe(200);
    }
    expect(owner.errors).toEqual([]);
  } finally {
    await owner.ctx.close();
  }
});
