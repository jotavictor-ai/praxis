// Frente E · Prova das telas OAuth/MCP (/conectar-ia/autorizar e cartão Conexões de IA em Configurações)
// Usa a pilha local descartável (scripts/e2e-local-stack.mjs) + e2e/mcp-stubs.js (FROZEN 11.1) em 390 e 1440.
import { mkdir } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';
import { DEFAULT_ENABLED_MODULES, MODULE_CATALOG } from '../src/lib/modules.js';
import { buildDefaultOnboardingModulesMap, buildOnboardingModulesMap } from '../src/lib/onboarding.js';
import { MCP, MCP_ERRORS, enableMcpForUser, stubMcp } from './mcp-stubs.js';
import { verificarContrasteAA } from './contraste.js';

const LOCAL = process.env.PRAXIS_E2E_LOCAL_STACK === '1';
const BASE = process.env.PRAXIS_E2E_BASE || '';
const PASSWORD = process.env.PRAXIS_E2E_PASSWORD || '';
const CAPTURE_DIR = '.agent-context/capturas';
const SHOTS_DIR = '.agent-context/shots';

const PHONE = { name: '390', viewport: { width: 390, height: 844 }, mobile: true };
const DESKTOP = { name: '1440', viewport: { width: 1440, height: 900 }, mobile: false };
const VIEWPORTS = [PHONE, DESKTOP];

const CORE_ONLY_MODULES = Object.fromEntries(
  MODULE_CATALOG.map((mod) => [mod.id, Boolean(mod.core)]),
);

test.skip(!LOCAL, 'Usa a pilha local descartável (scripts/e2e-local-stack.mjs).');
test.describe.configure({ mode: 'serial' });

async function openContext(browser, size, { grantClipboard = false } = {}) {
  const context = await browser.newContext({
    baseURL: BASE,
    viewport: size.viewport,
    isMobile: size.mobile,
    hasTouch: size.mobile,
    deviceScaleFactor: size.mobile ? 2 : 1,
    timezoneId: 'America/Fortaleza',
    locale: 'pt-BR',
  });
  if (grantClipboard) {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  }
  await context.addInitScript(() => localStorage.setItem('praxis:pwa-install-dismissed', '1'));
  await context.addInitScript((id) => localStorage.setItem('praxis:last-seen-release', id), latestRelease.id);
  return context;
}

async function openSignedIn(browser, size, { grantClipboard = false, modulesMap = null } = {}) {
  const context = await openContext(browser, size, { grantClipboard });
  const page = await context.newPage();

  const loginRes = await page.request.post('/api/auth/login', {
    data: { password: PASSWORD },
  });
  expect(loginRes.ok(), 'login de sessão na pilha local').toBe(true);
  const meRes = await page.request.get('/api/auth/me');
  expect(meRes.ok(), 'leitura de /api/auth/me').toBe(true);
  const me = await meRes.json();
  const accountId = String(me?.user?.id || me?.user?.username || '');
  expect(accountId, 'id da conta ativa').toBeTruthy();

  if (modulesMap) {
    await context.addInitScript(
      ({ key, value }) => localStorage.setItem(key, JSON.stringify(value)),
      { key: `praxis:modules:${accountId}`, value: modulesMap },
    );
  }

  return { context, page, accountId };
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
  expect(extra, `${label}: sem rolagem lateral`).toBeLessThanOrEqual(1);
}

async function assertZeroTravessao(locator, label) {
  const offenders = await locator.evaluate((root) => {
    const found = [];
    const text = root.innerText || '';
    if (/[\u2014\u2013]/.test(text)) {
      found.push(`texto visível contém travessão: ${text.match(/.{0,20}[\u2014\u2013].{0,20}/)?.[0]}`);
    }
    const labeled = root.matches?.('[aria-label]')
      ? [root, ...root.querySelectorAll('[aria-label]')]
      : [...root.querySelectorAll('[aria-label]')];
    for (const el of labeled) {
      const value = el.getAttribute('aria-label') || '';
      if (/[\u2014\u2013]/.test(value)) {
        found.push(`aria-label contém travessão: ${value}`);
      }
    }
    return found;
  });
  expect(offenders, `${label}: zero travessão`).toEqual([]);
}

async function assertTouchTargets(locator, label) {
  await expect(async () => {
    const controls = locator.locator('button:visible, a[href]:visible');
    const count = await controls.count();
    expect(count, `${label}: controles interativos presentes`).toBeGreaterThan(0);
    for (let i = 0; i < count; i += 1) {
      const control = controls.nth(i);
      const box = await control.boundingBox();
      const text = ((await control.innerText().catch(() => '')) || (await control.getAttribute('aria-label')) || '').trim();
      expect(box, `${label}: caixa do controle "${text}"`).not.toBeNull();
      expect(box.height, `${label}: altura >= 44px em "${text}"`).toBeGreaterThanOrEqual(44);
      expect(box.width, `${label}: largura >= 44px em "${text}"`).toBeGreaterThanOrEqual(44);
    }
  }).toPass({ timeout: 5_000 });
}

async function saveCapture(page, filename, { fullPage = true } = {}) {
  if (process.env.PRAXIS_MCP_CAPTURAS === '0') return;
  await mkdir(CAPTURE_DIR, { recursive: true });
  await page.screenshot({
    path: `${CAPTURE_DIR}/${filename}`,
    fullPage,
    animations: 'disabled',
  });
}

async function interceptRedirect(page, urlPrefix) {
  const visited = [];
  let releaseNav;
  const holdNav = new Promise((resolve) => {
    releaseNav = resolve;
  });
  await page.route((url) => url.toString().startsWith(urlPrefix), async (route) => {
    visited.push(route.request().url());
    await holdNav;
    await route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html><body><p>Retorno interceptado</p></body></html>',
    });
  });
  return { visited, releaseNav };
}

for (const size of VIEWPORTS) {
  test(`C1 (${size.name}px): sem sessão abre Login na mesma URL, volta à tela de autorização com todos os textos do COPY e Sair volta ao Login`, async ({ browser }) => {
    const context = await openContext(browser, size);
    const page = await context.newPage();
    const { consoleErrors, pageErrors } = trackErrors(page);

    try {
      await stubMcp(page, { getRequest: { status: 200, body: MCP.requestNoScopes } });
      const targetPath = '/conectar-ia/autorizar?pedido=req-login-1';
      await page.goto(targetPath);

      await page.getByLabel('Senha').waitFor({ timeout: 30_000 });
      expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(targetPath);

      // Zera erros esperados do 401 anônimo inicial antes do login.
      consoleErrors.length = 0;

      await page.getByLabel('Senha').fill(PASSWORD);
      await page.getByRole('button', { name: /Entrar/i }).click();

      await expect(page.getByRole('heading', { level: 1, name: 'ChatGPT quer acessar sua conta' })).toBeVisible({ timeout: 30_000 });
      expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(targetPath);
      await expect(page.locator('aside')).toHaveCount(0);
      await expect(page.locator('nav')).toHaveCount(0);

      // Sem logo externo da IA: apenas o selo do Praxis (praxis-logo-112.png), e a inicial num círculo
      const externalImgs = await page.evaluate(() =>
        [...document.querySelectorAll('img')].filter((img) => !img.getAttribute('src')?.includes('praxis-logo')).length,
      );
      expect(externalImgs).toBe(0);
      await expect(page.getByTestId('consent-client-host')).toHaveText('chatgpt.com');
      await expect(page.getByTestId('consent-unverified-badge')).toHaveCount(0);
      await expect(page.getByTestId('consent-unverified-notice')).toHaveCount(0);
      await expect(
        page.getByText('Ela vai agir no seu Praxis em seu nome. Você desconecta quando quiser em Configurações.', { exact: true }),
      ).toBeVisible();
      await expect(page.getByText('Conectando à conta de João Victor. Não é você?', { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Sair', exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { level: 2, name: 'O que ela vai poder fazer' })).toBeVisible();
      await expect(
        page.getByTestId('consent-forbidden-line'),
      ).toHaveText(
        'Ela nunca vai aprovar conteúdo, disparar WhatsApp, confirmar dinheiro, exportar seus dados ou apagar limites de orçamento. Isso continua só com você.',
      );
      await expect(page.getByTestId('consent-redirect-destination')).toHaveText(
        'Depois de permitir, você volta para chatgpt.com.',
      );

      // Destino fica logo abaixo do título e acima da lista de escopos
      const titleBox = await page.getByRole('heading', { level: 1 }).boundingBox();
      const destBox = await page.getByTestId('consent-redirect-destination').boundingBox();
      const scopesBox = await page.getByTestId('consent-scopes-list').boundingBox();
      expect(titleBox && destBox && scopesBox, `caixas visíveis (${size.name}px)`).toBeTruthy();
      expect(destBox.y, `destino abaixo do título (${size.name}px)`).toBeGreaterThan(titleBox.y);
      expect(destBox.y, `destino acima dos escopos (${size.name}px)`).toBeLessThan(scopesBox.y);

      // Sem <form action> externo (proibido pela CSP)
      await expect(page.locator('form[action]')).toHaveCount(0);

      await assertNoHorizontalOverflow(page, `autorizar ${size.name}px`);
      await assertTouchTargets(page.getByRole('main'), `autorizar ${size.name}px`);
      await assertZeroTravessao(page.locator('body'), `autorizar ${size.name}px`);
      await verificarContrasteAA(page.getByRole('heading', { level: 1 }), 4.5);
      await verificarContrasteAA(page.getByTestId('consent-client-host'), 4.5);
      await verificarContrasteAA(page.getByTestId('consent-redirect-destination'), 4.5);
      await verificarContrasteAA(page.getByTestId('consent-forbidden-line').locator('p'), 4.5);

      await saveCapture(page, `autorizar-${size.name}.png`);

      // Foco visível por teclado em botão primário
      await page.getByRole('button', { name: 'Sair', exact: true }).focus();
      await page.keyboard.press('Tab');
      const allowBtn = page.getByRole('button', { name: 'Permitir acesso', exact: true });
      await expect(allowBtn).toBeFocused();
      const focusRing = await allowBtn.evaluate((el) => getComputedStyle(el).boxShadow);
      expect(focusRing, `foco visível em Permitir acesso (${size.name}px)`).not.toBe('none');

      // Sair volta ao Login na mesma URL
      await page.getByRole('button', { name: 'Sair', exact: true }).click();
      await page.getByLabel('Senha').waitFor({ timeout: 30_000 });
      expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(targetPath);

      expect(consoleErrors, `sem erros de console em autorizar (${size.name}px)`).toEqual([]);
      expect(pageErrors, `sem pageerrors em autorizar (${size.name}px)`).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test(`E2 (${size.name}px): IA não verificada (DCR se dizendo ChatGPT com evil.example) mostra título genérico, aviso, selo Não verificada e destino acima dos escopos`, async ({ browser }) => {
    const { context, page } = await openSignedIn(browser, size);
    const { consoleErrors, pageErrors } = trackErrors(page);

    try {
      const nav = await interceptRedirect(page, 'https://evil.example/');
      await stubMcp(page, {
        getRequest: { status: 200, body: MCP.requestUnverifiedSpoof },
        decide: { status: 200, body: MCP.decisionApproveEvil },
      });

      await page.goto('/conectar-ia/autorizar?pedido=req-dcr-spoof');

      const heading = page.getByRole('heading', {
        level: 1,
        name: 'Uma IA não verificada quer acessar sua conta',
      });
      await expect(heading).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('consent-client-host')).toHaveCount(0);

      const badge = page.getByTestId('consent-unverified-badge');
      await expect(badge).toHaveText('Não verificada');

      const notice = page.getByTestId('consent-unverified-notice');
      await expect(notice).toHaveText(
        'Ela se apresenta como ChatGPT, mas o Praxis não confirma quem ela é. Só permita se foi você que pediu essa conexão agora.',
      );

      const destination = page.getByTestId('consent-redirect-destination');
      await expect(destination).toHaveText('Depois de permitir, você volta para evil.example.');

      // Nome declarado "ChatGPT" aparece apenas dentro do aviso (nunca no título, selo, destino ou restante)
      const declaredOutsideNotice = await page.evaluate(() => {
        const noticeEl = document.querySelector('[data-testid="consent-unverified-notice"]');
        const mainEl = document.querySelector('main');
        if (!mainEl) return true;
        const clone = mainEl.cloneNode(true);
        clone.querySelector('[data-testid="consent-unverified-notice"]')?.remove();
        return /chatgpt/i.test(clone.textContent || '') || !noticeEl;
      });
      expect(declaredOutsideNotice, `ChatGPT não pode aparecer fora do aviso (${size.name}px)`).toBe(false);

      // Ordem vertical: título -> aviso -> destino -> lista de escopos
      const titleBox = await heading.boundingBox();
      const noticeBox = await notice.boundingBox();
      const destBox = await destination.boundingBox();
      const scopesBox = await page.getByTestId('consent-scopes-list').boundingBox();
      expect(titleBox && noticeBox && destBox && scopesBox, `caixas visíveis (${size.name}px)`).toBeTruthy();
      expect(noticeBox.y, `aviso abaixo do título (${size.name}px)`).toBeGreaterThan(titleBox.y);
      expect(destBox.y, `destino abaixo do aviso (${size.name}px)`).toBeGreaterThan(noticeBox.y);
      expect(destBox.y, `destino acima dos escopos (${size.name}px)`).toBeLessThan(scopesBox.y);

      await assertNoHorizontalOverflow(page, `nao verificada ${size.name}px`);
      await assertTouchTargets(page.getByRole('main'), `nao verificada ${size.name}px`);
      await assertZeroTravessao(page.locator('body'), `nao verificada ${size.name}px`);
      await verificarContrasteAA(heading, 4.5);
      await verificarContrasteAA(badge, 4.5);
      await verificarContrasteAA(notice.locator('p'), 4.5);
      await verificarContrasteAA(destination, 4.5);

      await saveCapture(page, `autorizar-nao-verificada-${size.name}.png`);

      // Mensagem de fim usa "a sua IA" quando não verificada
      await page.getByRole('button', { name: 'Permitir acesso', exact: true }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Pronto. Voltando para a sua IA.' })).toBeVisible();
      await expect.poll(() => nav.visited.length).toBe(1);
      expect(nav.visited[0]).toBe(MCP.decisionApproveEvil.redirect);

      nav.releaseNav();
      await expect(page.getByText('Retorno interceptado')).toBeVisible();
      expect(consoleErrors, `sem erros de console em não verificada (${size.name}px)`).toEqual([]);
      expect(pageErrors, `sem pageerrors em não verificada (${size.name}px)`).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test(`E2 (${size.name}px): DCR app mostra endereço inteiro e decisão com esquema bloqueado (microsoft-edge:) não navega`, async ({ browser }) => {
    // 1. DCR app mostra com.example.app:/oauth2redirect inteiro acima dos escopos
    {
      const { context, page } = await openSignedIn(browser, size);
      const { consoleErrors, pageErrors } = trackErrors(page);
      try {
        await stubMcp(page, { getRequest: { status: 200, body: MCP.requestApp } });
        await page.goto('/conectar-ia/autorizar?pedido=req-dcr-app');

        const heading = page.getByRole('heading', {
          level: 1,
          name: 'Uma IA não verificada quer acessar sua conta',
        });
        await expect(heading).toBeVisible({ timeout: 30_000 });
        await expect(page.getByTestId('consent-client-host')).toHaveCount(0);
        await expect(page.getByTestId('consent-unverified-badge')).toHaveText('Não verificada');
        await expect(page.getByTestId('consent-unverified-notice')).toContainText('App de exemplo');

        const destination = page.getByTestId('consent-redirect-destination');
        await expect(destination).toHaveText(
          'Depois de permitir, você volta para o app com.example.app:/oauth2redirect.',
        );

        const titleBox = await heading.boundingBox();
        const destBox = await destination.boundingBox();
        const scopesBox = await page.getByTestId('consent-scopes-list').boundingBox();
        expect(destBox.y, `destino app abaixo do título (${size.name}px)`).toBeGreaterThan(titleBox.y);
        expect(destBox.y, `destino app acima dos escopos (${size.name}px)`).toBeLessThan(scopesBox.y);

        await assertNoHorizontalOverflow(page, `autorizar app ${size.name}px`);
        await assertTouchTargets(page.getByRole('main'), `autorizar app ${size.name}px`);
        await assertZeroTravessao(page.locator('body'), `autorizar app ${size.name}px`);
        await verificarContrasteAA(destination, 4.5);

        await saveCapture(page, `autorizar-app-${size.name}.png`);

        expect(consoleErrors, `sem erros de console em app (${size.name}px)`).toEqual([]);
        expect(pageErrors, `sem pageerrors em app (${size.name}px)`).toEqual([]);
      } finally {
        await context.close();
      }
    }

    // 2. Decisão que devolve microsoft-edge:https://evil.example/cb?code=x não navega e mostra falha
    {
      const { context, page } = await openSignedIn(browser, size);
      const { consoleErrors, pageErrors } = trackErrors(page);
      try {
        const navigated = [];
        page.on('framenavigated', (frame) => {
          if (frame === page.mainFrame()) navigated.push(frame.url());
        });

        await stubMcp(page, {
          getRequest: { status: 200, body: MCP.requestUnverifiedSpoof },
          decide: { status: 200, body: MCP.decisionBlockedScheme },
        });

        const targetPath = '/conectar-ia/autorizar?pedido=req-blocked-scheme';
        await page.goto(targetPath);
        await expect(
          page.getByRole('heading', { level: 1, name: 'Uma IA não verificada quer acessar sua conta' }),
        ).toBeVisible({ timeout: 30_000 });
        navigated.length = 0;

        await page.getByRole('button', { name: 'Permitir acesso', exact: true }).click();

        const alert = page.getByRole('alert');
        await expect(alert).toBeVisible();
        await expect(alert).toContainText('Não deu para concluir agora. Tente de novo em instantes.');
        await expect(alert.getByRole('button', { name: 'Tentar de novo', exact: true })).toBeVisible();
        await expect(page.getByRole('heading', { level: 1, name: /Pronto\./ })).toHaveCount(0);
        expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(targetPath);
        expect(navigated, `sem navegação após esquema bloqueado (${size.name}px)`).toEqual([]);

        // Cancelar com esquema bloqueado também não navega e mostra falha
        await page.unroute(/\/api\/oauth\/requests\/[^/]+\/decision$/);
        await page.route(/\/api\/oauth\/requests\/[^/]+\/decision$/, (route) =>
          route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(MCP.decisionBlockedSchemeDeny),
          }),
        );
        await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
        await expect(alert).toBeVisible();
        await expect(alert).toContainText('Não deu para concluir agora. Tente de novo em instantes.');
        await expect(page.getByRole('heading', { level: 1, name: /Conexão cancelada\./ })).toHaveCount(0);
        expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(targetPath);
        expect(navigated, `sem navegação ao cancelar com esquema bloqueado (${size.name}px)`).toEqual([]);

        await assertNoHorizontalOverflow(page, `esquema bloqueado ${size.name}px`);
        await assertTouchTargets(page.getByRole('main'), `esquema bloqueado ${size.name}px`);
        await assertZeroTravessao(page.locator('body'), `esquema bloqueado ${size.name}px`);
        expect(consoleErrors, `sem erros de console em esquema bloqueado (${size.name}px)`).toEqual([]);
        expect(pageErrors, `sem pageerrors em esquema bloqueado (${size.name}px)`).toEqual([]);
      } finally {
        await context.close();
      }
    }
  });
}

test('C1: Permitir acesso envia escopos exatos nos quatro cenários da FROZEN seção 6, mostra Conectando..., Pronto e navega ao redirect', async ({ browser }) => {
  const scenarios = [
    {
      label: 'padrão do catálogo (titular)',
      modulesMap: DEFAULT_ENABLED_MODULES,
      requestBody: MCP.requestNoScopes,
      expectedScopes: [
        'routine:read',
        'routine:write',
        'finance:read',
        'business:read',
        'business:write',
        'crm:read',
        'governance:read',
        'offline_access',
      ],
      verifyInFlight: true,
    },
    {
      label: 'conta nova depois do onboarding (padrão + finanças, não titular)',
      modulesMap: buildOnboardingModulesMap(['foco', 'financas']),
      requestBody: {
        ...MCP.requestNoScopes,
        account: { display_name: 'Ana Paula', is_owner: false },
      },
      expectedScopes: ['routine:read', 'routine:write', 'finance:read', 'offline_access'],
    },
    {
      label: 'conta nova depois do onboarding (padrão sem finanças, não titular)',
      modulesMap: buildDefaultOnboardingModulesMap(),
      requestBody: {
        ...MCP.requestNoScopes,
        account: { display_name: 'Ana Paula', is_owner: false },
      },
      expectedScopes: ['routine:read', 'routine:write', 'offline_access'],
    },
    {
      label: 'só o núcleo (não titular)',
      modulesMap: CORE_ONLY_MODULES,
      requestBody: {
        ...MCP.requestNoScopes,
        account: { display_name: 'Carlos', is_owner: false },
      },
      expectedScopes: ['routine:read', 'routine:write', 'offline_access'],
    },
    {
      label: 'requested_scopes parcial',
      modulesMap: DEFAULT_ENABLED_MODULES,
      requestBody: {
        ...MCP.request,
        requested_scopes: ['offline_access', 'crm:read', 'routine:read'],
      },
      expectedScopes: ['routine:read', 'crm:read', 'offline_access'],
    },
  ];

  for (const scenario of scenarios) {
    const { context, page } = await openSignedIn(browser, PHONE, { modulesMap: scenario.modulesMap });
    const { consoleErrors, pageErrors } = trackErrors(page);
    try {
      const nav = await interceptRedirect(page, 'https://chatgpt.com/');
      let releaseDecide;
      const holdDecide = new Promise((resolve) => {
        releaseDecide = resolve;
      });

      const calls = await stubMcp(page, {
        getRequest: { status: 200, body: scenario.requestBody },
      });

      if (scenario.verifyInFlight) {
        await page.route(/\/api\/oauth\/requests\/[^/]+\/decision$/, async (route) => {
          const req = route.request();
          calls.push({
            key: 'decide',
            method: req.method(),
            url: req.url(),
            headers: req.headers(),
            body: req.postDataJSON(),
          });
          await holdDecide;
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(MCP.decisionApprove),
          });
        });
      }

      await page.goto('/conectar-ia/autorizar?pedido=req-scopes-1');
      await expect(page.getByRole('heading', { level: 1, name: 'ChatGPT quer acessar sua conta' })).toBeVisible();

      const renderedScopes = await page
        .getByTestId('consent-scopes-list')
        .locator('li')
        .evaluateAll((items) => items.map((el) => el.getAttribute('data-scope')));
      expect(renderedScopes, `${scenario.label}: escopos exibidos`).toEqual(scenario.expectedScopes);

      const allowButton = page.getByRole('button', { name: 'Permitir acesso', exact: true });
      const cancelButton = page.getByRole('button', { name: 'Cancelar', exact: true });
      await allowButton.click();

      if (scenario.verifyInFlight) {
        await expect(page.getByRole('button', { name: 'Conectando...' })).toBeDisabled();
        await expect(cancelButton).toBeDisabled();
        releaseDecide();
      }

      await expect(page.getByRole('heading', { level: 1, name: 'Pronto. Voltando para ChatGPT.' })).toBeVisible();
      await expect.poll(() => nav.visited.length).toBe(1);
      expect(nav.visited[0], `${scenario.label}: navegação para redirect`).toBe(MCP.decisionApprove.redirect);

      const decideCall = calls.find((c) => c.key === 'decide');
      expect(decideCall, `${scenario.label}: decide chamado`).toBeTruthy();
      expect(decideCall.method).toBe('POST');
      expect(decideCall.headers['x-praxis-csrf']).toBe(scenario.requestBody.csrf);
      expect(decideCall.body).toEqual({ approve: true, scopes: scenario.expectedScopes });

      nav.releaseNav();
      await expect(page.getByText('Retorno interceptado')).toBeVisible();
      expect(consoleErrors, `${scenario.label}: sem erros de console`).toEqual([]);
      expect(pageErrors, `${scenario.label}: sem pageerrors`).toEqual([]);
    } finally {
      await context.close();
    }
  }
});

test('E2/C1: destino loopback (DCR não verificado), Cancelar e pedido sem acesso possível (interseção vazia)', async ({ browser }) => {
  // 1. Destino loopback DCR (não verificado, client_id_host null) + Cancelar -> mensagem usa "a sua IA"
  {
    const { context, page } = await openSignedIn(browser, PHONE);
    const { consoleErrors, pageErrors } = trackErrors(page);
    try {
      const nav = await interceptRedirect(page, 'http://127.0.0.1:33418/');
      const calls = await stubMcp(page, {
        getRequest: { status: 200, body: MCP.requestLoopback },
        decide: { status: 200, body: MCP.decisionDenyLoopback },
      });
      await page.goto('/conectar-ia/autorizar?pedido=req-loopback-1');
      await expect(
        page.getByRole('heading', { level: 1, name: 'Uma IA não verificada quer acessar sua conta' }),
      ).toBeVisible();
      await expect(page.getByTestId('consent-client-host')).toHaveCount(0);
      await expect(page.getByTestId('consent-unverified-badge')).toHaveText('Não verificada');
      await expect(page.getByTestId('consent-unverified-notice')).toContainText('Cliente local');
      await expect(page.getByTestId('consent-redirect-destination')).toHaveText(
        'Depois de permitir, você volta para um programa no seu computador.',
      );

      await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
      await expect(
        page.getByRole('heading', { level: 1, name: 'Conexão cancelada. Voltando para a sua IA.' }),
      ).toBeVisible();

      await expect.poll(() => nav.visited.length).toBe(1);
      expect(nav.visited[0]).toBe(MCP.decisionDenyLoopback.redirect);
      const decideCall = calls.find((c) => c.key === 'decide');
      expect(decideCall.body).toEqual({ approve: false });
      expect(decideCall.headers['x-praxis-csrf']).toBe(MCP.requestLoopback.csrf);

      nav.releaseNav();
      await expect(page.getByText('Retorno interceptado')).toBeVisible();
      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  }

  // 2. Pedido sem acesso possível (interseção vazia) -> botão nega o pedido
  {
    const { context, page } = await openSignedIn(browser, PHONE, { modulesMap: CORE_ONLY_MODULES });
    const { consoleErrors, pageErrors } = trackErrors(page);
    try {
      const nav = await interceptRedirect(page, 'https://chatgpt.com/');
      const calls = await stubMcp(page, {
        getRequest: {
          status: 200,
          body: {
            ...MCP.request,
            requested_scopes: ['finance:read', 'governance:read'],
            account: { display_name: 'Visitante', is_owner: false },
          },
        },
      });
      await page.goto('/conectar-ia/autorizar?pedido=req-empty-1');
      await expect(
        page.getByRole('heading', { level: 1, name: 'Esta IA pediu acesso a partes do Praxis que você não usa.' }),
      ).toBeVisible();
      await expect(page.getByTestId('consent-client-host')).toHaveText('chatgpt.com');
      await assertNoHorizontalOverflow(page, 'autorizar interseção vazia 390px');
      await assertTouchTargets(page.getByRole('main'), 'autorizar interseção vazia 390px');
      await assertZeroTravessao(page.locator('body'), 'autorizar interseção vazia 390px');

      await page.getByRole('button', { name: 'Voltar para a sua IA', exact: true }).click();
      await expect(
        page.getByRole('heading', { level: 1, name: 'Conexão cancelada. Voltando para ChatGPT.' }),
      ).toBeVisible();
      await expect.poll(() => nav.visited.length).toBe(1);
      expect(nav.visited[0]).toBe(MCP.decisionDeny.redirect);
      expect(calls.find((c) => c.key === 'decide')?.body).toEqual({ approve: false });

      nav.releaseNav();
      await expect(page.getByText('Retorno interceptado')).toBeVisible();
      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  }
});

test('C1: todos os estados de erro do COPY (demo, não liberada, expirado, usado, inexistente e falha ao enviar com retry)', async ({ browser }) => {
  const errorCases = [
    {
      name: 'demo_account',
      override: MCP_ERRORS.demo_account,
      title: 'A conta de exemplo não conecta IA.',
      body: 'Peça seu convite para conectar a IA que você usa na sua própria conta.',
      linkName: 'Pedir convite',
      linkHref: '/pedir-acesso',
    },
    {
      name: 'mcp_not_enabled',
      override: MCP_ERRORS.mcp_not_enabled,
      title: 'A conexão de IA ainda não está aberta para esta conta.',
      linkName: 'Voltar ao Praxis',
      linkHref: '/',
    },
    {
      name: 'request_expired',
      override: MCP_ERRORS.request_expired,
      title: 'Este pedido de conexão expirou.',
      body: 'Volte para a sua IA e tente conectar de novo.',
    },
    {
      name: 'request_used',
      override: MCP_ERRORS.request_used,
      title: 'Este pedido de conexão expirou.',
      body: 'Volte para a sua IA e tente conectar de novo.',
    },
    {
      name: 'request_not_found',
      override: MCP_ERRORS.request_not_found,
      title: 'Não achamos este pedido de conexão.',
      body: 'Volte para a sua IA e tente de novo.',
    },
  ];

  for (const item of errorCases) {
    const { context, page } = await openSignedIn(browser, PHONE);
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    try {
      await stubMcp(page, { getRequest: item.override });
      await page.goto(`/conectar-ia/autorizar?pedido=err-${item.name}`);
      await expect(page.getByRole('heading', { level: 1, name: item.title })).toBeVisible();
      if (item.body) {
        await expect(page.getByText(item.body, { exact: true })).toBeVisible();
      }
      if (item.linkName) {
        const link = page.getByRole('link', { name: item.linkName, exact: true });
        await expect(link).toBeVisible();
        await expect(link).toHaveAttribute('href', item.linkHref);
        await assertTouchTargets(page.getByRole('main'), `autorizar erro ${item.name}`);
      }
      if (item.name === 'demo_account') {
        await saveCapture(page, 'autorizar-erro-demo-390.png');
      }
      await assertNoHorizontalOverflow(page, `autorizar erro ${item.name} 390px`);
      await assertZeroTravessao(page.locator('body'), `autorizar erro ${item.name}`);
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  }

  // Sem ?pedido na URL cai direto em request_not_found sem chamar rede
  {
    const { context, page } = await openSignedIn(browser, PHONE);
    const { consoleErrors, pageErrors } = trackErrors(page);
    try {
      await page.goto('/conectar-ia/autorizar');
      await expect(page.getByRole('heading', { level: 1, name: 'Não achamos este pedido de conexão.' })).toBeVisible();
      await expect(page.getByText('Volte para a sua IA e tente de novo.', { exact: true })).toBeVisible();
      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  }

  // Falha ao enviar (csrf_invalid na 1a tentativa) mostra mensagem do COPY e recupera em Tentar de novo
  {
    const { context, page } = await openSignedIn(browser, PHONE);
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    try {
      const nav = await interceptRedirect(page, 'https://chatgpt.com/');
      await stubMcp(page, { getRequest: { status: 200, body: MCP.request } });
      let attempts = 0;
      await page.route(/\/api\/oauth\/requests\/[^/]+\/decision$/, async (route) => {
        attempts += 1;
        if (attempts === 1) {
          return route.fulfill({
            status: MCP_ERRORS.csrf_invalid.status,
            contentType: 'application/json',
            body: JSON.stringify(MCP_ERRORS.csrf_invalid.body),
          });
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(MCP.decisionApprove),
        });
      });

      await page.goto('/conectar-ia/autorizar?pedido=req-retry-1');
      await page.getByRole('button', { name: 'Permitir acesso', exact: true }).click();

      const alert = page.getByRole('alert');
      await expect(alert).toContainText('Não deu para concluir agora. Tente de novo em instantes.');
      await assertTouchTargets(page.getByRole('main'), 'autorizar falha ao enviar');
      await assertZeroTravessao(page.locator('body'), 'autorizar falha ao enviar');

      await alert.getByRole('button', { name: 'Tentar de novo', exact: true }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Pronto. Voltando para ChatGPT.' })).toBeVisible();
      await expect.poll(() => nav.visited.length).toBe(1);
      expect(attempts).toBe(2);

      nav.releaseNav();
      await expect(page.getByText('Retorno interceptado')).toBeVisible();
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  }
});

for (const size of VIEWPORTS) {
  test(`E3/C2 (${size.name}px): cartão Conexões de IA exibe host, selo Não verificada, copia, tabular-nums e desconecta com confirmação`, async ({ browser }) => {
    const { context, page } = await openSignedIn(browser, size, { grantClipboard: true });
    const { consoleErrors, pageErrors } = trackErrors(page);

    try {
      const calls = await stubMcp(page);
      await page.goto('/configuracoes');

      const section = page.locator('#settings-conexoes-ia');
      await expect(section.getByRole('heading', { name: 'Conexões de IA' })).toBeVisible({ timeout: 30_000 });
      await expect(
        section.getByText('Ligue o ChatGPT, o Claude ou outra IA que use MCP na sua conta. Ela só enxerga o que você permitir.', { exact: true }),
      ).toBeVisible();

      // Endereço e cópia
      const endpointInput = section.getByLabel('Endereço do Praxis para a sua IA');
      await expect(endpointInput).toHaveValue(MCP.connections.endpoint);
      await section.getByRole('button', { name: 'Copiar endereço', exact: true }).click();
      await expect(section.getByTestId('ai-endpoint-copy-status')).toHaveText('Endereço copiado.');
      const copiedText = await page.evaluate(() => navigator.clipboard.readText());
      expect(copiedText).toBe(MCP.connections.endpoint);

      // Passos
      await expect(section.getByRole('heading', { name: 'Como conectar' })).toBeVisible();
      await expect(section.getByText('Na sua IA, adicione um conector MCP personalizado.', { exact: true })).toBeVisible();
      await expect(section.getByText('Cole o endereço acima.', { exact: true })).toBeVisible();
      await expect(section.getByText('Quando ela pedir, entre no Praxis e toque em Permitir acesso.', { exact: true })).toBeVisible();

      // Lista com host, selo Não verificada, data, último uso e "ainda não usou" + tabular-nums
      const list = section.getByTestId('ai-connections-list');
      const chatgptRow = list.locator('li[data-client-id="https://chatgpt.com/.well-known/oauth-client.json"]');
      const claudeRow = list.locator('li[data-client-id="https://claude.ai/.well-known/oauth-client.json"]');
      const evilRow = list.locator('li[data-client-id="dcr_stub_evil_1"]');

      await expect(chatgptRow).toContainText(
        /ChatGPT\s*·\s*chatgpt\.com\s*·\s*conectada em \d{2}\/\d{2}\/\d{4}\s*·\s*último uso há \d+ h/,
      );
      await expect(chatgptRow.getByTestId('connection-host')).toHaveText('chatgpt.com');
      await expect(chatgptRow.getByTestId('connection-unverified-badge')).toHaveCount(0);

      await expect(claudeRow).toContainText(
        /Claude\s*·\s*claude\.ai\s*·\s*conectada em \d{2}\/\d{2}\/\d{4}\s*·\s*ainda não usou/,
      );
      await expect(claudeRow.getByTestId('connection-host')).toHaveText('claude.ai');
      await expect(claudeRow.getByTestId('connection-unverified-badge')).toHaveCount(0);

      await expect(evilRow).toContainText(
        /ChatGPT\s+Não verificada\s*·\s*evil\.example\s*·\s*conectada em \d{2}\/\d{2}\/\d{4}\s*·\s*último uso há \d+ h/,
      );
      await expect(evilRow.getByTestId('connection-unverified-badge')).toHaveText('Não verificada');
      await expect(evilRow.getByTestId('connection-host')).toHaveText('evil.example');

      const tabularValues = await list.locator('time').evaluateAll((nodes) =>
        nodes.map((el) => getComputedStyle(el).fontVariantNumeric),
      );
      expect(tabularValues.length).toBeGreaterThanOrEqual(5);
      for (const value of tabularValues) {
        expect(value).toContain('tabular-nums');
      }

      await assertNoHorizontalOverflow(page, `conexoes ${size.name}px`);
      await assertTouchTargets(section, `conexoes ${size.name}px`);
      await assertZeroTravessao(section, `conexoes ${size.name}px`);
      await verificarContrasteAA(section.getByRole('heading', { name: 'Conexões de IA' }), 4.5);
      await verificarContrasteAA(section.getByText('Endereço copiado.'), 4.5);
      await verificarContrasteAA(evilRow.getByTestId('connection-unverified-badge'), 4.5);
      await verificarContrasteAA(evilRow.getByTestId('connection-host'), 4.5);
      await verificarContrasteAA(chatgptRow.getByRole('button', { name: 'Desconectar' }), 4.5);

      await section.scrollIntoViewIfNeeded();
      if (size.name === '390') {
        if (process.env.PRAXIS_MCP_CAPTURAS !== '0') {
          await mkdir(CAPTURE_DIR, { recursive: true });
          await section.screenshot({
            path: `${CAPTURE_DIR}/conexoes-390.png`,
            animations: 'disabled',
          });
        }
      } else {
        await saveCapture(page, `conexoes-${size.name}.png`, { fullPage: false });
      }

      // Cancelar no diálogo não chama DELETE
      await chatgptRow.getByRole('button', { name: 'Desconectar', exact: true }).click();
      const dialog = page.getByRole('alertdialog');
      await expect(dialog).toContainText('Desconectar ChatGPT?');
      await expect(dialog).toContainText('Ela perde o acesso na hora.');
      await assertTouchTargets(dialog, `dialog desconectar ${size.name}px`);
      await assertZeroTravessao(dialog, `dialog desconectar ${size.name}px`);
      if (size.name === '390') {
        await saveCapture(page, 'conexoes-confirmar-390.png', { fullPage: false });
      }
      await dialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      expect(calls.filter((c) => c.key === 'disconnect')).toHaveLength(0);

      // Confirmar Desconectar chama DELETE, some da lista e exibe aviso
      await chatgptRow.getByRole('button', { name: 'Desconectar', exact: true }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Desconectar', exact: true }).click();

      await expect.poll(() => calls.filter((c) => c.key === 'disconnect').length).toBe(1);
      const deleteCall = calls.find((c) => c.key === 'disconnect');
      expect(deleteCall.method).toBe('DELETE');
      expect(deleteCall.url).toContain(encodeURIComponent(MCP.connections.connections[0].client_id));

      await expect(section.getByTestId('ai-disconnect-status')).toHaveText('ChatGPT desconectada.');
      await expect(chatgptRow).toHaveCount(0);
      await expect(claudeRow).toBeVisible();
      await expect(evilRow).toBeVisible();

      // Desconectar a não verificada (evil.example) e depois Claude mostra o estado vazio
      await evilRow.getByRole('button', { name: 'Desconectar', exact: true }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Desconectar', exact: true }).click();
      await expect(evilRow).toHaveCount(0);

      await claudeRow.getByRole('button', { name: 'Desconectar', exact: true }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Desconectar', exact: true }).click();
      await expect(section.getByTestId('ai-disconnect-status')).toHaveText('Claude desconectada.');
      await expect(section.getByTestId('ai-connections-empty')).toHaveText('Nenhuma IA conectada ainda.');

      expect(consoleErrors, `sem erros de console em Conexões de IA (${size.name}px)`).toEqual([]);
      expect(pageErrors, `sem pageerrors em Conexões de IA (${size.name}px)`).toEqual([]);
    } finally {
      await context.close();
    }
  });
}

test('E3/C2: conexão sem host omite o domínio, plano B de cópia, estado vazio, erro com Tentar de novo e ocultação em 404 e 403', async ({ browser }) => {
  // 0. Conexão não verificada sem host omite "· {host}" e mantém o selo Não verificada
  {
    const { context, page } = await openSignedIn(browser, PHONE);
    const { consoleErrors, pageErrors } = trackErrors(page);
    try {
      await stubMcp(page, { listConnections: { status: 200, body: MCP.connectionsWithoutHost } });
      await page.goto('/configuracoes');

      const section = page.locator('#settings-conexoes-ia');
      const row = section.locator('li[data-client-id="dcr_stub_loopback_1"]');
      await expect(row).toBeVisible({ timeout: 30_000 });
      await expect(row.getByTestId('connection-unverified-badge')).toHaveText('Não verificada');
      await expect(row.getByTestId('connection-host')).toHaveCount(0);
      await expect(row).toContainText(
        /Cliente local\s+Não verificada\s*·\s*conectada em \d{2}\/\d{2}\/\d{4}\s*·\s*ainda não usou/,
      );
      await assertNoHorizontalOverflow(page, 'conexoes sem host 390px');
      await assertZeroTravessao(section, 'conexoes sem host 390px');
      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  }

  // 1. Plano B de cópia (sem navigator.clipboard.writeText) seleciona o endereço no campo
  {
    const { context, page } = await openSignedIn(browser, PHONE);
    const { consoleErrors, pageErrors } = trackErrors(page);
    try {
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: { writeText: () => Promise.reject(new Error('blocked')) },
        });
      });
      await stubMcp(page, { listConnections: { status: 200, body: MCP.connectionsEmpty } });
      await page.goto('/configuracoes');

      const section = page.locator('#settings-conexoes-ia');
      await expect(section.getByTestId('ai-connections-empty')).toHaveText('Nenhuma IA conectada ainda.');
      await section.getByRole('button', { name: 'Copiar endereço', exact: true }).click();

      const selection = await page.evaluate(() => {
        const input = document.getElementById('ai-connections-endpoint');
        return {
          focused: document.activeElement === input,
          selected: input ? input.value.slice(input.selectionStart, input.selectionEnd) : '',
        };
      });
      expect(selection.focused).toBe(true);
      expect(selection.selected).toBe(MCP.connectionsEmpty.endpoint);
      await assertZeroTravessao(section, 'conexoes vazio 390px');
      if (process.env.PRAXIS_MCP_CAPTURAS !== '0') {
        await mkdir(CAPTURE_DIR, { recursive: true });
        await section.screenshot({
          path: `${CAPTURE_DIR}/conexoes-vazio-390.png`,
          animations: 'disabled',
        });
      }
      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  }

  // 2. Erro ao carregar (500) mostra mensagem do COPY e recupera em Tentar de novo
  {
    const { context, page } = await openSignedIn(browser, PHONE);
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    try {
      await enableMcpForUser(page);
      let attempt = 0;
      await page.route(/\/api\/oauth\/connections$/, async (route) => {
        attempt += 1;
        if (attempt === 1) {
          return route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'Erro interno' }),
          });
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(MCP.connectionsEmpty),
        });
      });

      await page.goto('/configuracoes');
      const section = page.locator('#settings-conexoes-ia');
      const alert = section.getByRole('alert');
      await expect(alert).toContainText('Não deu para carregar suas conexões.');
      await assertTouchTargets(section, 'conexoes erro 390px');
      await assertZeroTravessao(section, 'conexoes erro 390px');

      await alert.getByRole('button', { name: 'Tentar de novo', exact: true }).click();
      await expect(section.getByTestId('ai-connections-empty')).toHaveText('Nenhuma IA conectada ainda.');
      expect(attempt).toBe(2);
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  }

  // 3. Oculta o cartão em 404 (PRAXIS_MCP desligado), 403 demo_account e 403 mcp_not_enabled
  const hiddenCases = [
    { name: '404 desligado', override: { status: 404, body: { error: 'not_found' } } },
    { name: '403 demo_account', override: MCP_ERRORS.demo_account },
    { name: '403 mcp_not_enabled', override: MCP_ERRORS.mcp_not_enabled },
  ];

  for (const hiddenCase of hiddenCases) {
    const { context, page } = await openSignedIn(browser, PHONE);
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    try {
      const calls = await stubMcp(page, { listConnections: hiddenCase.override });
      await page.goto('/configuracoes');
      await expect(page.getByRole('heading', { level: 1, name: 'Configurações' })).toBeVisible();
      await expect.poll(() => calls.some((c) => c.key === 'listConnections')).toBe(true);
      await expect(page.locator('#settings-conexoes-ia')).toHaveCount(0);
      await expect(page.getByText('Conexões de IA')).toHaveCount(0);
      expect(pageErrors, `${hiddenCase.name}: sem pageerrors`).toEqual([]);
    } finally {
      await context.close();
    }
  }
});

for (const size of VIEWPORTS) {
  test(`G1 (${size.name}px): Configurações mostra destino de app, loopback e omite separador quando destination é null`, async ({ browser }) => {
    const { context, page } = await openSignedIn(browser, size);
    const { consoleErrors, pageErrors } = trackErrors(page);

    try {
      await stubMcp(page, {
        listConnections: { status: 200, body: MCP.connectionsWithDestinations },
      });
      await page.goto('/configuracoes');

      const section = page.locator('#settings-conexoes-ia');
      const list = section.getByTestId('ai-connections-list');
      await expect(list).toBeVisible({ timeout: 30_000 });

      const appRow = list.locator('li[data-client-id="dcr_stub_app_dest_1"]');
      const loopbackRow = list.locator('li[data-client-id="dcr_stub_loopback_dest_1"]');
      const nullRow = list.locator('li[data-client-id="dcr_stub_null_dest_1"]');

      await expect(appRow.getByTestId('connection-unverified-badge')).toHaveText('Não verificada');
      await expect(appRow.getByTestId('connection-host')).toHaveCount(0);
      await expect(appRow.getByTestId('connection-destination')).toHaveText(
        'app com.example.app:/oauth2redirect',
      );
      await expect(appRow).toContainText(
        /Cursor\s+Não verificada\s*·\s*app com\.example\.app:\/oauth2redirect\s*·\s*conectada em \d{2}\/\d{2}\/\d{4}\s*·\s*ainda não usou/,
      );

      await expect(loopbackRow.getByTestId('connection-unverified-badge')).toHaveText('Não verificada');
      await expect(loopbackRow.getByTestId('connection-host')).toHaveCount(0);
      await expect(loopbackRow.getByTestId('connection-destination')).toHaveText(
        'um programa no seu computador',
      );
      await expect(loopbackRow).toContainText(
        /Cliente local\s+Não verificada\s*·\s*um programa no seu computador\s*·\s*conectada em \d{2}\/\d{2}\/\d{4}\s*·\s*último uso há \d+ h/,
      );

      await expect(nullRow.getByTestId('connection-unverified-badge')).toHaveText('Não verificada');
      await expect(nullRow.getByTestId('connection-host')).toHaveCount(0);
      await expect(nullRow.getByTestId('connection-destination')).toHaveCount(0);
      const nullRowText = await nullRow.innerText();
      expect(nullRowText, `sem separador duplo (${size.name}px)`).not.toMatch(/·\s*·/);
      await expect(nullRow).toContainText(
        /Conector legado\s+Não verificada\s*·\s*conectada em \d{2}\/\d{2}\/\d{4}\s*·\s*ainda não usou/,
      );

      await assertNoHorizontalOverflow(page, `conexoes destinos ${size.name}px`);
      await assertTouchTargets(section, `conexoes destinos ${size.name}px`);
      await assertZeroTravessao(section, `conexoes destinos ${size.name}px`);
      await verificarContrasteAA(appRow.getByTestId('connection-destination'), 4.5);
      await verificarContrasteAA(loopbackRow.getByTestId('connection-destination'), 4.5);

      if (process.env.PRAXIS_MCP_CAPTURAS !== '0') {
        await mkdir(SHOTS_DIR, { recursive: true });
        if (size.name === '390') {
          const box = await section.boundingBox();
          const tallHeight = Math.max(size.viewport.height, Math.ceil((box?.height || 1000) + 180));
          await page.setViewportSize({ width: size.viewport.width, height: tallHeight });
          await section.evaluate((el) => {
            const top = el.getBoundingClientRect().top + window.scrollY;
            window.scrollTo(0, Math.max(0, top - 80));
          });
        } else {
          await section.scrollIntoViewIfNeeded();
        }
        await section.screenshot({
          path: `${SHOTS_DIR}/conexoes-destinos-${size.name}.png`,
          animations: 'disabled',
        });
        if (size.name === '390') {
          await page.setViewportSize(size.viewport);
        }
      }

      expect(consoleErrors, `sem erros de console em destinos (${size.name}px)`).toEqual([]);
      expect(pageErrors, `sem pageerrors em destinos (${size.name}px)`).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test(`G2 (${size.name}px): app com query longa quebra em linhas dentro do cartão sem rolagem lateral e recusa x- e vnd.`, async ({ browser }) => {
    const { context, page } = await openSignedIn(browser, size);
    const { consoleErrors, pageErrors } = trackErrors(page);

    try {
      const navigated = [];
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) navigated.push(frame.url());
      });

      await stubMcp(page, {
        getRequest: { status: 200, body: MCP.requestAppLongQuery },
        decide: { status: 200, body: MCP.decisionBlockedXScheme },
      });

      const targetPath = '/conectar-ia/autorizar?pedido=req-dcr-app-long';
      await page.goto(targetPath);

      const heading = page.getByRole('heading', {
        level: 1,
        name: 'Uma IA não verificada quer acessar sua conta',
      });
      await expect(heading).toBeVisible({ timeout: 30_000 });

      const longDisplay = MCP.requestAppLongQuery.redirect.display;
      const expectedText = `Depois de permitir, você volta para o app ${longDisplay}.`;
      const destination = page.getByTestId('consent-redirect-destination');
      await expect(destination).toBeVisible();
      await expect(destination).toHaveText(expectedText);

      // Medição exata de rolagem lateral (body, documentElement e cartão) e confinamento do destino
      const layout = await page.evaluate(() => {
        const card = document.querySelector('main > div');
        const dest = document.querySelector('[data-testid="consent-redirect-destination"]');
        const cardRect = card ? card.getBoundingClientRect() : null;
        const destRect = dest ? dest.getBoundingClientRect() : null;
        const destStyle = dest ? getComputedStyle(dest) : null;
        return {
          bodyScrollWidth: document.body.scrollWidth,
          bodyClientWidth: document.body.clientWidth,
          docScrollWidth: document.documentElement.scrollWidth,
          docClientWidth: document.documentElement.clientWidth,
          cardScrollWidth: card ? card.scrollWidth : -1,
          cardClientWidth: card ? card.clientWidth : -2,
          destScrollWidth: dest ? dest.scrollWidth : -1,
          destClientWidth: dest ? dest.clientWidth : -2,
          destInsideCard: Boolean(
            cardRect && destRect
            && destRect.left >= cardRect.left - 0.5
            && destRect.right <= cardRect.right + 0.5,
          ),
          destHeight: destRect ? destRect.height : 0,
          overflowWrap: destStyle ? destStyle.overflowWrap : '',
        };
      });

      expect(layout.bodyScrollWidth, `body sem rolagem lateral (${size.name}px)`).toBe(layout.bodyClientWidth);
      expect(layout.docScrollWidth, `documentElement sem rolagem lateral (${size.name}px)`).toBe(layout.docClientWidth);
      expect(layout.cardScrollWidth, `cartão sem rolagem lateral (${size.name}px)`).toBe(layout.cardClientWidth);
      expect(layout.destScrollWidth, `destino sem estourar largura (${size.name}px)`).toBeLessThanOrEqual(layout.destClientWidth);
      expect(layout.destInsideCard, `destino dentro dos limites do cartão (${size.name}px)`).toBe(true);
      expect(layout.overflowWrap, `overflow-wrap: anywhere aplicado (${size.name}px)`).toBe('anywhere');
      if (size.name === '390') {
        // Query longa em 390px quebra em múltiplas linhas (mais alto que uma linha simples)
        expect(layout.destHeight, 'destino quebrou em múltiplas linhas em 390px').toBeGreaterThan(56);
      }

      await assertNoHorizontalOverflow(page, `autorizar app query longa ${size.name}px`);
      await assertTouchTargets(page.getByRole('main'), `autorizar app query longa ${size.name}px`);
      await assertZeroTravessao(page.locator('body'), `autorizar app query longa ${size.name}px`);
      await verificarContrasteAA(destination, 4.5);

      if (process.env.PRAXIS_MCP_CAPTURAS !== '0') {
        await mkdir(SHOTS_DIR, { recursive: true });
        await page.screenshot({
          path: `${SHOTS_DIR}/autorizar-app-query-longa-${size.name}.png`,
          fullPage: true,
          animations: 'disabled',
        });
      }

      // Esquemas x- e vnd. recusados na tela: não navegam e mostram erro do COPY
      navigated.length = 0;
      await page.getByRole('button', { name: 'Permitir acesso', exact: true }).click();
      const alert = page.getByRole('alert');
      await expect(alert).toBeVisible();
      await expect(alert).toContainText('Não deu para concluir agora. Tente de novo em instantes.');
      expect(navigated, `sem navegação para x- (${size.name}px)`).toEqual([]);
      expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(targetPath);

      await page.unroute(/\/api\/oauth\/requests\/[^/]+\/decision$/);
      await page.route(/\/api\/oauth\/requests\/[^/]+\/decision$/, (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(MCP.decisionBlockedVndScheme),
        }),
      );
      await page.getByRole('button', { name: 'Permitir acesso', exact: true }).click();
      await expect(alert).toBeVisible();
      await expect(alert).toContainText('Não deu para concluir agora. Tente de novo em instantes.');
      expect(navigated, `sem navegação para vnd. (${size.name}px)`).toEqual([]);
      expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(targetPath);

      expect(consoleErrors, `sem erros de console em G2 (${size.name}px)`).toEqual([]);
      expect(pageErrors, `sem pageerrors em G2 (${size.name}px)`).toEqual([]);
    } finally {
      await context.close();
    }
  });
}
