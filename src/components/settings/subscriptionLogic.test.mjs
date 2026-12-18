import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveSubscriptionViewState,
  describePlanAction,
  formatBrlCents,
  formatFortalezaDate,
  paymentMethodLabel,
  paymentStatusMeta,
  safeInvoiceUrl,
  safePixQrDataUrl,
  yearlyDiscountPercent,
  yearlySavingsCents,
} from './subscriptionLogic.js';

test('formatFortalezaDate converte datas ISO e YYYY-MM-DD no fuso de Fortaleza', () => {
  // 2027-01-16T01:30:00Z ainda é 15/01/2027 às 22:30 em Fortaleza.
  assert.equal(formatFortalezaDate('2027-01-16T01:30:00Z'), '15/01/2027');
  assert.equal(formatFortalezaDate('2027-01-15'), '15/01/2027');
  assert.equal(formatFortalezaDate(null), '');
  assert.equal(formatFortalezaDate('invalida'), '');
});

test('formatação de centavos e cálculo de desconto anual sem hardcode', () => {
  assert.equal(formatBrlCents(0), 'Grátis');
  assert.match(formatBrlCents(2990), /29,90/);
  assert.match(formatBrlCents(29900), /299,00/);
  assert.equal(formatBrlCents(null), null);

  assert.equal(yearlyDiscountPercent({ monthly_cents: 2990, yearly_cents: 29900 }), 17);
  assert.equal(yearlyDiscountPercent(null), null);

  assert.equal(yearlySavingsCents({ monthly_cents: 2990, yearly_cents: 29900 }), 5980);
  assert.equal(yearlySavingsCents({ monthly_cents: 4990, yearly_cents: 49900 }), 9980);
  assert.equal(yearlySavingsCents({ monthly_cents: 0, yearly_cents: 0 }), null);
  assert.equal(yearlySavingsCents(null), null);
});

test('safePixQrDataUrl, paymentMethodLabel e paymentStatusMeta sanitizam dados de cobrança e recibo', () => {
  assert.equal(safePixQrDataUrl('iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(safePixQrDataUrl('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(safePixQrDataUrl('data:image/svg+xml;base64,PHN2Zz4='), null);
  assert.equal(safePixQrDataUrl('javascript:alert(1)'), null);
  assert.equal(safePixQrDataUrl(''), null);

  assert.equal(paymentMethodLabel('PIX'), 'Pix');
  assert.equal(paymentMethodLabel('CREDIT_CARD'), 'Cartão de crédito');
  assert.equal(paymentMethodLabel('BOLETO'), 'Boleto');
  assert.equal(paymentMethodLabel('OUTRO'), 'Pagamento');

  assert.deepEqual(paymentStatusMeta('CONFIRMED'), { label: 'Pago', tone: 'success', paid: true });
  assert.deepEqual(paymentStatusMeta('RECEIVED'), { label: 'Pago', tone: 'success', paid: true });
  assert.deepEqual(paymentStatusMeta('PENDING'), { label: 'Aguardando', tone: 'warning', paid: false });
  assert.deepEqual(paymentStatusMeta('OVERDUE'), { label: 'Em atraso', tone: 'danger', paid: false });
  assert.deepEqual(paymentStatusMeta('REFUNDED'), { label: 'Estornado', tone: 'neutral', paid: false });
});

test("safeInvoiceUrl aceita só https do Asaas", () => {
  assert.equal(safeInvoiceUrl('https://sandbox.asaas.com/i/123'), 'https://sandbox.asaas.com/i/123');
  assert.equal(safeInvoiceUrl('javascript:alert(1)'), null);
  assert.equal(safeInvoiceUrl(''), null);
  assert.equal(safeInvoiceUrl('https://www.asaas.com/i/abc'), 'https://www.asaas.com/i/abc');
  assert.equal(safeInvoiceUrl('http://sandbox.asaas.com/i/123'), null);
  assert.equal(safeInvoiceUrl('https://asaas.com.evil.example/i/1'), null);
  assert.equal(safeInvoiceUrl('https://evilasaas.com/i/1'), null);
  assert.equal(safeInvoiceUrl('https://user@sandbox.asaas.com/i/1'), null);
});

test('deriveSubscriptionViewState cobre todos os 8 estados da seção 8 do FROZEN', () => {
  assert.equal(
    deriveSubscriptionViewState({ user: { legacy_owner: true } }),
    'interno',
  );
  assert.equal(
    deriveSubscriptionViewState({ user: { is_demo: true } }),
    'demo',
  );
  assert.equal(
    deriveSubscriptionViewState({
      user: { legacy_owner: false, is_founder: true },
      subscription: { billing_enabled: false, is_founder: true, access: { plan: 'business', effective_plan: 'business', status: 'active', reason: 'founder' } },
    }),
    'founder',
  );
  assert.equal(
    deriveSubscriptionViewState({
      user: { legacy_owner: false },
      subscription: { billing_enabled: true, is_founder: true, access: { plan: 'business', effective_plan: 'business', status: 'active', reason: 'founder' } },
    }),
    'founder',
  );
  assert.equal(
    deriveSubscriptionViewState({
      user: { legacy_owner: false },
      subscription: { billing_enabled: false, access: { plan: 'free', effective_plan: 'free', status: 'active' } },
    }),
    'beta',
  );
  assert.equal(
    deriveSubscriptionViewState({
      subscription: { billing_enabled: true, access: { plan: 'free', effective_plan: 'free', status: 'active' } },
    }),
    'free_billing',
  );
  assert.equal(
    deriveSubscriptionViewState({
      subscription: {
        billing_enabled: true,
        access: { plan: 'free', effective_plan: 'free', status: 'active', pending_plan: 'pro' },
      },
    }),
    'awaiting_payment',
  );
  assert.equal(
    deriveSubscriptionViewState({
      subscription: {
        billing_enabled: true,
        access: { plan: 'pro', effective_plan: 'pro', status: 'active', cancel_at_period_end: false },
      },
    }),
    'active',
  );
  assert.equal(
    deriveSubscriptionViewState({
      subscription: {
        billing_enabled: true,
        access: { plan: 'pro', effective_plan: 'pro', status: 'past_due', grace_ends_at: '2027-01-22T23:59:59Z' },
      },
    }),
    'past_due',
  );
  assert.equal(
    deriveSubscriptionViewState({
      subscription: {
        billing_enabled: true,
        access: { plan: 'business', effective_plan: 'free', status: 'past_due', read_only: ['crm', 'business'] },
      },
    }),
    'read_only',
  );
  assert.equal(
    deriveSubscriptionViewState({
      subscription: {
        billing_enabled: true,
        access: { plan: 'pro', effective_plan: 'pro', status: 'canceled', cancel_at_period_end: true, paid_until: '2027-02-01T23:59:59Z' },
      },
    }),
    'canceled',
  );

  assert.equal(
    describePlanAction({ targetPlanId: 'pro', currentPlanId: 'free', targetCycle: 'monthly', currentCycle: null, viewState: 'free_billing' }),
    'Assinar Pro',
  );
  assert.equal(
    describePlanAction({ targetPlanId: 'business', currentPlanId: 'pro', targetCycle: 'monthly', currentCycle: 'monthly', viewState: 'active' }),
    'Subir para Business',
  );
  assert.equal(
    describePlanAction({ targetPlanId: 'pro', currentPlanId: 'pro', targetCycle: 'monthly', currentCycle: 'monthly', viewState: 'canceled' }),
    'Reativar Pro',
  );
  // PCF-1: quem está no anual sobe de plano só no anual.
  assert.equal(
    describePlanAction({ targetPlanId: 'business', currentPlanId: 'pro', targetCycle: 'monthly', currentCycle: 'yearly', viewState: 'active' }),
    'Subir para Business no anual',
  );
  assert.equal(
    describePlanAction({ targetPlanId: 'pro', currentPlanId: 'pro', targetCycle: 'monthly', currentCycle: 'monthly', viewState: 'canceled' }),
    'Reativar Pro',
  );
});
