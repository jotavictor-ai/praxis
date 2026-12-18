// @ts-check
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { latestRelease } from '../src/data/changelog.js';
import {
  F23_BOLETO_LINE,
  F23_BOLETO_URL,
  F23_INVOICE_URL,
  F23_PIX_PAYLOAD,
  F23_RECEIPT_URL,
  stubF23,
} from './f23-stubs.js';

const BASE = process.env.PRAXIS_E2E_BASE || '';
test.skip(!BASE || /dopraxis\.(vercel\.app|app)|onepraxis\.app/i.test(BASE), 'Defina PRAXIS_E2E_BASE local (nunca produção).');

const PRINTS_DIR = '.agent-context/prints';
const FORBIDDEN_TERMS_RE = /\b(mcp|api|token|endpoint|webhook|preset|firebase|asaas|json|oauth|402|entitlement)\b/gi;

async function prepClean(page) {
  await page.addInitScript((id) => {
    localStorage.setItem('praxis:last-seen-release', id);
    localStorage.setItem('praxis:pwa-install-dismissed', '1');
    // Clipboard mockado em memória para testar feedback de cópia sem depender de permissão do SO.
    try {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text) => {
            window.__copiedText = text;
          },
        },
      });
    } catch {
      // ok
    }
  }, latestRelease.id);
}

async function assertCleanSurface(page, label, viewports = [
  { width: 360, height: 800 },
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  for (const vp of viewports) {
    await page.setViewportSize(vp);
    const check = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      text: document.body.innerText || '',
    }));
    expect(check.scrollWidth, `${label} (${vp.width}px): sem rolagem lateral`).toBeLessThanOrEqual(check.clientWidth);
    const jargon = [...check.text.matchAll(FORBIDDEN_TERMS_RE)].map((m) => m[0]);
    expect(jargon, `${label} (${vp.width}px): sem termo técnico`).toEqual([]);
    expect(/[\u2014\u2013]/.test(check.text), `${label} (${vp.width}px): sem travessão`).toBe(false);
  }
}

test('checkout Pix: QR Code visível, copia e cola, copiar e "Já paguei" só recarrega', async ({ page }) => {
  await prepClean(page);
  const { calls } = await stubF23(page, { billingState: 'free_billing', enforced: true });

  await page.goto('/assinatura');
  const card = page.getByTestId('subscription-card');
  await expect(card).toHaveAttribute('data-subscription-state', 'free_billing');

  // Alterna para Anual à vista: confere "Pagamento único", economia em reais e ausência de "12x".
  await card.getByRole('radio', { name: 'Anual' }).click();
  await expect(card.getByTestId('plan-price-pro')).toContainText('Pagamento único');
  await expect(card.getByTestId('plan-savings-pro')).toContainText('Economize R$ 59,80');
  await expect(card.getByTestId('plan-savings-business')).toContainText('Economize R$ 99,80');
  await expect(card).not.toContainText(/12x|parcel/i);

  await card.getByRole('button', { name: 'Assinar Pro' }).click();
  const dialog = page.getByTestId('subscription-checkout-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('pagamento único à vista, sem parcelamento');

  await dialog.getByLabel('CPF ou CNPJ').fill('52998224725');
  await dialog.locator('[data-billing-type="PIX"]').click();
  await dialog.getByRole('button', { name: 'Gerar cobrança' }).click();
  await expect(dialog).toHaveCount(0);

  await expect(card).toHaveAttribute('data-subscription-state', 'awaiting_payment');
  const pixBox = card.getByTestId('pix-payment-box');
  await expect(pixBox).toBeVisible();

  const qr = pixBox.getByTestId('pix-qr-image');
  await expect(qr).toBeVisible();
  await expect(qr).toHaveAttribute('src', /^data:image\/png;base64,/);
  expect(await qr.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);

  await expect(pixBox.getByTestId('pix-copy-payload')).toHaveValue(F23_PIX_PAYLOAD);
  await pixBox.getByTestId('pix-copy-button').click();
  await expect(pixBox.getByTestId('pix-copy-button')).toContainText('Código Pix copiado');
  expect(await page.evaluate(() => window.__copiedText)).toBe(F23_PIX_PAYLOAD);

  mkdirSync(PRINTS_DIR, { recursive: true });
  await assertCleanSurface(page, 'checkout-pix');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${PRINTS_DIR}/pc-f-pix-390.png` });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: `${PRINTS_DIR}/pc-f-pix-1440.png` });

  const beforeSub = calls.filter((c) => c.key === 'billingSubscription').length;
  await card.getByRole('button', { name: 'Já paguei' }).click();
  await expect.poll(() => calls.filter((c) => c.key === 'billingSubscription').length).toBeGreaterThan(beforeSub);
  await expect(card).toHaveAttribute('data-subscription-state', 'awaiting_payment');
});

test('checkout Boleto: linha digitável copiável e link seguro do boleto', async ({ page }) => {
  await prepClean(page);
  await stubF23(page, { billingState: 'free_billing', enforced: true });

  await page.goto('/assinatura');
  const card = page.getByTestId('subscription-card');
  await card.getByRole('button', { name: 'Assinar Pro' }).click();

  const dialog = page.getByTestId('subscription-checkout-dialog');
  await dialog.getByLabel('CPF ou CNPJ').fill('52998224725');
  await dialog.locator('[data-billing-type="BOLETO"]').click();
  await dialog.getByRole('button', { name: 'Gerar cobrança' }).click();
  await expect(dialog).toHaveCount(0);

  const boletoBox = card.getByTestId('boleto-payment-box');
  await expect(boletoBox).toBeVisible();
  await expect(boletoBox.getByTestId('boleto-line')).toContainText(F23_BOLETO_LINE);
  await boletoBox.getByTestId('boleto-copy-button').click();
  await expect(boletoBox.getByTestId('boleto-copy-button')).toContainText('Linha digitável copiada');
  expect(await page.evaluate(() => window.__copiedText)).toBe(F23_BOLETO_LINE);

  const pdfLink = boletoBox.getByTestId('boleto-pdf-link');
  await expect(pdfLink).toHaveAttribute('href', F23_BOLETO_URL);
  await expect(pdfLink).toHaveAttribute('target', '_blank');
  await expect(pdfLink).toHaveAttribute('rel', /noopener/);

  await assertCleanSurface(page, 'checkout-boleto');
});

test('checkout Cartão: abre página segura em nova aba e nunca pede número de cartão na Praxis', async ({ page }) => {
  await prepClean(page);
  await stubF23(page, { billingState: 'free_billing', enforced: true });

  await page.goto('/assinatura');
  const card = page.getByTestId('subscription-card');
  await card.getByRole('button', { name: 'Assinar Business' }).click();

  const dialog = page.getByTestId('subscription-checkout-dialog');
  await dialog.getByLabel('CPF ou CNPJ').fill('52998224725');
  await dialog.locator('[data-billing-type="CREDIT_CARD"]').click();
  // Nenhum campo de número de cartão ou CVV no formulário da Praxis.
  await expect(dialog.locator('input[name*="card" i], input[name*="cvv" i], input[autocomplete*="cc-" i]')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Gerar cobrança' }).click();
  await expect(dialog).toHaveCount(0);

  const cardBox = card.getByTestId('card-payment-box');
  await expect(cardBox).toBeVisible();
  await expect(cardBox).toContainText('A Praxis não pede nem guarda dados do seu cartão');
  const secureLink = cardBox.getByTestId('subscription-invoice-link');
  await expect(secureLink).toHaveAttribute('href', F23_INVOICE_URL);
  await expect(secureLink).toHaveAttribute('target', '_blank');
  await expect(secureLink).toHaveAttribute('rel', /noopener/);
  expect(await page.locator('form[action^="http"]').count()).toBe(0);

  await assertCleanSurface(page, 'checkout-cartao');
});

test('upgrade com cobrança da diferença, histórico de recibos e cancelamento em 2 passos', async ({ page }) => {
  await prepClean(page);
  await stubF23(page, {
    billingState: 'active',
    enforced: true,
    payments: [
      {
        id: 'pay_paid_1',
        value_cents: 2990,
        date: '2026-12-15',
        due_date: '2026-12-15',
        paid_at: '2026-12-15',
        billing_type: 'PIX',
        status: 'RECEIVED',
        description: 'Praxis Pro (Mensal)',
        invoice_url: F23_INVOICE_URL,
        receipt_url: F23_RECEIPT_URL,
      },
    ],
  });

  await page.goto('/assinatura');
  const card = page.getByTestId('subscription-card');
  await expect(card).toHaveAttribute('data-subscription-state', 'active');

  // Histórico de pagamentos e recibos visível
  const paymentsCard = card.getByTestId('subscription-payments-card');
  await expect(paymentsCard).toBeVisible();
  await expect(paymentsCard).toContainText('R$ 29,90');
  await expect(paymentsCard).toContainText('15/12/2026');
  await expect(paymentsCard).toContainText('Pix');
  await expect(paymentsCard).toContainText('Pago');
  const receiptLink = paymentsCard.getByTestId('payment-receipt-link');
  await expect(receiptLink).toHaveAttribute('href', F23_RECEIPT_URL);
  await expect(receiptLink).toHaveAttribute('target', '_blank');

  // Upgrade Pro -> Business mostra cobrança da diferença com Pix na tela
  await card.getByRole('button', { name: 'Subir para Business' }).click();
  await expect(card.getByTestId('pix-payment-box')).toBeVisible();
  await expect(card.getByTestId('pending-payment-value')).toContainText('R$ 15,00');

  mkdirSync(PRINTS_DIR, { recursive: true });
  await assertCleanSurface(page, 'upgrade-e-recibos');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: `${PRINTS_DIR}/pc-f-recibos-1440.png` });

  // Cancelamento em 2 passos
  await card.getByRole('button', { name: 'Cancelar assinatura' }).click();
  const cancelDialog = page.getByTestId('subscription-cancel-dialog');
  await cancelDialog.getByRole('button', { name: 'Continuar cancelamento' }).click();
  await cancelDialog.getByRole('button', { name: 'Confirmar cancelamento' }).click();
  await expect(card).toHaveAttribute('data-subscription-state', 'canceled');
});

test('Founders e Beta: avisos honestos e zero botão de pagar', async ({ page }) => {
  await prepClean(page);
  await stubF23(page, { billingState: 'founder', enforced: true });

  await page.goto('/assinatura');
  const card = page.getByTestId('subscription-card');
  await expect(card).toHaveAttribute('data-subscription-state', 'founder');
  await expect(card.getByTestId('subscription-founder-banner')).toHaveText('Founders · tudo liberado');
  await expect(card.getByRole('button', { name: /Assinar|Pagar|Reativar|Cancelar|Mudar/i })).toHaveCount(0);
  await assertCleanSurface(page, 'founders');

  mkdirSync(PRINTS_DIR, { recursive: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${PRINTS_DIR}/pc-f-founders-390.png` });

  // Beta com cobrança desligada: mostra preços mas zero botão de pagar
  await page.unroute('**/api/**');
  await stubF23(page, { billingState: 'beta', pricesVisible: true, enforced: false });
  await page.goto('/assinatura');
  await expect(card).toHaveAttribute('data-subscription-state', 'beta');
  await expect(card.getByTestId('subscription-beta-banner')).toContainText(
    'A assinatura ainda não está aberta. No beta, quem tem convite usa tudo sem pagar.',
  );
  await expect(card.getByRole('button', { name: /Assinar|Pagar|Reativar|Cancelar|Mudar|Gerar cobrança/i })).toHaveCount(0);
  await assertCleanSurface(page, 'beta-honesto');
});
