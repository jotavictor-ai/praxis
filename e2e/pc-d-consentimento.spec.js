// Fase D · Unidade 4 · Tela de autorização OAuth/MCP (/conectar-ia/autorizar)
// Fluxo real sem stub no login nem no authorize/decision/token contra a pilha local (360, 390 e 1440).
import { createHash, randomBytes } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';
import { verificarContrasteAA } from './contraste.js';

const LOCAL = process.env.PRAXIS_E2E_LOCAL_STACK === '1';
const BASE = process.env.PRAXIS_E2E_BASE || '';
const PASSWORD = process.env.PRAXIS_E2E_PASSWORD || '';
const USER2 = process.env.PRAXIS_E2E_USER2 || '';
const PASSWORD2 = process.env.PRAXIS_E2E_PASSWORD2 || '';

const VIEWPORTS = [
  { name: '360', viewport: { width: 360, height: 800 }, mobile: true },
  { name: '390', viewport: { width: 390, height: 844 }, mobile: true },
  { name: '1440', viewport: { width: 1440, height: 900 }, mobile: false },
];

test.skip(!LOCAL, 'Usa a pilha local descartável (scripts/e2e-local-stack.mjs).');
test.describe.configure({ mode: 'serial' });

function makePkce() {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

async function openContext(browser, size) {
  const context = await browser.newContext({
    baseURL: BASE,
    viewport: size.viewport,
    isMobile: size.mobile,
    hasTouch: size.mobile,
    deviceScaleFactor: size.mobile ? 2 : 1,
    timezoneId: 'America/Fortaleza',
    locale: 'pt-BR',
  });
  await context.addInitScript(() => localStorage.setItem('praxis:pwa-install-dismissed', '1'));
  await context.addInitScript((id) => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  return context;
}

function trackErrors(page) {
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));
  return { consoleErrors, pageErrors };
}

async function assertNoHorizontalOverflow(page, label) {
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(extra, `${label}: sem overflow horizontal`).toBeLessThanOrEqual(1);
}

async function assertNoInternalScrollbars(page, label) {
  const offenders = await page.evaluate(() => {
    const main = document.querySelector('main');
    if (!main) return ['main ausente'];
    const found = [];
    for (const el of [main, ...main.querySelectorAll('*')]) {
      const style = getComputedStyle(el);
      const oy = style.overflowY;
      const ox = style.overflowX;
      if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 2) {
        found.push(`overflowY=${oy} em ${el.tagName}.${el.className}`);
      }
      if ((ox === 'auto' || ox === 'scroll') && el.scrollWidth > el.clientWidth + 2) {
        found.push(`overflowX=${ox} em ${el.tagName}.${el.className}`);
      }
    }
    return found;
  });
  expect(offenders, `${label}: zero scrollbars internas`).toEqual([]);
}

async function assertZeroTravessao(locator, label) {
  const offenders = await locator.evaluate((root) => {
    const found = [];
    const text = root.innerText || '';
    if (/[\u2014\u2013]/.test(text)) {
      found.push(`texto contém travessão: ${text.match(/.{0,20}[\u2014\u2013].{0,20}/)?.[0]}`);
    }
    return found;
  });
  expect(offenders, `${label}: zero travessão`).toEqual([]);
}

async function assertTouchTargets(locator, label) {
  await expect(async () => {
    const controls = locator.locator('button:visible, a[href]:visible');
    const count = await controls.count();
    expect(count, `${label}: controles presentes`).toBeGreaterThan(0);
    for (let i = 0; i < count; i += 1) {
      const control = controls.nth(i);
      const box = await control.boundingBox();
      const text = ((await control.innerText().catch(() => '')) || (await control.getAttribute('aria-label')) || '').trim();
      expect(box, `${label}: caixa "${text}"`).not.toBeNull();
      expect(box.height, `${label}: altura >= 44px em "${text}"`).toBeGreaterThanOrEqual(44);
      expect(box.width, `${label}: largura >= 44px em "${text}"`).toBeGreaterThanOrEqual(44);
    }
  }).toPass({ timeout: 5_000 });
}

async function registerRealDcrClient(request, { clientName, redirectUri }) {
  const res = await request.post('/api/oauth/register', {
    data: {
      client_name: clientName,
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    },
  });
  expect(res.status(), `DCR ${clientName}: ${await res.text()}`).toBe(201);
  return res.json();
}

async function startRealAuthorize(request, { clientId, redirectUri, state, challenge, scope = 'routine:read routine:write finance:read offline_access' }) {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
    scope,
    resource: `${BASE}/api/mcp`,
  });
  const res = await request.get(`/api/oauth/authorize?${params.toString()}`, {
    maxRedirects: 0,
  });
  expect(res.status(), `GET /api/oauth/authorize: ${await res.text()}`).toBe(302);
  const location = res.headers().location;
  expect(location, 'Location do authorize').toMatch(/\/conectar-ia\/autorizar\?pedido=/);
  return location;
}

async function interceptCallback(page, prefix) {
  const visited = [];
  await page.route((url) => url.toString().startsWith(prefix), async (route) => {
    visited.push(route.request().url());
    await route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html><body><p>Callback recebido</p></body></html>',
    });
  });
  return visited;
}

for (const size of VIEWPORTS) {
  test(`U4 (${size.name}px): fluxo real sem stub (DCR -> /authorize -> login usuário+senha -> consentimento agrupado -> Permitir -> token + MCP)`, async ({ browser }) => {
    const context = await openContext(browser, size);
    const page = await context.newPage();
    const { consoleErrors, pageErrors } = trackErrors(page);

    try {
      const redirectUri = 'http://127.0.0.1:39411/callback';
      const client = await registerRealDcrClient(page.request, {
        clientName: `Muse Teste ${size.name}`,
        redirectUri,
      });
      const pkce = makePkce();
      const state = `st-ok-${size.name}-${Date.now()}`;
      const consentUrl = await startRealAuthorize(page.request, {
        clientId: client.client_id,
        redirectUri,
        state,
        challenge: pkce.challenge,
      });

      const visited = await interceptCallback(page, 'http://127.0.0.1:39411/');

      // 1. Sem sessão, cai na tela de Login na mesma URL
      await page.goto(consentUrl);
      await page.getByLabel('Senha').waitFor({ timeout: 30_000 });
      const expected = new URL(consentUrl, BASE);
      expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(expected.pathname + expected.search);

      consoleErrors.length = 0;

      // 2. Entra com usuário e senha reais da segunda conta (ou titular se USER2 não estiver no modo)
      if (USER2 && PASSWORD2) {
        await page.getByLabel('Usuário').fill(USER2);
        await page.getByLabel('Senha').fill(PASSWORD2);
      } else {
        await page.getByLabel('Senha').fill(PASSWORD);
      }
      await page.getByRole('button', { name: /Entrar/i }).click();

      // 3. Chega automaticamente na tela bonita de autorização (sem stub!)
      const heading = page.getByRole('heading', {
        level: 1,
        name: 'Uma IA não verificada quer acessar sua conta',
      });
      await expect(heading).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('consent-unverified-badge')).toHaveText('Não verificada');
      await expect(page.getByTestId('consent-unverified-notice')).toContainText(`Muse Teste ${size.name}`);
      await expect(page.getByTestId('consent-redirect-destination')).toHaveText(
        'Depois de permitir, você volta para um programa no seu computador.',
      );

      // Permissões agrupadas por área em português claro
      const scopesList = page.getByTestId('consent-scopes-list');
      await expect(scopesList).toContainText('Ver e organizar suas tarefas e hábitos');
      await expect(scopesList).toContainText('Manter a conexão ativa');

      // Botões claros "Permitir" e "Agora não"
      const allowBtn = page.getByRole('button', { name: 'Permitir', exact: true });
      const denyBtn = page.getByRole('button', { name: 'Agora não', exact: true });
      await expect(allowBtn).toBeVisible();
      await expect(denyBtn).toBeVisible();

      // Verificações de layout, acessibilidade, contraste AA e zero scrollbar
      await assertNoHorizontalOverflow(page, `consentimento ${size.name}px`);
      await assertNoInternalScrollbars(page, `consentimento ${size.name}px`);
      await assertTouchTargets(page.getByRole('main'), `consentimento ${size.name}px`);
      await assertZeroTravessao(page.locator('body'), `consentimento ${size.name}px`);
      await verificarContrasteAA(heading, 4.5);
      await verificarContrasteAA(page.getByTestId('consent-unverified-badge'), 4.5);
      await verificarContrasteAA(page.getByTestId('consent-redirect-destination'), 4.5);
      await verificarContrasteAA(page.getByTestId('consent-forbidden-line').locator('p'), 4.5);

      // 4. Permite de verdade -> servidor devolve code real no callback
      await allowBtn.click();
      await expect.poll(() => visited.length, { timeout: 15_000 }).toBe(1);
      const callbackUrl = new URL(visited[0]);
      expect(callbackUrl.searchParams.get('state')).toBe(state);
      const code = callbackUrl.searchParams.get('code');
      expect(code, 'authorization code real').toBeTruthy();

      // 5. Troca o code real por access_token no /api/oauth/token e confirma chamada MCP
      const tokenRes = await page.request.post('/api/oauth/token', {
        form: {
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectUri,
          client_id: client.client_id,
          code_verifier: pkce.verifier,
          resource: `${BASE}/api/mcp`,
        },
      });
      expect(tokenRes.status(), `POST /api/oauth/token: ${await tokenRes.text()}`).toBe(200);
      const tokenBody = await tokenRes.json();
      expect(tokenBody.access_token).toMatch(/^pxa_/);

      const mcpRes = await page.request.post('/api/mcp', {
        headers: {
          authorization: `Bearer ${tokenBody.access_token}`,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        data: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
      });
      expect(mcpRes.status(), `POST /api/mcp: ${await mcpRes.text()}`).toBe(200);
      const mcpJson = await mcpRes.json();
      expect(mcpJson.result.tools.some((t) => t.name === 'praxis.tasks.list')).toBe(true);

      expect(consoleErrors, `sem erros de console (${size.name}px)`).toEqual([]);
      expect(pageErrors, `sem pageerrors (${size.name}px)`).toEqual([]);
    } finally {
      await context.close();
    }
  });
}

test('U4 (390px): clicar em "Agora não" nega o pedido real e volta com error=access_denied', async ({ browser }) => {
  const context = await openContext(browser, VIEWPORTS[1]);
  const page = await context.newPage();
  const { consoleErrors, pageErrors } = trackErrors(page);

  try {
    const loginRes = await page.request.post('/api/auth/login', {
      data: { password: PASSWORD },
    });
    expect(loginRes.ok()).toBe(true);

    const redirectUri = 'http://127.0.0.1:39412/callback';
    const client = await registerRealDcrClient(page.request, {
      clientName: 'IA Negada Real',
      redirectUri,
    });
    const pkce = makePkce();
    const state = `st-deny-${Date.now()}`;
    const consentUrl = await startRealAuthorize(page.request, {
      clientId: client.client_id,
      redirectUri,
      state,
      challenge: pkce.challenge,
    });

    const visited = await interceptCallback(page, 'http://127.0.0.1:39412/');
    await page.goto(consentUrl);
    await expect(page.getByRole('button', { name: 'Agora não', exact: true })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Agora não', exact: true }).click();

    await expect.poll(() => visited.length, { timeout: 15_000 }).toBe(1);
    const callbackUrl = new URL(visited[0]);
    expect(callbackUrl.searchParams.get('error')).toBe('access_denied');
    expect(callbackUrl.searchParams.get('state')).toBe(state);
    expect(callbackUrl.searchParams.get('code')).toBeNull();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  } finally {
    await context.close();
  }
});
