// @ts-check
import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';
import { APP_ROUTE_SPECS, assertRouterParity } from './pc-g-routes.js';

const LOCAL = process.env.PRAXIS_E2E_LOCAL_STACK === '1';
const BASE = process.env.PRAXIS_E2E_BASE || '';

test.skip(!LOCAL, 'Usa a pilha local descartável (node scripts/e2e-local-stack.mjs).');

const ROUTER_ROUTES = assertRouterParity();
const APP_ROUTES = ROUTER_ROUTES.filter((r) => APP_ROUTE_SPECS[r].kind === 'app');

// Rotas que são formulários de envio (só chamam API no envio, sem leitura obrigatória na abertura)
const FORM_ONLY_ROUTES = new Set(['/compartilhar']);
// Rotas que só chamam API de cobrança em conta cliente (titular tem acesso permanente sem consulta)
const CLIENT_ERROR_ROUTES = new Set(['/assinatura']);

// Rotas de coleção/histórico onde conta nova sem dados precisa mostrar PraxisEmptyState com ação
const EMPTY_STATE_ROUTES = [
  { path: '/', account: 'guest', label: 'Hoje' },
  { path: '/habitos-tarefas', account: 'guest', label: 'Hábitos e tarefas' },
  { path: '/habitos', account: 'guest', label: 'Hábitos' },
  { path: '/tarefas', account: 'guest', label: 'Tarefas' },
  { path: '/ideias', account: 'guest', label: 'Ideias' },
  { path: '/compras', account: 'guest', label: 'Compras' },
  { path: '/financas', account: 'guest', label: 'Finanças' },
  { path: '/frentes', account: 'guest', label: 'Frentes' },
  { path: '/crm', account: 'titular', label: 'CRM' },
  { path: '/conteudo', account: 'guest', label: 'Conteúdo' },
  { path: '/negocios', account: 'guest', label: 'Negócios' },
  { path: '/metas', account: 'guest', label: 'Metas' },
  { path: '/historico', account: 'guest', label: 'Histórico' },
  { path: '/capturas', account: 'guest', label: 'Capturas' },
  { path: '/conquistas', account: 'guest', label: 'Conquistas' },
  { path: '/revisao-semanal', account: 'guest', label: 'Revisão semanal' },
  { path: '/foco', account: 'guest', label: 'Modo Foco (aba histórico)', query: '?tab=history' },
  { path: '/perfil', account: 'guest', label: 'Perfil' },
  { path: '/conexoes', account: 'guest', label: 'Conexões de IA' },
];

const TECHNICAL_TEXT_RE = /\b(internal server error|status code|typeerror|referenceerror|syntaxerror|failed to fetch|err_failed|econnrefused|sqlite|sqlite_error|stack trace|traceback|undefined|NaN|\[object Object\]|endpoint)\b/i;

async function createAuthedPage(browser, credentials, { enableMcp = false } = {}) {
  const ctx = await browser.newContext({
    baseURL: BASE,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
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

  if (enableMcp) {
    await page.route('**/api/auth/me', async (route) => {
      const upstream = await route.fetch();
      const body = await upstream.json();
      if (body?.user) body.user.mcp_enabled = true;
      await route.fulfill({
        status: upstream.status(),
        contentType: 'application/json',
        body: JSON.stringify(body),
      });
    });
  }

  return { ctx, page };
}

async function clearReadCache(page) {
  await page.evaluate(() => {
    for (const store of [window.localStorage, window.sessionStorage]) {
      if (!store) continue;
      const toRemove = [];
      for (let i = 0; i < store.length; i += 1) {
        const key = store.key(i);
        if (key && key !== 'praxis:last-seen-release' && key !== 'praxis:pwa-install-dismissed' && key !== 'praxis:account') {
          toRemove.push(key);
        }
      }
      for (const k of toRemove) store.removeItem(k);
    }
  }).catch(() => {});
}

async function waitSettled(page) {
  await page.waitForLoadState('domcontentloaded');
  await page.waitForLoadState('networkidle', { timeout: 6_000 }).catch(() => {});
  await page.waitForTimeout(300);
}

async function runApiFailureSweep(browser, mode) {
  const ownerSession = await createAuthedPage(browser, { password: process.env.PRAXIS_E2E_PASSWORD }, { enableMcp: true });
  const guestSession = await createAuthedPage(browser, {
    username: process.env.PRAXIS_E2E_USER2,
    password: process.env.PRAXIS_E2E_PASSWORD2,
  }, { enableMcp: true });
  const issues = [];
  let failApi = true;

  const installInterceptor = async (page) => {
    await page.route('**/api/**', async (route) => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname.startsWith('/api/auth/')) return route.fallback();
      // Em /conexoes, na pilha sem PRAXIS_MCP=1, devolve resposta válida na recuperação para provar o retry
      if (!failApi && pathname === '/api/oauth/connections') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ endpoint: `${BASE}/mcp`, connections: [] }),
        });
      }
      if (!failApi) return route.continue();
      if (mode === '500') {
        return route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Internal Server Error: SQLITE_ERROR at endpoint /api/boom' }),
        });
      }
      return route.abort('failed');
    });
  };

  await installInterceptor(ownerSession.page);
  await installInterceptor(guestSession.page);

  try {
    for (const routePath of APP_ROUTES) {
      if (FORM_ONLY_ROUTES.has(routePath)) continue;

      const { page } = CLIENT_ERROR_ROUTES.has(routePath) ? guestSession : ownerSession;
      await clearReadCache(page);

      failApi = true;
      await page.goto(routePath);
      await waitSettled(page);

      const main = page.locator('main');
      // React Query faz 1 retentativa (~1s) em 500/rede antes de entrar em isError
      await main
        .locator('[role="alert"], button:has-text("Tentar novamente"), button:has-text("Tentar de novo")')
        .first()
        .waitFor({ state: 'visible', timeout: 5_000 })
        .catch(() => {});
      await waitSettled(page);

      const mainText = ((await main.innerText().catch(() => '')) || '').trim();

      if (mainText.length < 15) {
        issues.push(`[${mode} ${routePath}] tela branca em erro`);
        continue;
      }

      const techMatch = mainText.match(TECHNICAL_TEXT_RE);
      if (techMatch) {
        issues.push(`[${mode} ${routePath}] texto técnico vazou na tela: "${techMatch[0]}"`);
      }
      if (/\b500\b/.test(mainText)) {
        issues.push(`[${mode} ${routePath}] código HTTP 500 vazou na tela`);
      }

      const retryButtons = main.getByRole('button', { name: /Tentar (de novo|novamente)/i });
      const retryCount = await retryButtons.count();
      const alerts = main.locator('[role="alert"]');
      const alertCount = await alerts.count();

      if (alertCount === 0) {
        issues.push(`[${mode} ${routePath}] faltou alerta de erro (role="alert") em português`);
      }
      if (retryCount === 0) {
        issues.push(`[${mode} ${routePath}] faltou botão "Tentar de novo / Tentar novamente"`);
        continue;
      }

      // Recupera a API e testa se clicar nos botões de tentar de novo realmente recupera a tela
      failApi = false;
      for (let step = 0; step < 20; step += 1) {
        const remaining = main.getByRole('button', { name: /Tentar (de novo|novamente)/i });
        if ((await remaining.count()) === 0) break;
        const btn = remaining.first();
        if (!(await btn.isVisible().catch(() => false))) break;
        await btn.click();
        await waitSettled(page);
      }

      const afterRetries = await main.getByRole('button', { name: /Tentar (de novo|novamente)/i }).count();
      if (afterRetries > 0) {
        issues.push(`[${mode} ${routePath}] clicar em "Tentar de novo" não recuperou (${alertCount} alertas -> ainda restam ${afterRetries} botões de retry)`);
      }
    }

    expect(issues, `Falhas na varredura de erro (${mode}):\n${issues.join('\n')}`).toEqual([]);
  } finally {
    await ownerSession.ctx.close();
    await guestSession.ctx.close();
  }
}

test('erro 500 da API mostra mensagem em português sem jargão e "Tentar de novo" recupera em todas as rotas', async ({ browser }) => {
  test.setTimeout(240_000);
  await runApiFailureSweep(browser, '500');
});

test('rede caída mostra mensagem em português sem jargão e "Tentar de novo" recupera em todas as rotas', async ({ browser }) => {
  test.setTimeout(240_000);
  await runApiFailureSweep(browser, 'offline');
});

test('falha de rede na checagem de sessão (/api/auth/me) mostra alerta em português com "Tentar de novo" que recupera', async ({ browser }) => {
  test.setTimeout(60_000);
  const { ctx, page } = await createAuthedPage(browser, { password: process.env.PRAXIS_E2E_PASSWORD });
  try {
    let failMe = true;
    await page.route('**/api/auth/me', (route) => {
      if (failMe) return route.abort('failed');
      return route.continue();
    });

    await page.goto('/habitos');
    const alert = page.locator('[role="alert"]');
    await expect(alert).toBeVisible({ timeout: 15_000 });
    await expect(alert).toContainText('Não foi possível abrir a Praxis');
    const retryBtn = alert.getByRole('button', { name: /Tentar (de novo|novamente)/i });
    await expect(retryBtn).toBeVisible();

    failMe = false;
    await retryBtn.click();
    await expect(page.getByRole('heading', { name: 'Hábitos', level: 1 })).toBeVisible({ timeout: 20_000 });
  } finally {
    await ctx.close();
  }
});

test('conta nova sem dados mostra estado vazio com ação (PraxisEmptyState) em todas as telas de lista/histórico', async ({ browser }) => {
  test.setTimeout(180_000);
  const guestSession = await createAuthedPage(browser, {
    username: process.env.PRAXIS_E2E_USER2,
    password: process.env.PRAXIS_E2E_PASSWORD2,
  }, { enableMcp: true });
  const ownerSession = await createAuthedPage(browser, {
    password: process.env.PRAXIS_E2E_PASSWORD,
  }, { enableMcp: true });

  await guestSession.page.route('**/api/oauth/connections', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ endpoint: `${BASE}/mcp`, connections: [] }),
    }),
  );

  const issues = [];

  try {
    for (const entry of EMPTY_STATE_ROUTES) {
      const { page } = entry.account === 'titular' ? ownerSession : guestSession;
      const targetUrl = `${entry.path}${entry.query || ''}`;
      await page.goto(targetUrl);
      await waitSettled(page);

      const audit = await page.evaluate(() => {
        const main = document.querySelector('main');
        const text = (main?.innerText || '').trim();
        const emptyBoxes = main ? [...main.querySelectorAll('[data-praxis-empty="true"]')] : [];
        const emptyContainers = emptyBoxes.map((box) => {
          const hasAction = Boolean(box.querySelector('button, a[href]'));
          const boxText = (box.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 120);
          return { hasAction, boxText };
        });
        return {
          textLen: text.length,
          emptyCount: emptyBoxes.length,
          emptyContainers,
          preview: text.slice(0, 140).replace(/\s+/g, ' '),
        };
      });

      if (audit.textLen < 15) {
        issues.push(`[vazio ${entry.label} (${targetUrl})] tela branca`);
        continue;
      }
      if (audit.emptyCount === 0) {
        issues.push(`[vazio ${entry.label} (${targetUrl})] não exibiu PraxisEmptyState ([data-praxis-empty="true"]). Texto: "${audit.preview}"`);
        continue;
      }
      const anyWithAction = audit.emptyContainers.some((c) => c.hasAction);
      if (!anyWithAction) {
        issues.push(`[vazio ${entry.label} (${targetUrl})] PraxisEmptyState apareceu mas sem botão/link de ação (${JSON.stringify(audit.emptyContainers)})`);
      }
    }

    expect(issues, `Achados de estado vazio em conta nova:\n${issues.join('\n')}`).toEqual([]);
  } finally {
    await guestSession.ctx.close();
    await ownerSession.ctx.close();
  }
});
