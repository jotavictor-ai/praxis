// @ts-check
import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';
import {
  APP_ROUTE_SPECS,
  assertRouterParity,
  auditRenderedPage,
  extractRoutesFromAppRouter,
} from './pc-g-routes.js';
import {
  buildBillingState,
  summaryAccessOf,
} from './f23-stubs.js';

const LOCAL = process.env.PRAXIS_E2E_LOCAL_STACK === '1';
const BASE = process.env.PRAXIS_E2E_BASE || '';

test.skip(!LOCAL, 'Usa a pilha local descartável (node scripts/e2e-local-stack.mjs).');

const VIEWPORTS = [
  { name: '360', width: 360, height: 780, mobile: true },
  { name: '390', width: 390, height: 844, mobile: true },
  { name: '1440', width: 1440, height: 900, mobile: false },
];

const ROUTER_ROUTES = assertRouterParity();

async function settleLayout(page) {
  await page.waitForLoadState('domcontentloaded');
  await page.waitForLoadState('networkidle', { timeout: 6_000 }).catch(() => {});
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  await page.waitForTimeout(250);
}

async function createContextFor(browser, { width = 360, height = 780, mobile = true } = {}) {
  const ctx = await browser.newContext({
    baseURL: BASE,
    viewport: { width, height },
    isMobile: mobile,
    hasTouch: mobile,
    timezoneId: 'America/Fortaleza',
    locale: 'pt-BR',
    serviceWorkers: 'block',
  });
  await ctx.addInitScript((id) => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
  return ctx;
}

async function createValidInvitePath(browser) {
  const ctx = await createContextFor(browser);
  try {
    const loginRes = await ctx.request.post('/api/auth/login', {
      data: { password: process.env.PRAXIS_E2E_PASSWORD },
    });
    expect(loginRes.ok(), `login titular para convite falhou (${loginRes.status()})`).toBe(true);
    const invRes = await ctx.request.post('/api/access/invites', {
      data: { name_hint: 'Convidado E2E', note: 'Varredura Fase G' },
    });
    expect(invRes.ok(), `criação de convite falhou (${invRes.status()})`).toBe(true);
    const body = await invRes.json();
    const rawUrl = String(body?.url || body?.invite?.url || '');
    const tokenMatch = rawUrl.match(/\/convite\/([^/?#]+)/);
    const token = tokenMatch?.[1] || body?.token || body?.invite?.token;
    expect(token, 'token de convite válido').toBeTruthy();
    return `/convite/${token}`;
  } finally {
    await ctx.close();
  }
}

async function setupAccountSession(browser, accountKind) {
  const ctx = await createContextFor(browser);
  const page = await ctx.newPage();

  const consoleErrors = [];
  page.on('pageerror', (err) => consoleErrors.push(`[pageerror] ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(`[console.error] ${msg.text()}`);
  });

  // Intercepta redirecionamento externo do Jota Fit para nunca bater em serviço real
  await page.route('https://jota-fit.web.app/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html><head><title>Jota Fit</title></head><body><h1>Jota Fit externo</h1></body></html>',
    }),
  );

  if (accountKind === 'titular') {
    const res = await page.request.post('/api/auth/login', {
      data: { password: process.env.PRAXIS_E2E_PASSWORD },
    });
    expect(res.ok(), `login titular falhou (${res.status()})`).toBe(true);
  } else if (accountKind === 'demo') {
    const res = await page.request.post('/api/auth/demo', { data: {} });
    expect(res.ok(), `POST /api/auth/demo falhou (${res.status()})`).toBe(true);
    // Abre Hoje uma vez e fecha o tour para que ele não redirecione durante a varredura de rotas
    await page.goto('/');
    await expect(page.getByTestId('demo-mode-banner')).toBeVisible({ timeout: 20_000 });
    const closeTour = page.getByRole('button', { name: 'Fechar o tour' });
    if (await closeTour.isVisible().catch(() => false)) {
      await closeTour.click();
    }
  } else if (accountKind === 'business' || accountKind === 'free') {
    const res = await page.request.post('/api/auth/login', {
      data: {
        username: process.env.PRAXIS_E2E_USER2,
        password: process.env.PRAXIS_E2E_PASSWORD2,
      },
    });
    expect(res.ok(), `login convidado (${accountKind}) falhou (${res.status()})`).toBe(true);

    const billing = buildBillingState(accountKind === 'business' ? 'active_business' : 'free_billing', { enforced: true });
    const accessSummary = summaryAccessOf(billing.subscription.access);

    await page.route('**/api/auth/me', async (route) => {
      const upstream = await route.fetch();
      const body = await upstream.json();
      if (body?.user) {
        body.user.access = accessSummary;
        body.user.legacy_owner = false;
        body.user.is_demo = false;
      }
      await route.fulfill({
        status: upstream.status(),
        contentType: 'application/json',
        body: JSON.stringify(body),
      });
    });

    await page.route('**/api/billing/subscription', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(billing.subscription),
      }),
    );

    if (accountKind === 'free') {
      // Simula enforcement do servidor para Free: se a tela chamar API Business sem vitrine, acusa 402
      for (const [prefix, entitlement] of [
        ['**/api/content**', 'content'],
        ['**/api/business**', 'business'],
      ]) {
        await page.route(prefix, (route) =>
          route.fulfill({
            status: 402,
            contentType: 'application/json',
            body: JSON.stringify({
              error: 'Este recurso faz parte do plano Business.',
              code: 'plan_required',
              entitlement,
              required_plan: 'business',
            }),
          }),
        );
      }
    }
  } else {
    throw new Error(`Conta desconhecida: ${accountKind}`);
  }

  return { ctx, page, consoleErrors };
}

test('lista de rotas vem do roteador (src/App.jsx) e falha se surgir rota nova sem entrada', () => {
  const routes = assertRouterParity();
  expect(routes.length).toBeGreaterThanOrEqual(30);

  // Prova direta da trava: rota fictícia injetada no código do roteador precisa fazer a checagem falhar
  const fakeApp = `
    <Routes>
      <Route path="/" element={<Dashboard />} />
      <Route path="/rota-fantasma-sem-registro" element={<Fake />} />
    </Routes>
  `;
  expect(extractRoutesFromAppRouter(fakeApp)).toContain('/rota-fantasma-sem-registro');
  expect(() => assertRouterParity(fakeApp)).toThrow(/rota-fantasma-sem-registro/);
});

test('rotas públicas (visitante deslogado) limpas em 360, 390 e 1440', async ({ browser }) => {
  test.setTimeout(120_000);
  const validInvitePath = await createValidInvitePath(browser);
  const ctx = await createContextFor(browser);
  const page = await ctx.newPage();
  const issues = [];

  try {
    const publicEntries = [
      ...ROUTER_ROUTES.filter((r) => APP_ROUTE_SPECS[r].kind === 'public' || APP_ROUTE_SPECS[r].alsoPublic),
      '/rota-inexistente-pc-g',
    ];

    for (const routeKey of publicEntries) {
      const meta = APP_ROUTE_SPECS[routeKey];
      const url = meta?.usesValidInvite ? validInvitePath : (meta?.samplePath || routeKey);
      const routeConsoleErrors = [];
      const badResponses = [];
      const onConsole = (msg) => {
        if (msg.type() !== 'error') return;
        const text = msg.text();
        // Visitante deslogado consulta /api/auth/me (401 esperado pela segurança da sessão)
        if (/status of 401 \(Unauthorized\)/.test(text)) return;
        routeConsoleErrors.push(text);
      };
      const onPageError = (err) => routeConsoleErrors.push(err.message);
      const onResponse = (res) => {
        const pathname = new URL(res.url()).pathname;
        if (res.status() === 401 && pathname === '/api/auth/me') return;
        if (res.status() >= 400) badResponses.push(`${res.status()} ${pathname}`);
      };
      page.on('console', onConsole);
      page.on('pageerror', onPageError);
      page.on('response', onResponse);

      await page.setViewportSize({ width: 360, height: 780 });
      await page.goto(url);
      await settleLayout(page);

      for (const vp of VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        const audit = await auditRenderedPage(page);
        const tag = `[publico ${routeKey} @${vp.name}]`;
        if (audit.blankScreen) issues.push(`${tag} tela branca`);
        if (audit.horizontalOverflow > 0) issues.push(`${tag} rolagem lateral: ${audit.scrollWidth} > ${audit.viewportWidth}`);
        for (const t of audit.brokenTokens) issues.push(`${tag} texto quebrado: ${t}`);
        for (const s of audit.scrollbarIssues) issues.push(`${tag} scrollbar: ${s}`);
        for (const c of audit.clippedTexts) issues.push(`${tag} texto cortado: ${c}`);
      }

      if (routeConsoleErrors.length > 0) {
        issues.push(`[publico ${routeKey}] erros de console: ${routeConsoleErrors.join(' | ')}`);
      }
      if (badResponses.length > 0) {
        issues.push(`[publico ${routeKey}] respostas 4xx/5xx inesperadas: ${badResponses.join(' | ')}`);
      }
      page.off('console', onConsole);
      page.off('pageerror', onPageError);
      page.off('response', onResponse);
    }

    expect(issues, `Achados nas rotas públicas:\n${issues.join('\n')}`).toEqual([]);
  } finally {
    await ctx.close();
  }
});

for (const account of [
  { id: 'titular', label: 'titular (legacy owner)' },
  { id: 'business', label: 'Business' },
  { id: 'free', label: 'Free' },
  { id: 'demo', label: 'demo' },
]) {
  test(`varredura de todas as rotas para conta ${account.label} em 360, 390 e 1440`, async ({ browser }) => {
    test.setTimeout(240_000);
    const { ctx, page, consoleErrors } = await setupAccountSession(browser, account.id);
    const issues = [];

    try {
      const allAuthTargets = [
        ...ROUTER_ROUTES,
        '/rota-inexistente-pc-g',
      ];

      for (const routeKey of allAuthTargets) {
        const meta = APP_ROUTE_SPECS[routeKey];
        const url = meta?.samplePath || routeKey;
        const errorsBefore = consoleErrors.length;

        // Rotas externas (Jota Fit): só checa redirecionamento limpo sem bater fora
        if (meta?.kind === 'external-redirect') {
          await page.goto(url);
          await page.waitForURL('https://jota-fit.web.app/**', { timeout: 15_000 });
          const newErrors = consoleErrors.slice(errorsBefore);
          if (newErrors.length > 0) {
            issues.push(`[${account.id} ${routeKey}] erros de console: ${newErrors.join(' | ')}`);
          }
          continue;
        }

        await page.setViewportSize({ width: 360, height: 780 });
        await page.goto(url);
        await settleLayout(page);

        // Validações específicas por papel da conta
        if (routeKey === '/crm') {
          if (account.id === 'titular') {
            const hasCrm = await page.getByRole('heading', { name: 'CRM', level: 1 }).isVisible().catch(() => false);
            if (!hasCrm) issues.push(`[${account.id} /crm] titular deveria ver heading CRM`);
          } else {
            const has404 = await page.getByText(/Página não encontrada/i).first().isVisible().catch(() => false);
            if (!has404) issues.push(`[${account.id} /crm] conta sem acesso deveria ver 404 bonito`);
          }
        }

        if ((routeKey === '/conteudo' || routeKey === '/negocios') && account.id === 'free') {
          const expectedTestId = routeKey === '/conteudo' ? 'vitrine-conteudo' : 'vitrine-negocios';
          const hasShowcase = await page.getByTestId(expectedTestId).isVisible().catch(() => false);
          if (!hasShowcase) issues.push(`[${account.id} ${routeKey}] Free deveria ver a vitrine honesta (${expectedTestId})`);
        }

        if (routeKey === '/rota-inexistente-pc-g') {
          const has404 = await page.getByText(/Página não encontrada/i).first().isVisible().catch(() => false);
          if (!has404) issues.push(`[${account.id} 404] rota inexistente deveria mostrar Página não encontrada`);
        }

        for (const vp of VIEWPORTS) {
          await page.setViewportSize({ width: vp.width, height: vp.height });
          await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
          const audit = await auditRenderedPage(page);
          const tag = `[${account.id} ${routeKey} @${vp.name}]`;
          if (audit.blankScreen) issues.push(`${tag} tela branca`);
          if (audit.horizontalOverflow > 0) issues.push(`${tag} rolagem lateral: ${audit.scrollWidth} > ${audit.viewportWidth}`);
          for (const t of audit.brokenTokens) issues.push(`${tag} texto quebrado: ${t}`);
          for (const s of audit.scrollbarIssues) issues.push(`${tag} scrollbar: ${s}`);
          for (const c of audit.clippedTexts) issues.push(`${tag} texto cortado: ${c}`);
        }

        const newErrors = consoleErrors.slice(errorsBefore);
        if (newErrors.length > 0) {
          issues.push(`[${account.id} ${routeKey}] erros de console: ${newErrors.join(' | ')}`);
        }
      }

      expect(issues, `Achados para ${account.label}:\n${issues.join('\n')}`).toEqual([]);
    } finally {
      await ctx.close();
    }
  });
}

test('conta Business nova que pulou a apresentação encontra Conteúdo e Negócios no menu (390 e 1440)', async ({ browser }) => {
  test.setTimeout(90_000);
  const ctx = await createContextFor(browser, { width: 1440, height: 900, mobile: false });
  const page = await ctx.newPage();

  try {
    const loginRes = await page.request.post('/api/auth/login', {
      data: {
        username: process.env.PRAXIS_E2E_USER2,
        password: process.env.PRAXIS_E2E_PASSWORD2,
      },
    });
    expect(loginRes.ok()).toBe(true);

    const billing = buildBillingState('active_business', { enforced: true });
    const accessSummary = summaryAccessOf(billing.subscription.access);
    let onboardingStatus = 'pending';

    await page.route('**/api/auth/me', async (route) => {
      const upstream = await route.fetch();
      const body = await upstream.json();
      if (body?.user) {
        body.user.access = accessSummary;
        body.user.legacy_owner = false;
        body.user.is_demo = false;
        body.user.onboarding = {
          status: onboardingStatus,
          first_steps: onboardingStatus === 'done' ? 'show' : 'hidden',
          preferences: { modules: null, ai_mode: null, goals: [] },
        };
      }
      await route.fulfill({ status: upstream.status(), contentType: 'application/json', body: JSON.stringify(body) });
    });

    await page.route('**/api/auth/onboarding', async (route) => {
      const postData = route.request().postDataJSON?.() || {};
      if (postData.action === 'skip' || postData.action === 'complete') {
        onboardingStatus = 'done';
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          onboarding: {
            status: onboardingStatus,
            first_steps: 'show',
            preferences: { modules: null, ai_mode: null, goals: [] },
          },
        }),
      });
    });

    await page.goto('/');
    const gate = page.getByTestId('onboarding-gate');
    await expect(gate).toBeVisible({ timeout: 20_000 });
    await gate.getByRole('button', { name: 'Pular tudo', exact: true }).click();
    await expect(gate).toHaveCount(0);

    // Desktop 1440: Negócios e Conteúdo precisam estar no menu (ou convite claro para ligá-los)
    const sidebar = page.getByRole('navigation', { name: 'Navegação lateral' });
    await expect(sidebar).toBeVisible();
    await expect(sidebar.locator('[data-module-id="negocios"]')).toBeVisible();
    await expect(sidebar.locator('[data-module-id="conteudo"]')).toBeVisible();

    // Celular 390: menu gaveta também mostra Negócios e Conteúdo
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await expect(page.locator('#praxis-menu [data-module-id="negocios"]')).toBeVisible();
    await expect(page.locator('#praxis-menu [data-module-id="conteudo"]')).toBeVisible();

    // Abre /conteudo e /negocios a partir do menu sem bloqueio
    await page.locator('#praxis-menu [data-module-id="conteudo"]').click();
    await expect(page).toHaveURL(/\/conteudo/);
    await expect(page.getByRole('heading', { name: 'Conteúdo', level: 1 })).toBeVisible();
  } finally {
    await ctx.close();
  }
});
