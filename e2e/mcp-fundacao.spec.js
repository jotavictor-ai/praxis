// Fundação MCP por pessoa: valida a rota própria /conectar-ia/autorizar (login na mesma URL e volta
// sem menu/onboarding), o repasse /.well-known/ na pilha local e Configurações sem erro de console.
import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

const LOCAL = process.env.PRAXIS_E2E_LOCAL_STACK === '1';
const BASE = process.env.PRAXIS_E2E_BASE || '';
const PASSWORD = process.env.PRAXIS_E2E_PASSWORD || '';

const VIEWPORTS = [
  { name: '390', viewport: { width: 390, height: 844 }, mobile: true },
  { name: '1440', viewport: { width: 1440, height: 900 }, mobile: false },
];

test.skip(!LOCAL, 'Usa a pilha local descartável (scripts/e2e-local-stack.mjs).');
test.describe.configure({ mode: 'serial' });

async function openContext(browser, size) {
  const context = await browser.newContext({
    baseURL: BASE,
    viewport: size.viewport,
    isMobile: size.mobile,
    hasTouch: size.mobile,
    deviceScaleFactor: 1,
    timezoneId: 'America/Fortaleza',
    locale: 'pt-BR',
  });
  await context.addInitScript(() => localStorage.setItem('praxis:pwa-install-dismissed', '1'));
  await context.addInitScript((id) => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  return context;
}

for (const size of VIEWPORTS) {
  test(`Fundação MCP (${size.name}px): /conectar-ia/autorizar pede login na mesma URL, volta à tela de autorização sem menu e Configurações abre limpa`, async ({ browser }) => {
    const context = await openContext(browser, size);
    const page = await context.newPage();
    const consoleErrors = [];
    const oauthConnectionCalls = [];
    page.on('request', (request) => { if (new URL(request.url()).pathname === '/api/oauth/connections') oauthConnectionCalls.push(request.url()); });
    const pageErrors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    try {
      // 1. Pilha local repassa /.well-known/ para a API (404 JSON com PRAXIS_MCP desligada, nunca HTML do SPA)
      const wkAuth = await page.request.get('/.well-known/oauth-authorization-server');
      expect(wkAuth.status()).toBe(404);
      expect(await wkAuth.json()).toEqual({ error: 'not_found' });

      const wkRes = await page.request.get('/.well-known/oauth-protected-resource/api/mcp');
      expect(wkRes.status()).toBe(404);
      expect(await wkRes.json()).toEqual({ error: 'not_found' });

      // 2. Sem sessão, /conectar-ia/autorizar?pedido=x mostra o Login na mesma URL
      const targetPath = '/conectar-ia/autorizar?pedido=x';
      await page.goto(targetPath);
      await page.getByLabel('Senha').waitFor({ timeout: 30_000 });
      expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(targetPath);

      // 3. Depois de entrar, a URL continua a mesma e a tela de autorização aparece fora da casca (sem menu).
      // Com PRAXIS_MCP desligada o pedido não existe: a tela mostra o estado de pedido não encontrado.
      await page.getByLabel('Senha').fill(PASSWORD);
      await page.getByRole('button', { name: /Entrar/i }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Não achamos este pedido de conexão.' })).toBeVisible({ timeout: 30_000 });
      expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(targetPath);
      await expect(page.locator('aside')).toHaveCount(0);
      await expect(page.locator('nav')).toHaveCount(0);
      const consentOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(consentOverflow, `autorizar ${size.name}px sem overflow`).toBeLessThanOrEqual(1);

      // 4. Configurações abre sem erro de console nem mudança visível
      // (a checagem anônima inicial de /api/auth/me gera 401 esperado antes do login)
      consoleErrors.length = 0;
      await page.goto('/configuracoes');
      await expect(page.getByRole('heading', { level: 1, name: 'Configurações' })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('hero-value')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole('main').getByRole('button', { name: 'Sair da conta' })).toBeVisible();
      await page.waitForLoadState('networkidle');
      // Chave desligada (Fase 5, FROZEN 5.2): o cartão vira resumo "Em breve" com link para /conexoes,
      // e continua sem chamar /api/oauth/connections.
      const connectionsCard = page.locator('#settings-conexoes-ia');
      await expect(connectionsCard.getByRole('heading', { name: 'Conexões de IA' })).toBeVisible();
      await expect(connectionsCard.getByText('Em breve', { exact: true })).toBeVisible();
      expect(oauthConnectionCalls, 'sem chamada a /api/oauth/connections com a chave desligada').toEqual([]);
      const settingsOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(settingsOverflow, `configuracoes ${size.name}px sem overflow`).toBeLessThanOrEqual(1);

      expect(consoleErrors, `erros de console em Configurações (${size.name}px)`).toEqual([]);
      expect(pageErrors, `erros de página (${size.name}px)`).toEqual([]);
    } finally {
      await context.close();
    }
  });
}
