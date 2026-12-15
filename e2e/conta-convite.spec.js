// @ts-check
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { CONTA, TERMS_VERSION, errorBody, stubConta } from './conta-stubs.js';

const BASE = process.env.PRAXIS_E2E_BASE || '';
test.skip(!BASE || /dopraxis\.(vercel\.app|app)|onepraxis\.app/i.test(BASE), 'Defina PRAXIS_E2E_BASE local (nunca produção).');

function makeEmulatorJwt(email = 'pedro@exemplo.com', emailVerified = true) {
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  return `${b64({ alg: 'none', typ: 'JWT' })}.${b64({
    aud: 'demo-praxis-auth',
    iss: 'https://securetoken.google.com/demo-praxis-auth',
    sub: 'uid-stub-pedro',
    user_id: 'uid-stub-pedro',
    email,
    email_verified: emailVerified,
    iat: now,
    exp: now + 3600,
    auth_time: now,
    firebase: { sign_in_provider: 'password' },
  })}.`;
}

async function expectNoOverflow(page, label) {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(dims.scrollWidth, `${label}: sem rolagem lateral`).toBe(dims.clientWidth);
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

async function stubInviteEndpoints(page, { acceptCalls = [] } = {}) {
  await page.route(/\/api\/auth\/invite\/[^/]+\/accept$/, async (route) => {
    const body = route.request().postDataJSON();
    acceptCalls.push({ method: route.request().method(), url: route.request().url(), body });
    return route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({ user: CONTA.newGuest, auth: 'session', terms: CONTA.termsOk }),
    });
  });
  await page.route(/\/api\/auth\/invite\/[^/]+$/, async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ valid: true, name_hint: 'Pedro Lima', expires_at: '2026-12-20T15:00:00.000Z' }),
  }));
}

for (const vp of [
  { name: '390', width: 390, height: 844 },
  { name: '1440', width: 1440, height: 900 },
]) {
  test(`Convite em ${vp.name}: aceite de termos trava ações até marcar e envia accept_terms com versão`, async ({ page }) => {
    const acceptCalls = [];
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await stubAppBackground(page);
    await stubInviteEndpoints(page, { acceptCalls });
    await stubConta(page, {
      config: { status: 200, body: CONTA.configOn },
      me: { status: 401, body: errorBody('auth_required') },
    });

    await page.goto('/convite/tok_lf1_teste');
    await expect(page.getByRole('heading', { name: 'Você foi convidado para o Praxis', level: 1 })).toBeVisible();
    await expect(page.getByLabel('Como quer ser chamado?')).toHaveValue('Pedro Lima');

    // Sem marcar termos, Google e criar conta ficam desabilitados.
    const googleBtn = page.getByRole('button', { name: 'Continuar com Google' });
    const createEmailBtn = page.getByRole('button', { name: 'Criar conta com e-mail' });
    await expect(googleBtn).toBeDisabled();
    await expect(createEmailBtn).toBeDisabled();

    // Links para termos e privacidade presentes.
    await expect(page.getByRole('link', { name: 'Termos de uso' })).toHaveAttribute('href', '/termos');
    await expect(page.getByRole('link', { name: 'Política de privacidade' })).toHaveAttribute('href', '/privacidade');

    await expectNoOverflow(page, `/convite ${vp.name}`);
    mkdirSync('.agent-context/prints', { recursive: true });
    await page.screenshot({ path: `.agent-context/prints/conta-convite-${vp.name}.png`, fullPage: true });

    // Marca termos -> libera ações.
    await page.getByRole('checkbox').click();
    await expect(googleBtn).toBeEnabled();
    await expect(createEmailBtn).toBeEnabled();

    // Troca para usuário e senha e envia accept_terms { version }.
    await page.getByRole('button', { name: 'Usuário e senha' }).click();
    await expect(page.getByLabel('Usuário')).toHaveValue('pedro.lima');
    await page.getByLabel('Senha', { exact: true }).fill('minha-senha-forte-123');
    await page.getByRole('button', { name: 'Criar meu acesso' }).click();

    await expect.poll(() => acceptCalls.length).toBe(1);
    expect(acceptCalls[0].body).toEqual({
      display_name: 'Pedro Lima',
      username: 'pedro.lima',
      password: 'minha-senha-forte-123',
      accept_terms: { version: TERMS_VERSION },
    });
  });
}

test('Convite por e-mail: cria conta, exige confirmação, confere no "Já confirmei" e envia invite_token + accept_terms', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubAppBackground(page);
  await stubInviteEndpoints(page);

  let verifiedOnServer = false;
  const emulatorEvents = [];

  await page.route('http://127.0.0.1:9099/**', async (route) => {
    const url = route.request().url();
    emulatorEvents.push(url);
    const token = makeEmulatorJwt('pedro@exemplo.com', verifiedOnServer);
    if (url.includes('accounts:signUp')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          kind: 'identitytoolkit#SignupNewUserResponse',
          localId: 'uid-stub-pedro',
          email: 'pedro@exemplo.com',
          idToken: token,
          refreshToken: 'ref-pedro',
          expiresIn: '3600',
        }),
      });
    }
    if (url.includes('accounts:sendOobCode')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ kind: 'identitytoolkit#GetOobConfirmationCodeResponse', email: 'pedro@exemplo.com' }),
      });
    }
    if (url.includes('accounts:lookup')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          kind: 'identitytoolkit#GetAccountInfoResponse',
          users: [{ localId: 'uid-stub-pedro', email: 'pedro@exemplo.com', emailVerified: verifiedOnServer }],
        }),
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
          refresh_token: 'ref-pedro',
          id_token: token,
          user_id: 'uid-stub-pedro',
          project_id: 'demo-praxis-auth',
        }),
      });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });

  const calls = await stubConta(page, {
    config: { status: 200, body: CONTA.configOn },
    me: { status: 401, body: errorBody('auth_required') },
    firebase: { status: 201, body: { user: CONTA.newGuest, auth: 'session', terms: CONTA.termsOk } },
  });

  await page.goto('/convite/tok_email_verify');
  await expect(page.getByRole('heading', { name: 'Você foi convidado para o Praxis' })).toBeVisible();
  await page.getByRole('checkbox').click();
  await page.getByLabel('E-mail').fill('pedro@exemplo.com');
  await page.getByLabel('Senha', { exact: true }).fill('senha-forte-2026');
  await page.getByRole('button', { name: 'Criar conta com e-mail' }).click();

  // Tela "Confira seu e-mail"
  await expect(page.getByRole('heading', { name: 'Confira seu e-mail' })).toBeVisible();
  await expect(page.getByText('pedro@exemplo.com')).toBeVisible();
  await expectNoOverflow(page, '/convite verificar e-mail 390');
  mkdirSync('.agent-context/prints', { recursive: true });
  await page.screenshot({ path: '.agent-context/prints/conta-convite-verificar-390.png', fullPage: true });

  // Antes de confirmar, "Já confirmei" recarrega e NÃO envia para /api/auth/firebase.
  await page.getByRole('button', { name: 'Já confirmei' }).click();
  await expect(page.getByText(/ainda não apareceu como confirmado/i)).toBeVisible();
  expect(calls.filter((c) => c.key === 'firebase')).toHaveLength(0);

  // Reenviar e-mail funciona.
  await page.getByRole('button', { name: 'Reenviar e-mail' }).click();
  await expect(page.getByText(/E-mail reenviado/i)).toBeVisible();

  // Agora o usuário confirmou o e-mail -> "Já confirmei" troca o token no backend.
  verifiedOnServer = true;
  await page.getByRole('button', { name: 'Já confirmei' }).click();

  await expect.poll(() => calls.filter((c) => c.key === 'firebase').length).toBe(1);
  const fbCall = calls.find((c) => c.key === 'firebase');
  expect(fbCall.method).toBe('POST');
  expect(fbCall.body).toMatchObject({
    invite_token: 'tok_email_verify',
    accept_terms: { version: TERMS_VERSION },
    display_name: 'Pedro Lima',
  });
  expect(typeof fbCall.body.id_token).toBe('string');
  expect(emulatorEvents.some((u) => u.includes('accounts:signUp'))).toBe(true);
  expect(emulatorEvents.some((u) => u.includes('accounts:sendOobCode'))).toBe(true);
});
