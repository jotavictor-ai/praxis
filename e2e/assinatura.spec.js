// @ts-check
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { latestRelease } from '../src/data/changelog.js';
import { F23_INVOICE_URL, stubF23 } from './f23-stubs.js';

const BASE = process.env.PRAXIS_E2E_BASE || '';
test.skip(!BASE || /dopraxis\.(vercel\.app|app)|onepraxis\.app/i.test(BASE), 'Defina PRAXIS_E2E_BASE local (nunca produção).');

const PRINTS_DIR = '.agent-context/prints';

async function prepClean(page) {
  await page.addInitScript((id) => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
  }, latestRelease.id);
}

async function expectNoOverflow(page, label) {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(dims.scrollWidth, `${label}: sem rolagem lateral`).toBe(dims.clientWidth);
}

async function shotBoth(page, slug) {
  mkdirSync(PRINTS_DIR, { recursive: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoOverflow(page, `${slug} em 390`);
  await page.screenshot({ path: `${PRINTS_DIR}/assinatura-${slug}-390.png`, fullPage: false });

  await page.setViewportSize({ width: 1440, height: 900 });
  await expectNoOverflow(page, `${slug} em 1440`);
  await page.screenshot({ path: `${PRINTS_DIR}/assinatura-${slug}-1440.png`, fullPage: false });
}

test('estado 1 · titular (interno): Conta principal · tudo liberado, sem botões de compra', async ({ page }) => {
  await prepClean(page);
  await stubF23(page, { billingState: 'interno', enforced: true });

  await page.goto('/assinatura');
  const card = page.getByTestId('subscription-card');
  await expect(card).toHaveAttribute('data-subscription-state', 'interno');
  await expect(card.getByTestId('subscription-owner-banner')).toHaveText('Conta principal · tudo liberado');
  await expect(card.getByRole('button', { name: /Assinar|Pagar|Reativar|Cancelar/i })).toHaveCount(0);

  await shotBoth(page, 'interno');

  // Também aparece em Configurações › Assinatura
  await page.goto('/configuracoes');
  await expect(page.locator('#settings-assinatura')).toContainText('Conta principal · tudo liberado');
});

test('estado 2 · beta (billing_enabled false): sem preço quando prices null e nenhum botão de pagar', async ({ page }) => {
  await prepClean(page);
  await stubF23(page, { billingState: 'beta', pricesVisible: false, enforced: false });

  await page.goto('/assinatura');
  const card = page.getByTestId('subscription-card');
  await expect(card).toHaveAttribute('data-subscription-state', 'beta');
  await expect(card.getByTestId('subscription-beta-banner')).toContainText(
    'A assinatura ainda não está aberta. No beta, quem tem convite usa tudo sem pagar.',
  );
  await expect(card.getByTestId('plan-card-free')).toBeVisible();
  await expect(card.getByTestId('plan-card-pro')).toBeVisible();
  await expect(card.getByTestId('plan-card-business')).toBeVisible();
  // Sem preço e sem botões de pagamento no beta
  await expect(card.locator('[data-testid^="plan-price-"]')).toHaveCount(0);
  await expect(card).not.toContainText('R$');
  await expect(card.getByRole('button', { name: /Assinar|Pagar|Reativar|Gerar cobrança/i })).toHaveCount(0);

  await shotBoth(page, 'beta');
});

test('estado 2b · beta com preços confirmados: mostra os preços do catálogo e nenhum botão de pagar', async ({ page }) => {
  await prepClean(page);
  const { calls } = await stubF23(page, { billingState: 'beta', pricesVisible: true, enforced: false });

  await page.goto('/assinatura');
  const card = page.getByTestId('subscription-card');
  await expect(card).toHaveAttribute('data-subscription-state', 'beta');
  await expect(card).toContainText('Estes são os preços. A cobrança só começa quando as assinaturas abrirem.');
  await expect(card.getByTestId('plan-price-pro')).toContainText('R$ 29,90');
  await expect(card.getByTestId('plan-price-business')).toContainText('R$ 49,90');
  await expect(card.getByTestId('plan-price-free')).toContainText('Sem cobrança mensal');

  await card.getByRole('radio', { name: 'Anual' }).click();
  await expect(card.getByTestId('plan-price-pro')).toContainText('R$ 299,00');
  await expect(card.getByTestId('plan-price-pro')).toContainText('/ano, à vista');
  await expect(card.getByTestId('plan-price-pro')).toContainText('Pagamento único; dá R$ 24,92 por mês');
  await expect(card.getByTestId('plan-price-business')).toContainText('R$ 499,00');

  // Preço visível não abre compra: nenhum botão de pagar e nenhuma chamada de compra
  await expect(card.getByRole('button', { name: /Assinar|Pagar|Reativar|Gerar cobrança|Mudar|Trocar/i })).toHaveCount(0);
  expect(calls.filter((c) => /\/api\/billing\/(checkout|change|cancel)/.test(c.url))).toEqual([]);

  await shotBoth(page, 'beta-precos');
});

test('estado 3 · free com cobrança: mensal ↔ anual, máscara/validação CPF, checkout e link da fatura em nova aba', async ({ page }) => {
  await prepClean(page);
  const { calls } = await stubF23(page, { billingState: 'free_billing', enforced: true });

  await page.goto('/assinatura');
  const card = page.getByTestId('subscription-card');
  await expect(card).toHaveAttribute('data-subscription-state', 'free_billing');
  await expect(card.getByTestId('plan-price-pro')).toContainText('29,90');

  await shotBoth(page, 'free-billing');

  // Troca Mensal -> Anual
  await card.getByRole('radio', { name: 'Anual' }).click();
  await expect(card.getByTestId('plan-price-pro')).toContainText('299,00');
  await expect(card.getByTestId('plan-price-business')).toContainText('499,00');

  // Abre passo de checkout para Pro
  await card.getByRole('button', { name: 'Assinar Pro' }).click();
  const dialog = page.getByTestId('subscription-checkout-dialog');
  await expect(dialog).toBeVisible();

  // Validação local de CPF inválido
  const docInput = dialog.getByLabel('CPF ou CNPJ');
  await docInput.fill('11111111111');
  await expect(docInput).toHaveValue('111.111.111-11');
  await dialog.getByRole('button', { name: 'Gerar cobrança' }).click();
  await expect(dialog.getByRole('alert')).toContainText('CPF inválido');
  expect(calls.filter((c) => c.key === 'billingCheckout')).toHaveLength(0);

  // CPF válido + Pix -> envia POST /api/billing/checkout
  await docInput.fill('52998224725');
  await expect(docInput).toHaveValue('529.982.247-25');
  await dialog.locator('[data-billing-type="PIX"]').click();
  await dialog.getByRole('button', { name: 'Gerar cobrança' }).click();

  await expect(dialog).toHaveCount(0);
  const checkoutCalls = calls.filter((c) => c.key === 'billingCheckout');
  expect(checkoutCalls).toHaveLength(1);
  expect(checkoutCalls[0].body).toEqual({
    plan: 'pro',
    cycle: 'yearly',
    billing_type: 'PIX',
    cpf_cnpj: '52998224725',
  });

  // Mostra "Aguardando pagamento", link <a> em nova aba (nunca form externo) e texto do contrato.
  await expect(card.getByTestId('subscription-awaiting-banner')).toContainText(
    'Assim que o pagamento cair, seu plano liga sozinho.',
  );
  const invoiceLink = card.getByTestId('subscription-invoice-link');
  await expect(invoiceLink).toHaveAttribute('href', F23_INVOICE_URL);
  await expect(invoiceLink).toHaveAttribute('target', '_blank');
  await expect(invoiceLink).toHaveAttribute('rel', /noopener/);
  expect(await page.locator('form[action^="http"]').count()).toBe(0);
});

test('estado 4 · aguardando pagamento: selo, link da fatura e "Já paguei" só recarrega sem liberar sozinho', async ({ page }) => {
  await prepClean(page);
  const { calls } = await stubF23(page, { billingState: 'awaiting_payment', enforced: true });

  await page.goto('/assinatura');
  const card = page.getByTestId('subscription-card');
  await expect(card).toHaveAttribute('data-subscription-state', 'awaiting_payment');
  await expect(card).toContainText('Aguardando pagamento');
  await expect(card.getByTestId('subscription-invoice-link')).toHaveAttribute('href', F23_INVOICE_URL);

  await shotBoth(page, 'aguardando-pagamento');

  const subsBefore = calls.filter((c) => c.key === 'billingSubscription').length;
  await card.getByRole('button', { name: 'Já paguei' }).click();
  await expect.poll(() => calls.filter((c) => c.key === 'billingSubscription').length).toBeGreaterThan(subsBefore);
  // Continua aguardando pagamento (não libera pelo cliente)
  await expect(card).toHaveAttribute('data-subscription-state', 'awaiting_payment');
});

test('estado 5 · ativo: dados, troca de plano e cancelamento em 2 passos com data de Fortaleza', async ({ page }) => {
  await prepClean(page);
  const { calls } = await stubF23(page, { billingState: 'active', enforced: true });

  await page.goto('/assinatura');
  const card = page.getByTestId('subscription-card');
  await expect(card).toHaveAttribute('data-subscription-state', 'active');
  await expect(card.getByTestId('subscription-active-banner')).toContainText('Pro');
  await expect(card.getByTestId('subscription-active-banner')).toContainText('Mensal');
  await expect(card.getByTestId('subscription-active-banner')).toContainText('15/01/2027');
  await expect(card.getByTestId('subscription-invoice-link')).toHaveAttribute('href', F23_INVOICE_URL);

  await shotBoth(page, 'ativo');

  // Trocar plano: Pro -> Business
  await card.getByRole('button', { name: 'Subir para Business' }).click();
  await expect(card.getByTestId('subscription-action-notice')).toContainText('Troca para Business iniciada');
  const changeCalls = calls.filter((c) => c.key === 'billingChange');
  expect(changeCalls).toHaveLength(1);
  expect(changeCalls[0].body).toEqual({ plan: 'business', cycle: 'monthly' });

  // Cancelamento em 2 passos dizendo até quando segue liberado
  await card.getByRole('button', { name: 'Cancelar assinatura' }).click();
  const cancelDialog = page.getByTestId('subscription-cancel-dialog');
  await expect(cancelDialog).toContainText('Passo 1 de 2');
  await expect(cancelDialog).toContainText('15/01/2027');
  await cancelDialog.getByRole('button', { name: 'Continuar cancelamento' }).click();
  await expect(cancelDialog).toContainText('Passo 2 de 2');
  await cancelDialog.getByRole('button', { name: 'Confirmar cancelamento' }).click();

  await expect(cancelDialog).toHaveCount(0);
  expect(calls.filter((c) => c.key === 'billingCancel')).toHaveLength(1);
  await expect(card).toHaveAttribute('data-subscription-state', 'canceled');
  await expect(card.getByTestId('subscription-canceled-banner')).toContainText('Cancelado · liberado até 15/01/2027');
});

test('estado 6 · past_due em carência: aviso âmbar com data do fim da carência e link da fatura', async ({ page }) => {
  await prepClean(page);
  await stubF23(page, { billingState: 'past_due', enforced: true });

  await page.goto('/assinatura');
  const card = page.getByTestId('subscription-card');
  await expect(card).toHaveAttribute('data-subscription-state', 'past_due');
  const banner = card.getByTestId('subscription-past-due-banner');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('19/12/2026');
  await expect(banner.getByTestId('subscription-invoice-link')).toHaveAttribute('href', F23_INVOICE_URL);

  await shotBoth(page, 'past-due');
});

test('estado 7 · caiu para Free (read_only): aviso com módulos guardados e reativar', async ({ page }) => {
  await prepClean(page);
  await stubF23(page, { billingState: 'read_only', enforced: true });

  await page.goto('/assinatura');
  const card = page.getByTestId('subscription-card');
  await expect(card).toHaveAttribute('data-subscription-state', 'read_only');
  const banner = card.getByTestId('subscription-readonly-banner');
  await expect(banner).toContainText(
    'Seus dados de Negócios, CRM e Conteúdo estão guardados e visíveis; para editar de novo, reative o Business.',
  );
  await expect(banner.getByRole('button', { name: 'Reativar Business' })).toBeVisible();

  await shotBoth(page, 'read-only');
});

test('estado 8 · cancelado com período: exibe data limite e botão Reativar abre checkout', async ({ page }) => {
  await prepClean(page);
  await stubF23(page, { billingState: 'canceled', enforced: true });

  await page.goto('/assinatura');
  const card = page.getByTestId('subscription-card');
  await expect(card).toHaveAttribute('data-subscription-state', 'canceled');
  const banner = card.getByTestId('subscription-canceled-banner');
  await expect(banner).toContainText('Cancelado · liberado até 15/01/2027');

  await shotBoth(page, 'cancelado');

  await banner.getByRole('button', { name: 'Reativar' }).click();
  await expect(page.getByTestId('subscription-checkout-dialog')).toBeVisible();
});
