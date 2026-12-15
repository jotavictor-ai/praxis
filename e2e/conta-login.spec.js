// @ts-check
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { CONTA, errorBody, stubConta } from './conta-stubs.js';

const BASE = process.env.PRAXIS_E2E_BASE || '';
test.skip(!BASE || /dopraxis\.(vercel\.app|app)|onepraxis\.app/i.test(BASE), 'Defina PRAXIS_E2E_BASE local (nunca produção).');

function makeEmulatorJwt(email = 'maria@exemplo.com', emailVerified = true) {
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  return `${b64({ alg: 'none', typ: 'JWT' })}.${b64({
    aud: 'demo-praxis-auth',
    iss: 'https://securetoken.google.com/demo-praxis-auth',
    sub: 'uid-stub-maria',
    user_id: 'uid-stub-maria',
    email,
    email_verified: emailVerified,
    iat: now,
    exp: now + 3600,
    auth_time: now,
    firebase: { sign_in_provider: 'password' },
  })}.`;
}

async function stubEmulator(page, { email = 'maria@exemplo.com', emailVerified = true } = {}) {
  const emulatorCalls = [];
  const token = makeEmulatorJwt(email, emailVerified);
  await page.route('http://127.0.0.1:9099/**', async (route) => {
    const url = route.request().url();
    emulatorCalls.push({ method: route.request().method(), url });
    if (url.includes('accounts:signInWithPassword')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          kind: 'identitytoolkit#VerifyPasswordResponse',
          localId: 'uid-stub-maria',
          email,
          displayName: 'Maria Souza',
          idToken: token,
          registered: true,
          refreshToken: 'stub-refresh-1',
          expiresIn: '3600',
        }),
      });
    }
    if (url.includes('accounts:lookup')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          kind: 'identitytoolkit#GetAccountInfoResponse',
          users: [{ localId: 'uid-stub-maria', email, emailVerified }],
        }),
      });
    }
    if (url.includes('accounts:sendOobCode')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ kind: 'identitytoolkit#GetOobConfirmationCodeResponse', email }),
      });
    }
    if (url.includes('securetoken.googleapis.com/v1/token')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          access_token: token,
          expires_in: '3600',
          token_type: 'Bearer',
          refresh_token: 'stub-refresh-1',
          id_token: token,
          user_id: 'uid-stub-maria',
          project_id: 'demo-praxis-auth',
        }),
      });
    }
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>Emulator</body></html>' });
  });
  return { emulatorCalls, token };
}

async function stubAppBackground(page) {
  await page.route('**/api/**', async (route) => {
    const url = route.request().url();
    if (url.includes('/api/auth/')) return route.fallback();
    if (url.includes('/api/gamification')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ level: 1, level_name: 'Início', xp_total: 0, next_level_xp: 100, progress_pct: 0, unlocked_achievements: [] }),
      });
    }
    if (url.includes('/api/insights/day-streak')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ current: 0, best: 0, milestones: [3, 7, 14, 30], next_milestone: 3, today_closed: false, today_left: 0 }),
      });
    }
    if (url.includes('/api/captures/pending-count')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ count: 0 }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
  });
}

async function expectNoOverflow(page, label) {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(dims.scrollWidth, `${label}: sem rolagem lateral`).toBe(dims.clientWidth);
}

for (const vp of [
  { name: '390', width: 390, height: 844 },
  { name: '1440', width: 1440, height: 900 },
]) {
  test(`Login em ${vp.name}: Google, e-mail, usuário/senha preservado, links legais e sem overflow`, async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));

    await page.setViewportSize({ width: vp.width, height: vp.height });
    await stubAppBackground(page);
    await stubConta(page, {
      config: { status: 200, body: CONTA.configOn },
      me: { status: 401, body: errorBody('auth_required', 'Sessão necessária') },
    });

    await page.goto('/entrar');
    await expect(page.getByRole('heading', { name: 'Entrar', level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continuar com Google' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Entrar com e-mail' })).toBeVisible();
    // Login atual por usuário e senha continua visível sem precisar de cliques extras.
    await expect(page.getByLabel('Usuário')).toBeVisible();
    await expect(page.getByLabel('Senha')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Entrar no Praxis' })).toBeVisible();

    await expect(page.getByRole('link', { name: 'Termos de uso' })).toHaveAttribute('href', '/termos');
    await expect(page.getByRole('link', { name: 'Privacidade' })).toHaveAttribute('href', '/privacidade');

    await expectNoOverflow(page, `/entrar ${vp.name}`);
    mkdirSync('.agent-context/prints', { recursive: true });
    await page.screenshot({ path: `.agent-context/prints/conta-login-${vp.name}.png`, fullPage: true });

    if (vp.width === 390) {
      await page.setViewportSize({ width: 360, height: 800 });
      await expectNoOverflow(page, '/entrar 360');
    }

    expect(pageErrors).toEqual([]);
  });
}

test('Login com config.firebase null esconde botões Google e e-mail e preserva usuário e senha', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubConta(page, {
    config: { status: 200, body: CONTA.configOff },
    me: { status: 401, body: errorBody('auth_required', 'Sessão necessária') },
  });

  await page.goto('/entrar');
  await expect(page.getByRole('heading', { name: 'Entrar', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continuar com Google' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Entrar com e-mail' })).toHaveCount(0);
  await expect(page.getByLabel('Usuário')).toBeVisible();
  await expect(page.getByLabel('Senha')).toBeVisible();
  await expectNoOverflow(page, '/entrar configOff 390');
});

test('Login: popup Google abre e fechamento mostra erro em português', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubEmulator(page);
  await stubConta(page, {
    config: { status: 200, body: CONTA.configOn },
    me: { status: 401, body: errorBody('auth_required', 'Sessão necessária') },
  });

  await page.goto('/entrar');
  const popupPromise = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Continuar com Google' }).click();
  const popup = await popupPromise;
  await popup.close();

  await expect(page.getByRole('alert')).toContainText('A janela de login foi fechada antes de concluir.');
});

test('Login por e-mail envia id_token a /api/auth/firebase e trata todos os códigos de erro da seção 8', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });

  const errorCases = [
    {
      status: 404,
      code: 'identity_not_linked',
      expected: 'Essa conta Google ainda não tem uma Praxis. Se você recebeu convite, abra o link do convite.',
    },
    {
      status: 403,
      code: 'email_unverified',
      expected: 'Seu e-mail ainda não foi confirmado.',
      checkResend: true,
    },
    {
      status: 403,
      code: 'signup_closed',
      expected: 'Novas contas estão fechadas no momento.',
    },
    {
      status: 503,
      code: 'firebase_disabled',
      expected: 'Essa forma de entrada não está ativa agora.',
    },
    {
      status: 429,
      code: 'rate_limited',
      expected: 'Muitas tentativas seguidas.',
    },
    {
      status: 401,
      code: 'invalid_token',
      expected: 'Não foi possível confirmar sua entrada.',
    },
  ];

  for (const item of errorCases) {
    const { emulatorCalls } = await stubEmulator(page, { emailVerified: item.code !== 'email_unverified' });
    const calls = await stubConta(page, {
      config: { status: 200, body: CONTA.configOn },
      me: { status: 401, body: errorBody('auth_required', 'Sessão necessária') },
      firebase: { status: item.status, body: errorBody(item.code) },
    });

    await page.goto('/entrar');
    await page.getByRole('button', { name: 'Entrar com e-mail' }).click();
    await page.getByLabel('E-mail').fill('maria@exemplo.com');
    await page.getByLabel('Senha', { exact: true }).fill('senha-valida-123');
    await page.getByRole('button', { name: 'Entrar com e-mail' }).click();

    await expect(page.getByRole('alert')).toContainText(item.expected);

    const fbCalls = calls.filter((c) => c.key === 'firebase');
    expect(fbCalls, `enviou POST /api/auth/firebase para ${item.code}`).toHaveLength(1);
    expect(fbCalls[0].method).toBe('POST');
    expect(typeof fbCalls[0].body?.id_token).toBe('string');
    expect(fbCalls[0].body.id_token.length).toBeGreaterThan(20);

    if (item.checkResend) {
      await page.getByRole('button', { name: 'Reenviar e-mail de confirmação' }).click();
      await expect(page.getByText('E-mail de confirmação reenviado.')).toBeVisible();
      expect(emulatorCalls.some((c) => c.url.includes('accounts:sendOobCode'))).toBe(true);
    }
  }
});
