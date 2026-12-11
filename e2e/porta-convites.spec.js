// Frente D: seção Convites em Configurações (só para o titular).
// Usa a sessão real do titular na pilha local + stubPorta para pedidos e convites.
import { test, expect } from '@playwright/test';
import { latestRelease } from '../src/data/changelog.js';
import { stubPorta } from './porta-stubs.js';

const LOCAL = process.env.PRAXIS_E2E_LOCAL_STACK === '1';
const BASE = process.env.PRAXIS_E2E_BASE || '';
const PASSWORD = process.env.PRAXIS_E2E_PASSWORD || '';
const USER2 = process.env.PRAXIS_E2E_USER2 || '';
const PASSWORD2 = process.env.PRAXIS_E2E_PASSWORD2 || '';

const PHONE = { viewport: { width: 390, height: 844 }, mobile: true };
const DESKTOP = { viewport: { width: 1440, height: 900 }, mobile: false };

test.skip(!LOCAL || !USER2, 'Usa a pilha local descartável com segunda conta (scripts/e2e-local-stack.mjs).');

async function openSignedIn(browser, size, { username = '', password, grantClipboard = false } = {}) {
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
  const page = await context.newPage();

  await page.goto('/entrar');
  await page.getByLabel('Senha').waitFor({ timeout: 30_000 });
  if (username) await page.getByLabel('Usuário').fill(username);
  await page.getByLabel('Senha').fill(password);
  await page.getByRole('button', { name: /Entrar/i }).click();
  await expect(page.getByLabel('Senha')).toHaveCount(0);
  return { context, page };
}

async function expectNoHorizontalOverflow(page, label) {
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(extra, `${label}: sem rolagem lateral`).toBeLessThanOrEqual(1);
}

test('titular vê pedidos e convites, gera convite do pedido, copia link e dispensa/revoga com confirmação', async ({ browser }) => {
  test.setTimeout(120_000);
  const { context, page } = await openSignedIn(browser, PHONE, {
    password: PASSWORD,
    grantClipboard: true,
  });
  try {
    const calls = await stubPorta(page);
    await page.goto('/configuracoes');

    const section = page.locator('#settings-convites');
    await expect(section.getByRole('heading', { name: 'Convites' })).toBeVisible();

    // (1) Pedidos e convites do stub aparecem corretamente
    await expect(section.getByText('Pedidos de acesso (2)')).toBeVisible();
    await expect(section.getByText('Maria Souza')).toBeVisible();
    await expect(section.getByText('maria@exemplo.com')).toBeVisible();
    await expect(section.getByText('Pedro Lima')).toBeVisible();
    await expect(section.getByText('Convidado', { exact: true })).toBeVisible();

    await expect(section.getByText('Pedro', { exact: true })).toBeVisible();
    await expect(section.getByText(/Aberto até \d{2}\/\d{2}/)).toBeVisible();
    await expect(section.getByText('Usado por ana')).toBeVisible();
    await expect(section.getByText('Sem nome')).toBeVisible();
    await expect(section.getByText('Vencido')).toBeVisible();

    await expectNoHorizontalOverflow(page, '390 configurações com convites');

    // (2) Gerar convite a partir do pedido chama createInvite com request_id e mostra o link completo
    const mariaRow = section.locator('li', { hasText: 'Maria Souza' });
    await mariaRow.getByRole('button', { name: 'Gerar convite' }).click();

    await expect.poll(() => calls.some((c) => c.key === 'createInvite')).toBe(true);
    const createdCall = calls.find((c) => c.key === 'createInvite');
    expect(createdCall.method).toBe('POST');
    expect(createdCall.body).toEqual({ name_hint: 'Maria Souza', request_id: 'req-1' });

    const createdCard = section.getByTestId('invite-created-card');
    await expect(createdCard).toBeVisible();
    const expectedLink = `${new URL(page.url()).origin}/convite/tok_stub_0123456789abcdef`;
    await expect(createdCard.getByLabel('Link do convite')).toHaveValue(expectedLink);

    // (3) Copiar link mostra "Link copiado." em role="status" e grava na área de transferência
    await createdCard.getByRole('button', { name: 'Copiar link' }).click();
    await expect(createdCard.getByRole('status')).toHaveText('Link copiado.');
    const clipboardLink = await page.evaluate(() => navigator.clipboard.readText());
    expect(clipboardLink).toBe(expectedLink);

    // Copiar mensagem mostra "Mensagem copiada."
    await createdCard.getByRole('button', { name: 'Copiar mensagem' }).click();
    await expect(createdCard.getByRole('status')).toHaveText('Mensagem copiada.');
    const clipboardMsg = await page.evaluate(() => navigator.clipboard.readText());
    expect(clipboardMsg).toContain(expectedLink);
    expect(clipboardMsg).toContain('Aqui está seu convite para o Praxis:');

    await expectNoHorizontalOverflow(page, '390 configurações com convite criado');

    // (4) Dispensar com confirmação chama DELETE do pedido
    await mariaRow.getByRole('button', { name: 'Dispensar' }).click();
    const dismissDialog = page.getByRole('alertdialog');
    await expect(dismissDialog).toContainText('Apagar o pedido de Maria Souza?');
    await dismissDialog.getByRole('button', { name: 'Apagar' }).click();

    await expect.poll(() => calls.some((c) => c.key === 'dismissRequest')).toBe(true);
    const dismissCall = calls.find((c) => c.key === 'dismissRequest');
    expect(dismissCall.method).toBe('DELETE');
    expect(dismissCall.url).toMatch(/\/api\/access\/requests\/req-1$/);

    // Revogar com confirmação chama DELETE do convite
    const pedroInviteRow = section.locator('li', { hasText: /Aberto até/ });
    await pedroInviteRow.getByRole('button', { name: 'Revogar' }).click();
    const revokeDialog = page.getByRole('alertdialog');
    await expect(revokeDialog).toContainText('Revogar este convite?');
    await revokeDialog.getByRole('button', { name: 'Revogar' }).click();

    await expect.poll(() => calls.some((c) => c.key === 'revokeInvite')).toBe(true);
    const revokeCall = calls.find((c) => c.key === 'revokeInvite');
    expect(revokeCall.method).toBe('DELETE');
    expect(revokeCall.url).toMatch(/\/api\/access\/invites\/inv-1$/);

    // Novo convite com nome opcional
    await section.getByRole('button', { name: 'Novo convite' }).click();
    await section.getByLabel('Para quem?').fill('Lucas');
    await section.getByRole('button', { name: 'Gerar link' }).click();
    await expect.poll(() => calls.filter((c) => c.key === 'createInvite').length).toBe(2);
    expect(calls.filter((c) => c.key === 'createInvite')[1].body).toEqual({ name_hint: 'Lucas' });
  } finally {
    await context.close();
  }
});

test('desktop 1440 sem rolagem lateral e segunda conta não vê a seção Convites', async ({ browser }) => {
  test.setTimeout(90_000);

  // Titular no desktop 1440
  const owner = await openSignedIn(browser, DESKTOP, { password: PASSWORD });
  try {
    await stubPorta(owner.page);
    await owner.page.goto('/configuracoes');
    await expect(owner.page.locator('#settings-convites').getByRole('heading', { name: 'Convites' })).toBeVisible();
    await expectNoHorizontalOverflow(owner.page, '1440 configurações com convites');
  } finally {
    await owner.context.close();
  }

  // (5) Segunda conta não vê a seção Convites
  const guest = await openSignedIn(browser, PHONE, { username: USER2, password: PASSWORD2 });
  try {
    await stubPorta(guest.page);
    await guest.page.goto('/configuracoes');
    await expect(guest.page.getByRole('heading', { name: 'Configurações' })).toBeVisible();
    await expect(guest.page.locator('#settings-convites')).toHaveCount(0);
    await expect(guest.page.getByRole('navigation', { name: 'Seções de Configurações' }).getByRole('link', { name: 'Convites' })).toHaveCount(0);
  } finally {
    await guest.context.close();
  }
});
