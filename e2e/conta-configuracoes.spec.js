// @ts-check
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { latestRelease } from '../src/data/changelog.js';
import { CONTA, errorBody, stubConta } from './conta-stubs.js';

const BASE = process.env.PRAXIS_E2E_BASE || '';
test.skip(!BASE || /dopraxis\.(vercel\.app|app)|onepraxis\.app/i.test(BASE), 'Defina PRAXIS_E2E_BASE local (nunca produção).');

async function expectNoOverflow(page, label) {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(dims.scrollWidth, `${label}: sem rolagem lateral`).toBe(dims.clientWidth);
}

async function stubSettingsApis(page, { fullName = 'Maria Souza' } = {}) {
  await page.addInitScript((id) => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);

  await page.route('**/api/**', async (route) => {
    const url = route.request().url();
    if (url.includes('/api/auth/')) return route.fallback();
    if (url.includes('/api/user/settings')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ full_name: fullName, pomodoro_focus: 25, pomodoro_break: 5 }),
      });
    }
    if (url.includes('/api/ops/backup-meta')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ last: null }) });
    }
    if (url.includes('/api/ops/governance')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ agents: [], scopes: [] }),
      });
    }
    if (url.includes('/api/push/status')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ configured: false, subscribed: false, preferences: {} }),
      });
    }
    if (url.includes('/api/insights/day-streak')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ current: 2, best: 5, milestones: [3, 7, 14, 30], next_milestone: 3, today_closed: false, today_left: 1 }),
      });
    }
    if (url.includes('/api/gamification')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ level: 2, level_name: 'Ritmo', xp_total: 120, next_level_xp: 250, progress_pct: 48, unlocked_achievements: [] }),
      });
    }
    if (url.includes('/api/captures/pending-count')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ count: 0 }) });
    }
    if (url.includes('/api/export')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ format_version: 1, exported_at: '2026-12-14T14:00:00.000Z', owner: 'stub', tables: {} }),
      });
    }
    if (url.includes('/api/billing/plans')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ plans: [], prices_visible: false, billing_enabled: false }),
      });
    }
    if (url.includes('/api/billing/subscription')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          access: { plan: 'free', effective_plan: 'free', status: 'active', enforced: false, entitlements: ['core'], read_only: [] },
          billing_enabled: false,
          cycle: null,
          next_due_date: null,
          invoice_url: null,
          can_cancel: false,
          can_change: false,
        }),
      });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
  });
}

for (const vp of [
  { name: '390', width: 390, height: 844 },
  { name: '1440', width: 1440, height: 900 },
]) {
  test(`Configurações › Conta em ${vp.name}: convidado vê formas de entrar, exportar e exclusão sem overflow`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await stubSettingsApis(page);
    await stubConta(page, {
      config: { status: 200, body: CONTA.configOn },
      me: { status: 200, body: { user: CONTA.guest, auth: 'session', terms: CONTA.termsOk } },
      identities: { status: 200, body: CONTA.identitiesNone },
    });

    await page.goto('/configuracoes');
    const conta = page.locator('#settings-conta');
    await expect(conta.getByRole('heading', { name: 'Conta' })).toBeVisible();
    await expect(conta.getByText('Usuário e senha')).toBeVisible();
    await expect(conta.getByRole('button', { name: 'Entrar também com Google' })).toBeVisible();
    await expect(conta.getByRole('region', { name: 'Exportar meus dados' })).toBeVisible();
    await expect(conta.getByRole('button', { name: 'Excluir minha conta' })).toBeVisible();

    await expectNoOverflow(page, `/configuracoes Conta ${vp.name}`);
    mkdirSync('.agent-context/prints', { recursive: true });
    await conta.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `.agent-context/prints/conta-configuracoes-${vp.name}.png` });
  });
}

test('Ligar Google exige senha (FROZEN 12.3) e abre popup; desligar Google envia password e trata 403 reauth_failed sem derrubar sessão', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubSettingsApis(page);
  await page.route('http://127.0.0.1:9099/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>Emulator</body></html>' }),
  );

  // 1) Ligar Google: exige senha atual antes de abrir popup.
  await stubConta(page, {
    config: { status: 200, body: CONTA.configOn },
    me: { status: 200, body: { user: CONTA.guest, auth: 'session', terms: CONTA.termsOk } },
    identities: { status: 200, body: CONTA.identitiesNone },
  });

  await page.goto('/configuracoes');
  await page.locator('#settings-conta').getByRole('button', { name: 'Entrar também com Google' }).click();
  const linkDialog = page.getByTestId('link-google-dialog');
  await expect(linkDialog).toBeVisible();
  const continueGoogle = linkDialog.getByRole('button', { name: 'Continuar com Google' });
  await expect(continueGoogle).toBeDisabled();
  await linkDialog.getByLabel('Sua senha atual').fill('minha-senha-atual');
  await expect(continueGoogle).toBeEnabled();

  const popupPromise = page.waitForEvent('popup');
  await continueGoogle.click();
  const popup = await popupPromise;
  await popup.close();
  await expect(linkDialog.getByRole('alert')).toContainText('A janela de login foi fechada antes de concluir.');
  await linkDialog.getByRole('button', { name: 'Cancelar' }).click();

  // 2) Desligar Google: primeiro 403 reauth_failed (mantém sessão), depois 200 com { password }.
  let unlinkAttempt = 0;
  const unlinkBodies = [];
  await stubConta(page, {
    config: { status: 200, body: CONTA.configOn },
    me: { status: 200, body: { user: CONTA.guest, auth: 'session', terms: CONTA.termsOk } },
    identities: { status: 200, body: CONTA.identitiesGoogle },
  });
  await page.route('**/api/auth/identities/firebase', async (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    unlinkAttempt += 1;
    unlinkBodies.push(route.request().postDataJSON());
    if (unlinkAttempt === 1) {
      return route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify(errorBody('reauth_failed', 'Senha incorreta')),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ unlinked: true }),
    });
  });

  await page.goto('/configuracoes');
  const conta = page.locator('#settings-conta');
  await expect(conta.getByTestId('identity-email-hint')).toHaveText('m***@exemplo.com');
  await conta.getByRole('button', { name: 'Desligar Google' }).click();

  const unlinkDialog = page.getByTestId('unlink-google-dialog');
  await expect(unlinkDialog).toBeVisible();
  await unlinkDialog.getByLabel('Sua senha atual').fill('senha-errada');
  await unlinkDialog.getByRole('button', { name: 'Desligar Google' }).click();
  await expect(unlinkDialog.getByRole('alert')).toContainText('Senha incorreta.');
  // Sessão NÃO caiu (permanece em Configurações com diálogo aberto).
  await expect(page).toHaveURL(/\/configuracoes/);

  await unlinkDialog.getByLabel('Sua senha atual').fill('senha-certa');
  await unlinkDialog.getByRole('button', { name: 'Desligar Google' }).click();
  await expect(unlinkDialog).toHaveCount(0);
  await expect(conta.getByTestId('account-identity-status')).toContainText('Google desligado');
  expect(unlinkBodies).toEqual([{ password: 'senha-errada' }, { password: 'senha-certa' }]);
});

test('Conta só Google (password_login false) esconde Desligar Google; titular não tem botão excluir; demo não vê Conta', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubSettingsApis(page);

  // 1) Google-only (password_login false): sem botão Desligar Google.
  await stubConta(page, {
    config: { status: 200, body: CONTA.configOn },
    me: { status: 200, body: { user: CONTA.guest, auth: 'session', terms: CONTA.termsOk } },
    identities: { status: 200, body: CONTA.identitiesGoogleOnly },
  });
  await page.goto('/configuracoes');
  const conta = page.locator('#settings-conta');
  await expect(conta.getByTestId('identity-email-hint')).toHaveText('p***@exemplo.com');
  await expect(conta.getByRole('button', { name: /Desligar/i })).toHaveCount(0);

  // 2) Titular (legacy_owner true): vê texto explicando e NENHUM botão de excluir.
  await stubConta(page, {
    config: { status: 200, body: CONTA.configOn },
    me: { status: 200, body: { user: CONTA.owner, auth: 'session', terms: CONTA.termsOk } },
    identities: { status: 200, body: CONTA.identitiesNone },
  });
  await page.goto('/configuracoes');
  await expect(conta.getByText('A conta principal não pode ser excluída por aqui.')).toBeVisible();
  await expect(conta.getByRole('button', { name: /Excluir/i })).toHaveCount(0);

  // 3) Demo: não vê a seção Conta nem link no índice.
  const demoUser = { ...CONTA.guest, id: 'stub-demo-1', username: 'visita-abcd', is_demo: true };
  await stubConta(page, {
    config: { status: 200, body: CONTA.configOn },
    me: { status: 200, body: { user: demoUser, auth: 'session', terms: CONTA.termsOk } },
  });
  await page.goto('/configuracoes');
  await expect(page.getByRole('heading', { name: 'Configurações' })).toBeVisible();
  await expect(page.locator('#settings-conta')).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Seções de Configurações' }).getByRole('link', { name: 'Conta' })).toHaveCount(0);
});

test('Exclusão em 5 etapas: oferta exportar, texto honesto (12 meses), 403 reauth_failed sem perder sessão, EXCLUIR e retorno à Landing com aviso', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubSettingsApis(page);

  let deleteCalls = [];
  let accountDeleted = false;

  await stubConta(page, {
    config: { status: 200, body: CONTA.configOn },
    me: { status: 200, body: { user: CONTA.guest, auth: 'session', terms: CONTA.termsOk } },
    identities: { status: 200, body: CONTA.identitiesNone },
  });

  await page.route('**/api/auth/me', async (route) => {
    if (accountDeleted) {
      return route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify(errorBody('auth_required')),
      });
    }
    return route.fallback();
  });

  await page.route('**/api/auth/account', async (route) => {
    const body = route.request().postDataJSON();
    deleteCalls.push(body);
    if (body?.password === 'senha-errada') {
      return route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify(errorBody('reauth_failed', 'Senha errada')),
      });
    }
    accountDeleted = true;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ deleted: true, firebase_delete: false }),
    });
  });

  await page.goto('/configuracoes');
  await page.locator('#settings-conta').getByRole('button', { name: 'Excluir minha conta' }).click();

  const dialog = page.getByTestId('delete-account-dialog');
  // Etapa 1: oferta de exportar
  await expect(dialog.getByText('Quer exportar seus dados antes?')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Baixar cópia dos dados' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Continuar' }).click();

  // Etapa 2: o que some e o que fica (12 meses nas cópias do banco principal)
  await expect(dialog.getByText('O que some e o que fica')).toBeVisible();
  await expect(dialog).toContainText('12 meses');
  mkdirSync('.agent-context/prints', { recursive: true });
  await page.screenshot({ path: '.agent-context/prints/conta-excluir-etapa2-390.png' });
  await dialog.getByRole('button', { name: 'Entendi, continuar' }).click();

  // Etapa 3: reautenticação por senha (primeira tentativa errada)
  await expect(dialog.getByText('Confirme que é você')).toBeVisible();
  await dialog.getByLabel('Sua senha atual').fill('senha-errada');
  await dialog.getByRole('button', { name: 'Continuar' }).click();

  // Etapa 4: digitar EXCLUIR
  const confirmBtn = dialog.getByRole('button', { name: 'Excluir conta definitivamente' });
  await expect(confirmBtn).toBeDisabled();
  await dialog.getByLabel('Digite EXCLUIR para confirmar').fill('excluir');
  await expect(confirmBtn).toBeDisabled();
  await dialog.getByLabel('Digite EXCLUIR para confirmar').fill('EXCLUIR');
  await expect(confirmBtn).toBeEnabled();
  await confirmBtn.click();

  // 403 reauth_failed: mostra erro, NÃO derruba sessão e oferece voltar para corrigir.
  await expect(dialog.getByRole('alert')).toContainText('Senha incorreta.');
  await expect(page).toHaveURL(/\/configuracoes/);
  await dialog.getByRole('button', { name: 'Voltar para confirmar novamente' }).click();

  // Corrige senha na Etapa 3 e conclui na Etapa 4.
  await dialog.getByLabel('Sua senha atual').fill('senha-correta');
  await dialog.getByRole('button', { name: 'Continuar' }).click();
  await dialog.getByRole('button', { name: 'Excluir conta definitivamente' }).click();

  // Etapa 5: resultado -> volta para Landing com aviso.
  await expect(dialog.getByTestId('delete-account-done')).toBeVisible();
  await expect(dialog).toContainText('Sua conta foi excluída.');
  expect(deleteCalls).toEqual([
    { confirm: 'EXCLUIR', password: 'senha-errada' },
    { confirm: 'EXCLUIR', password: 'senha-correta' },
  ]);

  await dialog.getByRole('button', { name: 'Voltar para o início' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Seu dia organizado.');
  await expect(page.getByTestId('account-deleted-notice')).toContainText('Sua conta foi excluída.');
  await expectNoOverflow(page, 'Landing pós-exclusão 390');
});
