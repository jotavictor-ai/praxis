// @ts-check
// Fase 1 do Praxis Launch Foundation — fluxo real ponta a ponta contra a API e o Firebase Auth Emulator.
// Sem page.route e sem stubs: valida convite (e-mail e Google), login recorrente, identidade não ligada,
// vínculo em Configurações › Conta e exclusão em etapas (contrato: .agent-context/FROZEN.md seções 5, 8 e 12).
import { test, expect, request as playwrightRequest } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';

const BASE = process.env.PRAXIS_E2E_BASE || '';
const PASSWORD = process.env.PRAXIS_E2E_PASSWORD || '';
const USER2 = process.env.PRAXIS_E2E_USER2 || '';
const PASSWORD2 = process.env.PRAXIS_E2E_PASSWORD2 || '';
const EMU = process.env.PRAXIS_E2E_FIREBASE_EMULATOR || '';
const PROJECT = process.env.PRAXIS_E2E_FIREBASE_PROJECT || 'demo-praxis-auth';

const PHONE = { viewport: { width: 390, height: 844 }, mobile: true };
const DESKTOP = { viewport: { width: 1440, height: 900 }, mobile: false };

const IDENTITY_NOT_LINKED_MSG =
  'Essa conta Google ainda não tem uma Praxis. Se você recebeu convite, abra o link do convite. Se já usa a Praxis, entre com seu usuário e ligue o Google em Configurações › Conta.';
const FIREBASE_ACCOUNT_GONE_MSG =
  'E-mail ou senha incorretos. Confira os dois e tente de novo.';

test.skip(
  !EMU || !BASE || /dopraxis\.(vercel\.app|app)|onepraxis\.app/i.test(BASE),
  'Requer pilha local descartável com PRAXIS_E2E_FIREBASE=1 (scripts/e2e-local-stack.mjs).',
);
test.describe.configure({ mode: 'serial' });

// Estado compartilhado entre as jornadas seriais na mesma pilha limpa.
const emailAccount = {
  email: 'ana.convite@exemplo.com',
  password: 'senha-forte-lf1-2026',
  displayName: 'Ana Convite',
  username: '',
};

const googleAccount = {
  email: 'bruno.google@exemplo.com',
  displayName: 'Bruno Google',
  username: '',
};

const unlinkedGoogleAccount = {
  email: 'sem.conta@exemplo.com',
  displayName: 'Sem Conta',
};

const linkedGoogleAccount = {
  email: 'visita.google@exemplo.com',
  displayName: 'Visita Google',
  expectedMask: 'v***@exemplo.com',
};

async function newContext(browser, size = PHONE) {
  const baseOrigin = new URL(BASE).origin;
  const context = await browser.newContext({
    baseURL: BASE,
    viewport: size.viewport,
    isMobile: size.mobile,
    hasTouch: size.mobile,
    deviceScaleFactor: 1,
    timezoneId: 'America/Fortaleza',
    locale: 'pt-BR',
  });
  await context.addInitScript(
    ({ releaseId, origin }) => {
      if (window.location.origin !== origin) return;
      localStorage.setItem('praxis:pwa-install-dismissed', '1');
      localStorage.setItem('praxis:last-seen-release', releaseId);
    },
    { releaseId: latestRelease.id, origin: baseOrigin },
  );
  return context;
}

async function expectNoOverflow(page, label) {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(dims.scrollWidth, `${label}: scrollWidth igual ao clientWidth`).toBe(dims.clientWidth);
}

/** Titular cria convite real pela API em um contexto de request autenticado. */
async function createInvitePath(nameHint) {
  const ctx = await playwrightRequest.newContext({ baseURL: BASE });
  try {
    const loginRes = await ctx.post('/api/auth/login', { data: { password: PASSWORD } });
    expect(loginRes.status(), 'login do titular para criar convite').toBe(200);

    const inviteRes = await ctx.post('/api/access/invites', { data: { name_hint: nameHint } });
    expect(inviteRes.status(), 'criação de convite pelo titular').toBe(201);

    const body = await inviteRes.json();
    expect(body.path, 'path do convite').toMatch(/^\/convite\/[A-Za-z0-9_-]{40,}$/);
    return body.path;
  } finally {
    await ctx.dispose();
  }
}

/** Confirma o e-mail pendente via endpoints REST do Firebase Auth Emulator. */
async function verifyEmailInEmulator(email) {
  const emuBase = `http://${EMU}`;
  let oobCode = '';

  await expect
    .poll(
      async () => {
        const res = await fetch(`${emuBase}/emulator/v1/projects/${PROJECT}/oobCodes`);
        if (!res.ok) return '';
        const data = await res.json();
        const match = (data.oobCodes || [])
          .filter(
            (item) =>
              item.requestType === 'VERIFY_EMAIL'
              && String(item.email || '').toLowerCase() === email.toLowerCase(),
          )
          .at(-1);
        oobCode = match?.oobCode || '';
        return oobCode;
      },
      { timeout: 15_000, message: `oobCode VERIFY_EMAIL para ${email}` },
    )
    .toBeTruthy();

  const updateRes = await fetch(
    `${emuBase}/identitytoolkit.googleapis.com/v1/accounts:update?key=fake-api-key`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ oobCode }),
    },
  );
  expect(updateRes.ok, `confirmação REST do e-mail ${email} (HTTP ${updateRes.status})`).toBe(true);
  const updated = await updateRes.json();
  expect(updated.emailVerified, 'emailVerified no emulador').toBe(true);
}

/** Interage como humano no popup "Auth Emulator" do Firebase (conta nova ou existente). */
async function completeEmulatorGooglePopup(popup, { mode, email, displayName = '' }) {
  await popup.waitForLoadState('domcontentloaded');
  const closePromise = popup.waitForEvent('close', { timeout: 20_000 }).catch(() => null);

  if (mode === 'existing') {
    const accountOption = popup
      .locator('button, [role="button"], li')
      .filter({ hasText: email })
      .first();
    await expect(accountOption, `conta existente ${email} no popup do emulador`).toBeVisible({ timeout: 15_000 });
    await accountOption.click();
  } else {
    const addButton = popup.getByRole('button', { name: /Add new account/i });
    await expect(addButton, 'botão Add new account no popup do emulador').toBeVisible({ timeout: 15_000 });
    await addButton.click();

    const emailInput = popup.locator('#email-input').or(popup.getByLabel(/Email/i)).first();
    await expect(emailInput, 'campo de e-mail no popup do emulador').toBeVisible({ timeout: 15_000 });
    await emailInput.fill(email);

    if (displayName) {
      const nameInput = popup.locator('#display-name-input').or(popup.getByLabel(/Display name/i)).first();
      if (await nameInput.isVisible().catch(() => false)) {
        await nameInput.fill(displayName);
      }
    }

    const signInButton = popup.locator('#sign-in').or(popup.getByRole('button', { name: /Sign in/i })).first();
    await expect(signInButton, 'botão Sign in no popup do emulador').toBeVisible({ timeout: 15_000 });
    await signInButton.click();
  }

  await closePromise;
}

test('1. Convite por e-mail: termos, criação no Firebase, confirmação REST, "Já confirmei" e onboarding da conta nova', async ({ browser }) => {
  test.setTimeout(120_000);
  const invitePath = await createInvitePath(emailAccount.displayName);
  const context = await newContext(browser, PHONE);
  const page = await context.newPage();

  try {
    await page.goto(invitePath);
    await expect(page.getByRole('heading', { name: 'Você foi convidado para o Praxis', level: 1 })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel('Como quer ser chamado?')).toHaveValue(emailAccount.displayName);

    const createEmailBtn = page.getByRole('button', { name: 'Criar conta com e-mail' });
    await expect(createEmailBtn, 'sem termos aceitos, criar conta fica desabilitado').toBeDisabled();

    await page.getByRole('checkbox').click();
    await expect(createEmailBtn).toBeEnabled();

    await page.getByLabel('E-mail').fill(emailAccount.email);
    await page.getByLabel('Senha', { exact: true }).fill(emailAccount.password);
    await createEmailBtn.click();

    await expect(page.getByRole('heading', { name: 'Confira seu e-mail' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(emailAccount.email)).toBeVisible();

    await verifyEmailInEmulator(emailAccount.email);

    const fbResPromise = page.waitForResponse(
      (r) => r.url().endsWith('/api/auth/firebase') && r.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Já confirmei' }).click();
    const fbRes = await fbResPromise;
    expect(fbRes.status(), 'POST /api/auth/firebase com convite válido deve criar a conta (201)').toBe(201);

    const gate = page.getByTestId('onboarding-gate');
    await expect(gate).toBeVisible({ timeout: 30_000 });
    // Onboarding de 5 etapas (0e903ce): a primeira tela é a saudação da PraxIA.
    await expect(gate.getByTestId('onboarding-step-1')).toBeVisible();

    const meRes = await page.request.get('/api/auth/me');
    expect(meRes.status()).toBe(200);
    const me = await meRes.json();
    expect(me.user.legacy_owner, 'conta nova não é titular').toBe(false);
    expect(me.user.is_demo, 'conta nova não é demo').toBe(false);
    expect(me.user.username, 'username gerado pela API (FROZEN 12.11)').toMatch(/^conta-[0-9a-f]+$/);
    expect(me.user.onboarding?.status).toBe('pending');
    expect(me.terms?.needs_acceptance, 'termos já aceitos no convite').toBe(false);
    expect(me.terms?.accepted_version).toBeTruthy();
    expect(me.terms?.accepted_version).toBe(me.terms?.required_version);
    emailAccount.username = me.user.username;

    await expectNoOverflow(page, 'Jornada 1 · onboarding após convite por e-mail (390)');
  } finally {
    await context.close();
  }
});

test('2. Convite por Google (1440): termos, popup do emulador e conta nova entra no app', async ({ browser }) => {
  test.setTimeout(120_000);
  const invitePath = await createInvitePath(googleAccount.displayName);
  const context = await newContext(browser, DESKTOP);
  const page = await context.newPage();

  try {
    await page.goto(invitePath);
    await expect(page.getByRole('heading', { name: 'Você foi convidado para o Praxis', level: 1 })).toBeVisible({ timeout: 30_000 });

    const googleBtn = page.getByRole('button', { name: 'Continuar com Google' });
    await expect(googleBtn).toBeDisabled();
    await page.getByRole('checkbox').click();
    await expect(googleBtn).toBeEnabled();

    const fbResPromise = page.waitForResponse(
      (r) => r.url().endsWith('/api/auth/firebase') && r.request().method() === 'POST',
    );
    const popupPromise = page.waitForEvent('popup');
    await googleBtn.click();
    const popup = await popupPromise;
    await completeEmulatorGooglePopup(popup, {
      mode: 'new',
      email: googleAccount.email,
      displayName: googleAccount.displayName,
    });

    const fbRes = await fbResPromise;
    expect(fbRes.status(), 'POST /api/auth/firebase por Google com convite deve responder 201').toBe(201);

    const gate = page.getByTestId('onboarding-gate');
    await expect(gate).toBeVisible({ timeout: 30_000 });
    // Onboarding de 5 etapas (0e903ce): a primeira tela é a saudação da PraxIA.
    await expect(gate.getByTestId('onboarding-step-1')).toBeVisible();

    const meRes = await page.request.get('/api/auth/me');
    expect(meRes.status()).toBe(200);
    const me = await meRes.json();
    expect(me.user.legacy_owner).toBe(false);
    expect(me.user.is_demo).toBe(false);
    expect(me.user.username).toMatch(/^conta-[0-9a-f]+$/);
    expect(me.terms?.needs_acceptance).toBe(false);
    googleAccount.username = me.user.username;

    await expectNoOverflow(page, 'Jornada 2 · onboarding após convite por Google (1440)');
  } finally {
    await context.close();
  }
});

test('3. Login Google recorrente em /entrar com a conta da jornada 2 entra na mesma conta', async ({ browser }) => {
  test.setTimeout(120_000);
  expect(googleAccount.username, 'conta Google criada na jornada 2').toBeTruthy();

  const context = await newContext(browser, PHONE);
  const page = await context.newPage();

  try {
    await page.goto('/entrar');
    await expect(page.getByRole('heading', { name: 'Entrar', level: 1 })).toBeVisible({ timeout: 30_000 });

    const fbResPromise = page.waitForResponse(
      (r) => r.url().endsWith('/api/auth/firebase') && r.request().method() === 'POST',
    );
    const popupPromise = page.waitForEvent('popup');
    await page.getByRole('button', { name: 'Continuar com Google' }).click();
    const popup = await popupPromise;
    await completeEmulatorGooglePopup(popup, {
      mode: 'existing',
      email: googleAccount.email,
    });

    const fbRes = await fbResPromise;
    expect(fbRes.status(), 'login Google recorrente responde 200').toBe(200);

    await expect(page.getByTestId('onboarding-gate')).toBeVisible({ timeout: 30_000 });

    const meRes = await page.request.get('/api/auth/me');
    expect(meRes.status()).toBe(200);
    const me = await meRes.json();
    expect(me.user.username, 'mesmo username da jornada 2').toBe(googleAccount.username);
    expect(me.terms?.needs_acceptance).toBe(false);

    await expectNoOverflow(page, 'Jornada 3 · login Google recorrente (390)');
  } finally {
    await context.close();
  }
});

test('4. Google sem conta em /entrar mostra identity_not_linked e não cria sessão', async ({ browser }) => {
  test.setTimeout(120_000);
  const context = await newContext(browser, PHONE);
  const page = await context.newPage();

  try {
    await page.goto('/entrar');
    await expect(page.getByRole('heading', { name: 'Entrar', level: 1 })).toBeVisible({ timeout: 30_000 });

    const fbResPromise = page.waitForResponse(
      (r) => r.url().endsWith('/api/auth/firebase') && r.request().method() === 'POST',
    );
    const popupPromise = page.waitForEvent('popup');
    await page.getByRole('button', { name: 'Continuar com Google' }).click();
    const popup = await popupPromise;
    await completeEmulatorGooglePopup(popup, {
      mode: 'new',
      email: unlinkedGoogleAccount.email,
      displayName: unlinkedGoogleAccount.displayName,
    });

    const fbRes = await fbResPromise;
    expect(fbRes.status(), 'Google sem conta responde 404').toBe(404);
    expect((await fbRes.json()).code).toBe('identity_not_linked');

    await expect(page.getByRole('alert')).toContainText(IDENTITY_NOT_LINKED_MSG);
    await expect(page).toHaveURL(/\/entrar/);

    const meRes = await page.request.get('/api/auth/me');
    expect(meRes.status(), 'não cria sessão para conta Google não ligada').toBe(401);

    await expectNoOverflow(page, 'Jornada 4 · Google sem conta em /entrar (390)');
  } finally {
    await context.close();
  }
});

test('5. Vincular Google em visita.e2e, conferir e-mail mascarado, sair e entrar por Google na mesma conta', async ({ browser }) => {
  test.setTimeout(150_000);
  expect(USER2 && PASSWORD2, 'variáveis PRAXIS_E2E_USER2 e PRAXIS_E2E_PASSWORD2 da pilha').toBeTruthy();

  const context = await newContext(browser, PHONE);
  const page = await context.newPage();

  try {
    // 1. Entra como visita.e2e por usuário e senha.
    await page.goto('/entrar');
    await expect(page.getByRole('heading', { name: 'Entrar', level: 1 })).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('Usuário').fill(USER2);
    await page.getByLabel('Senha', { exact: true }).fill(PASSWORD2);
    await page.getByRole('button', { name: 'Entrar no Praxis' }).click();
    await expect(page).not.toHaveURL(/\/entrar/, { timeout: 30_000 });

    const mePassword = await (await page.request.get('/api/auth/me')).json();
    expect(mePassword.user.username).toBe(USER2);

    // 2. Configurações › Conta › Entrar também com Google (senha atual + popup).
    await page.goto('/configuracoes');
    const conta = page.locator('#settings-conta');
    await expect(conta.getByRole('heading', { name: 'Conta' })).toBeVisible({ timeout: 30_000 });
    await conta.getByRole('button', { name: 'Entrar também com Google' }).click();

    const linkDialog = page.getByTestId('link-google-dialog');
    await expect(linkDialog).toBeVisible();
    await linkDialog.getByLabel('Sua senha atual').fill(PASSWORD2);

    const linkResPromise = page.waitForResponse(
      (r) => r.url().endsWith('/api/auth/identities/firebase') && r.request().method() === 'POST',
    );
    const popupPromise = page.waitForEvent('popup');
    await linkDialog.getByRole('button', { name: 'Continuar com Google' }).click();
    const popup = await popupPromise;
    await completeEmulatorGooglePopup(popup, {
      mode: 'new',
      email: linkedGoogleAccount.email,
      displayName: linkedGoogleAccount.displayName,
    });

    const linkRes = await linkResPromise;
    expect(linkRes.status(), 'POST /api/auth/identities/firebase responde 201').toBe(201);

    await expect(linkDialog).toHaveCount(0);
    await expect(conta.getByTestId('identity-email-hint')).toHaveText(linkedGoogleAccount.expectedMask, { timeout: 15_000 });

    const identitiesRes = await page.request.get('/api/auth/identities');
    expect(identitiesRes.status()).toBe(200);
    const identitiesBody = await identitiesRes.json();
    expect(identitiesBody.password_login).toBe(true);
    expect(identitiesBody.identities).toHaveLength(1);
    expect(identitiesBody.identities[0]).toMatchObject({
      provider: 'firebase',
      sign_in_provider: 'google.com',
      email_hint: linkedGoogleAccount.expectedMask,
    });
    expect(identitiesBody.identities[0].subject, 'uid não vaza em /api/auth/identities').toBeUndefined();

    // 3. Sai da conta.
    await page.locator('#settings-privacidade').getByRole('button', { name: 'Sair da conta' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Seu dia organizado.', { timeout: 30_000 });
    expect((await page.request.get('/api/auth/me')).status(), 'sessão encerrada ao sair').toBe(401);

    // 4. Entra por Google em /entrar e cai na conta visita.e2e.
    await page.goto('/entrar');
    await expect(page.getByRole('heading', { name: 'Entrar', level: 1 })).toBeVisible({ timeout: 30_000 });

    const fbResPromise = page.waitForResponse(
      (r) => r.url().endsWith('/api/auth/firebase') && r.request().method() === 'POST',
    );
    const reloginPopupPromise = page.waitForEvent('popup');
    await page.getByRole('button', { name: 'Continuar com Google' }).click();
    const reloginPopup = await reloginPopupPromise;
    await completeEmulatorGooglePopup(reloginPopup, {
      mode: 'existing',
      email: linkedGoogleAccount.email,
    });

    const fbRes = await fbResPromise;
    expect(fbRes.status(), 'login Google vinculado responde 200').toBe(200);
    await expect(page).toHaveURL(/\/$/, { timeout: 30_000 });
    await expect(page.locator('main')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('navigation').first()).toBeVisible({ timeout: 30_000 });

    const meGoogle = await (await page.request.get('/api/auth/me')).json();
    expect(meGoogle.user.username, 'caiu na conta visita.e2e').toBe(USER2);

    await expectNoOverflow(page, 'Jornada 5 · visita.e2e após login por Google (390)');
  } finally {
    await context.close();
  }
});

test('6. Excluir conta da jornada 1: todas as etapas, aviso na Landing, bloqueio posterior e titular intacto', async ({ browser }) => {
  test.setTimeout(150_000);
  expect(emailAccount.username, 'conta por e-mail criada na jornada 1').toBeTruthy();

  const context = await newContext(browser, PHONE);
  const page = await context.newPage();

  try {
    // 1. Entra com a conta por e-mail criada na jornada 1.
    await page.goto('/entrar');
    await expect(page.getByRole('heading', { name: 'Entrar', level: 1 })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Entrar com e-mail' }).click();
    await page.getByLabel('E-mail').fill(emailAccount.email);
    await page.getByLabel('Senha', { exact: true }).fill(emailAccount.password);
    await page.getByRole('button', { name: 'Entrar com e-mail' }).click();
    await expect(page).not.toHaveURL(/\/entrar/, { timeout: 30_000 });

    // Se o onboarding da conta nova abrir, pula tudo para alcançar Configurações.
    const gate = page.getByTestId('onboarding-gate');
    // isVisible() não espera: o portão do onboarding de 5 etapas aparece depois do login.
    if (await gate.waitFor({ state: 'visible', timeout: 10_000 }).then(() => true).catch(() => false)) {
      await gate.getByRole('button', { name: 'Pular tudo' }).click();
      await expect(gate).toHaveCount(0, { timeout: 20_000 });
    }

    // 2. Abre Configurações › Conta e aguarda identidades carregarem.
    await page.goto('/configuracoes');
    const conta = page.locator('#settings-conta');
    await expect(conta.getByRole('heading', { name: 'Conta' })).toBeVisible({ timeout: 30_000 });
    await expect(conta.getByTestId('identity-email-hint')).toHaveText('a***@exemplo.com', { timeout: 15_000 });

    // 3. Fluxo de exclusão em etapas (oferta de exportar -> o que some -> reautenticação -> EXCLUIR).
    await conta.getByRole('button', { name: 'Excluir minha conta' }).click();
    const dialog = page.getByTestId('delete-account-dialog');
    await expect(dialog).toBeVisible();

    // Etapa 1: oferta de exportar
    await expect(dialog.getByText('Quer exportar seus dados antes?')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Baixar cópia dos dados' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Continuar' }).click();

    // Etapa 2: o que some e o que fica
    await expect(dialog.getByText('O que some e o que fica')).toBeVisible();
    await expect(dialog).toContainText('12 meses');
    await dialog.getByRole('button', { name: 'Entendi, continuar' }).click();

    // Etapa 3: reautenticação por e-mail e senha (conta Firebase)
    await expect(dialog.getByText('Confirme que é você')).toBeVisible();
    await dialog.getByLabel('E-mail da conta').fill(emailAccount.email);
    await dialog.getByLabel('Senha', { exact: true }).fill(emailAccount.password);
    await dialog.getByRole('button', { name: 'Confirmar e-mail e senha' }).click();
    await expect(dialog.getByText('Identidade confirmada.')).toBeVisible({ timeout: 20_000 });
    await dialog.getByRole('button', { name: 'Continuar' }).click();

    // Etapa 4: digitar EXCLUIR
    const confirmBtn = dialog.getByRole('button', { name: 'Excluir conta definitivamente' });
    await expect(confirmBtn).toBeDisabled();
    await dialog.getByLabel('Digite EXCLUIR para confirmar').fill('EXCLUIR');
    await expect(confirmBtn).toBeEnabled();

    const deleteResPromise = page.waitForResponse(
      (r) => r.url().endsWith('/api/auth/account') && r.request().method() === 'DELETE',
    );
    await confirmBtn.click();
    const deleteRes = await deleteResPromise;
    const sentPayload = deleteRes.request().postDataJSON();
    expect(sentPayload?.confirm, 'payload DELETE /api/auth/account envia confirm EXCLUIR').toBe('EXCLUIR');
    expect(typeof sentPayload?.id_token === 'string' && sentPayload.id_token.length > 20, 'payload envia id_token fresco').toBe(true);
    expect(
      deleteRes.status(),
      `DELETE /api/auth/account respondeu ${deleteRes.status()} (FROZEN 5.9 exige 200; rota de exclusão ainda ausente na API)`,
    ).toBe(200);

    // Etapa 5: resultado e retorno à Landing com aviso
    await expect(dialog.getByTestId('delete-account-done')).toBeVisible({ timeout: 20_000 });
    await expect(dialog).toContainText('Sua conta foi excluída.');
    await dialog.getByRole('button', { name: 'Voltar para o início' }).click();

    await expect(page.getByRole('heading', { level: 1 })).toContainText('Seu dia organizado.', { timeout: 30_000 });
    await expect(page.getByTestId('account-deleted-notice')).toContainText('Sua conta foi excluída.');
    expect((await page.request.get('/api/auth/me')).status(), 'sessão removida após exclusão').toBe(401);
    await expectNoOverflow(page, 'Jornada 6 · Landing pós-exclusão (390)');

    // 4. Tenta entrar de novo por e-mail com a mesma conta: aceita identity_not_linked ou conta inexistente no Firebase.
    await page.goto('/entrar');
    await expect(page.getByRole('heading', { name: 'Entrar', level: 1 })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Entrar com e-mail' }).click();
    await page.getByLabel('E-mail').fill(emailAccount.email);
    await page.getByLabel('Senha', { exact: true }).fill(emailAccount.password);
    await page.getByRole('button', { name: 'Entrar com e-mail' }).click();

    const alert = page.locator('form').getByRole('alert');
    await expect(alert).toBeVisible({ timeout: 20_000 });
    const alertText = (await alert.innerText()).trim();
    expect(
      alertText.includes(IDENTITY_NOT_LINKED_MSG) || alertText.includes(FIREBASE_ACCOUNT_GONE_MSG),
      `esperava identity_not_linked ou erro de conta inexistente no Firebase; veio: "${alertText}"`,
    ).toBe(true);
    expect((await page.request.get('/api/auth/me')).status(), 'conta excluída não cria sessão').toBe(401);
  } finally {
    await context.close();
  }

  // 5. Titular continua entrando normalmente (regressão).
  const ownerContext = await newContext(browser, PHONE);
  const ownerPage = await ownerContext.newPage();
  try {
    await ownerPage.goto('/entrar');
    await expect(ownerPage.getByLabel('Senha', { exact: true })).toBeVisible({ timeout: 30_000 });
    await ownerPage.getByLabel('Senha', { exact: true }).fill(PASSWORD);
    await ownerPage.getByRole('button', { name: 'Entrar no Praxis' }).click();
    await expect(ownerPage).toHaveURL(/\/$/, { timeout: 30_000 });
    await expect(ownerPage.locator('main')).toBeVisible({ timeout: 30_000 });

    const ownerMe = await (await ownerPage.request.get('/api/auth/me')).json();
    expect(ownerMe.user.legacy_owner, 'titular segue entrando').toBe(true);
    await expectNoOverflow(ownerPage, 'Jornada 6 · titular após exclusão (390)');
  } finally {
    await ownerContext.close();
  }
});
