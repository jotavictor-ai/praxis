import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveSubscriptionViewState,
  describePlanAction,
  formatBrlCents,
  formatFortalezaDate,
  safeInvoiceUrl,
  yearlyDiscountPercent,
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
});
