// @ts-check
import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';
import { auditRenderedPage } from './pc-g-routes.js';

const LOCAL = process.env.PRAXIS_E2E_LOCAL_STACK === '1';
const BASE = process.env.PRAXIS_E2E_BASE || '';

test.skip(!LOCAL, 'Usa a pilha local descartável (node scripts/e2e-local-stack.mjs).');

async function createAuthedPage(browser, credentials, viewport = { width: 1440, height: 900 }) {
  const isMobile = viewport.width < 1024;
  const ctx = await browser.newContext({
    baseURL: BASE,
    viewport,
    isMobile,
    hasTouch: isMobile,
    timezoneId: 'America/Fortaleza',
    locale: 'pt-BR',
    serviceWorkers: 'block',
  });
  await ctx.addInitScript((id) => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
  const page = await ctx.newPage();
  const res = await page.request.post('/api/auth/login', { data: credentials });
  expect(res.ok(), `login falhou (${res.status()})`).toBe(true);
  return { ctx, page };
}

test('ajuda: menu em Sistema, links em Configurações e PraxIA, FAQs verdadeiras e e-mail condicional', async ({ browser }) => {
  const { ctx, page } = await createAuthedPage(browser, {
    username: process.env.PRAXIS_E2E_USER2,
    password: process.env.PRAXIS_E2E_PASSWORD2,
  });

  try {
    // 1) Entrada no menu em Sistema
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const helpNav = page.locator('aside a[href="/ajuda"]').first();
    await expect(helpNav).toBeVisible();
    await expect(helpNav).toContainText('Ajuda');

    // 2) Link em Configurações (e sem aba Suporte para não-titular)
    await page.goto('/configuracoes', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('main a[href="/ajuda"]').first()).toBeVisible();
    await expect(page.locator('a[href="#settings-suporte"]')).toHaveCount(0);
    await expect(page.locator('#settings-suporte')).toHaveCount(0);

    // 3) Link na PraxIA
    await page.goto('/praxis-ia', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('main a[href="/ajuda"]').first()).toBeVisible();

    // 4) Página /ajuda sem PRAXIS_SUPPORT_EMAIL: não mostra nada de e-mail nem [PENDENTE]
    await page.goto('/ajuda', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Ajuda', level: 1 })).toBeVisible();
    await expect(page.getByTestId('support-mailto-link')).toHaveCount(0);
    const bodyText = await page.locator('main').innerText();
    expect(bodyText).not.toMatch(/\[PENDENTE\]/i);

    // 5) Todas as 8 perguntas frequentes existem e têm link para a tela certa
    const expectedFaqs = [
      { question: 'Como começar o dia na Praxis?', href: '/' },
      { question: 'Como funcionam os hábitos e a sequência?', href: '/habitos' },
      { question: 'Como conectar ChatGPT, Claude ou Muse?', href: '/conexoes' },
      { question: 'Como funcionam os planos e o cancelamento?', href: '/assinatura' },
      { question: 'Como exportar seus dados?', href: '/configuracoes#settings-conta' },
      { question: 'Como excluir sua conta?', href: '/configuracoes#settings-conta' },
      { question: 'Onde consulto privacidade e termos de uso?', href: '/privacidade' },
      { question: 'O que a PraxIA faz por você?', href: '/praxis-ia' },
    ];

    for (const item of expectedFaqs) {
      const trigger = page.getByRole('button', { name: item.question });
      await expect(trigger).toBeVisible();
      const expanded = await trigger.getAttribute('aria-expanded');
      if (expanded !== 'true') await trigger.click();
      await expect(page.locator(`main a[href="${item.href}"]`).first()).toBeVisible();
    }

    // 6) Com PRAXIS_SUPPORT_EMAIL configurado: mostra o link mailto limpo
    await page.route('**/api/support/config', async (route) => {
      const upstream = await route.fetch();
      const json = await upstream.json();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...json, support_email: 'suporte@onepraxis.test' }),
      });
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    const mailto = page.getByTestId('support-mailto-link');
    await expect(mailto).toBeVisible();
    await expect(mailto).toHaveAttribute('href', 'mailto:suporte@onepraxis.test');
    await expect(mailto).toContainText('suporte@onepraxis.test');
  } finally {
    await ctx.close();
  }
});

test('suporte ponta a ponta: envio, limite 5/dia, isolamento, titular resolve em Configurações > Suporte e exportação', async ({ browser }) => {
  const guest = await createAuthedPage(browser, {
    username: process.env.PRAXIS_E2E_USER2,
    password: process.env.PRAXIS_E2E_PASSWORD2,
  });
  const owner = await createAuthedPage(browser, {
    password: process.env.PRAXIS_E2E_PASSWORD,
  });

  try {
    const errors = [];
    guest.page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    guest.page.on('pageerror', (e) => errors.push(e.message));

    await guest.page.goto('/ajuda', { waitUntil: 'domcontentloaded' });
    await expect(guest.page.getByTestId('support-remaining-badge')).toContainText('5 de 5 hoje');

    // Envio 1 pela UI
    await guest.page.fill('#support-subject', 'Dúvida sobre sequência');
    await guest.page.fill('#support-message', 'Quero confirmar como funciona o pulo com motivo nos hábitos.');
    await guest.page.getByRole('button', { name: 'Enviar pedido' }).click();

    await expect(guest.page.getByTestId('support-submit-success')).toContainText(
      'Recebido. Respondemos pelo e-mail da sua conta.',
    );
    await expect(guest.page.getByTestId('support-remaining-badge')).toContainText('4 de 5 hoje');

    // Completa os outros 4 pedidos do dia via API para testar o limite de 5/dia
    for (let i = 2; i <= 5; i += 1) {
      const r = await guest.page.request.post('/api/support/requests', {
        data: { subject: `Pedido extra ${i}`, message: `Detalhes do pedido ${i}` },
      });
      expect(r.status()).toBe(201);
    }

    // 6º pedido no mesmo dia é recusado (429) e a UI mostra o limite atingido
    const sixth = await guest.page.request.post('/api/support/requests', {
      data: { subject: 'Pedido 6', message: 'Acima do limite' },
    });
    expect(sixth.status()).toBe(429);

    await guest.page.reload({ waitUntil: 'domcontentloaded' });
    await expect(guest.page.getByTestId('support-limit-notice')).toBeVisible();
    await expect(guest.page.getByRole('button', { name: 'Enviar pedido' })).toBeDisabled();

    // Convidado não consegue listar fila do titular (403)
    const guestList = await guest.page.request.get('/api/support/requests');
    expect(guestList.status()).toBe(403);

    // Exportação do convidado leva os 5 pedidos dele; a do titular não mistura
    const guestExportRes = await guest.page.request.get('/api/export');
    expect(guestExportRes.ok()).toBe(true);
    const guestExport = await guestExportRes.json();
    expect(guestExport.support_requests).toHaveLength(5);
    expect(guestExport.support_requests.some((r) => r.subject === 'Dúvida sobre sequência')).toBe(true);

    const ownerExportRes = await owner.page.request.get('/api/export');
    expect(ownerExportRes.ok()).toBe(true);
    const ownerExport = await ownerExportRes.json();
    expect(ownerExport.support_requests).toHaveLength(0);
    expect(ownerExport.tables?.praxis_support_requests).toBeUndefined();

    // Titular vê em Configurações > Suporte e marca como resolvido
    await owner.page.goto('/configuracoes', { waitUntil: 'domcontentloaded' });
    await expect(owner.page.locator('a[href="#settings-suporte"]')).toBeVisible();
    await owner.page.locator('#settings-suporte').scrollIntoViewIfNeeded();

    const ticketItem = owner.page.locator('#settings-suporte li', { hasText: 'Dúvida sobre sequência' });
    await expect(ticketItem).toBeVisible();
    await expect(ticketItem).toContainText('Aberto');

    await ticketItem.getByRole('button', { name: 'Marcar como resolvido' }).click();
    await expect(ticketItem).toContainText('Resolvido');

    // Persiste após recarregar
    await owner.page.reload({ waitUntil: 'domcontentloaded' });
    const reloadedItem = owner.page.locator('#settings-suporte li', { hasText: 'Dúvida sobre sequência' });
    await expect(reloadedItem).toContainText('Resolvido');
    await expect(reloadedItem.getByRole('button', { name: 'Marcar como resolvido' })).toHaveCount(0);

    expect(errors).toEqual([]);
  } finally {
    await guest.ctx.close();
    await owner.ctx.close();
  }
});

test('auditoria visual de /ajuda e Configurações > Suporte em 360, 390 e 1440', async ({ browser }) => {
  for (const width of [360, 390, 1440]) {
    const height = width >= 1024 ? 900 : 844;
    const { ctx, page } = await createAuthedPage(
      browser,
      { password: process.env.PRAXIS_E2E_PASSWORD },
      { width, height },
    );
    try {
      const errors = [];
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      page.on('pageerror', (e) => errors.push(e.message));

      for (const route of ['/ajuda', '/configuracoes']) {
        await page.goto(route, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('main h1', { timeout: 10_000 });
        await page.waitForTimeout(300);
        const audit = await auditRenderedPage(page);
        expect(audit.blankScreen, `${route} @${width}: tela branca`).toBe(false);
        expect(audit.horizontalOverflow, `${route} @${width}: overflow ${audit.horizontalOverflow}px`).toBeLessThanOrEqual(1);
        expect(audit.brokenTokens, `${route} @${width}: tokens quebrados`).toEqual([]);
        expect(audit.scrollbarIssues, `${route} @${width}: barras de rolagem`).toEqual([]);
        expect(audit.clippedTexts, `${route} @${width}: textos cortados`).toEqual([]);
      }
      expect(errors, `@${width}: erros de console`).toEqual([]);
    } finally {
      await ctx.close();
    }
  }
});
