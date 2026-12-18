/**
 * Fase F · Unidade 2: Checkout completo no servidor (Asaas simulado via fetch injetado).
 * Cobre Pix (QR + copia e cola), boleto (linha digitável + link), cartão (só link Asaas, nunca número),
 * mensal (assinatura), anual à vista (cobrança única sem parcelamento, libera 12 meses),
 * troca com diferença e downgrade no fim do período, cancelamento mensal e anual,
 * recibos (GET /api/billing/payments só da própria conta) e idempotência em toda chamada de compra.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { CNPJ, CPF, montarCobranca } from './test-support/billingApp.mjs';
import { createAsaasClient } from './lib/billing/asaasClient.js';
import { resolveAccess } from './lib/entitlements.js';

const NOW = Date.parse('2027-03-10T15:00:00.000Z'); // 12:00 em Fortaleza
const DAY = 24 * 60 * 60 * 1000;
const fimDoDia = (ymd) => new Date(Date.parse(`${ymd}T23:59:59.999-03:00`)).toISOString();
const checkout = (extra = {}) => ({ plan: 'pro', cycle: 'monthly', billing_type: 'PIX', cpf_cnpj: CPF, ...extra });

let seq = 0;
const novoEvento = () => `evt_u2_${String(++seq).padStart(4, '0')}`;

async function confirmarNoWebhook(ctx, paymentId, status = 'CONFIRMED') {
  const pay = ctx.fake.setPayment(paymentId, { status });
  const res = await ctx.webhookCall({
    id: novoEvento(),
    event: status === 'RECEIVED' ? 'PAYMENT_RECEIVED' : 'PAYMENT_CONFIRMED',
    payment: { id: pay.id, subscription: pay.subscription, customer: pay.customer },
  });
  assert.equal(res.status, 200, res.text);
  return res;
}

test('Pix: checkout devolve QR em base64, copia e cola e vencimento; GET /subscription mantém pending_payment', async (t) => {
  const ctx = await montarCobranca(t, { now: NOW });
  const res = await ctx.call('u-bia', 'POST', '/api/billing/checkout', checkout({ billing_type: 'PIX' }));
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.billing_type, 'PIX');
  assert.equal(res.json.value_cents, 2990);
  assert.match(res.json.payment_id, /^pay_/);
  assert.match(res.json.invoice_url, /^https:\/\/sandbox\.asaas\.com\/i\/pay_/);
  assert.ok(res.json.pix?.encoded_image, 'devolve imagem QR');
  assert.match(res.json.pix?.payload, /^000201/, 'devolve código copia e cola Pix');
  assert.ok(res.json.pix?.expiration_date);
  assert.equal(res.json.boleto, null);

  const sub = await ctx.call('u-bia', 'GET', '/api/billing/subscription');
  assert.equal(sub.status, 200);
  assert.equal(sub.json.pending_payment?.payment_id, res.json.payment_id);
  assert.equal(sub.json.pending_payment?.billing_type, 'PIX');
  assert.equal(sub.json.pending_payment?.pix?.payload, res.json.pix.payload);
});

test('Boleto: checkout devolve linha digitável, link do boleto e vencimento; GET /subscription mantém boleto', async (t) => {
  const ctx = await montarCobranca(t, { now: NOW });
  const res = await ctx.call('u-bia', 'POST', '/api/billing/checkout', checkout({ billing_type: 'BOLETO' }));
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.billing_type, 'BOLETO');
  assert.equal(res.json.pix, null);
  assert.match(res.json.boleto?.identification_field, /^\d{5}\.\d{5}/);
  assert.match(res.json.boleto?.bank_slip_url, /^https:\/\/sandbox\.asaas\.com\/b\/pdf\/pay_/);
  assert.equal(res.json.boleto?.due_date, '2027-03-10');

  const sub = await ctx.call('u-bia', 'GET', '/api/billing/subscription');
  assert.equal(sub.status, 200);
  assert.equal(sub.json.pending_payment?.boleto?.identification_field, res.json.boleto.identification_field);
  assert.equal(sub.json.pending_payment?.boleto?.bank_slip_url, res.json.boleto.bank_slip_url);
});

test('Cartão: checkout abre link seguro do Asaas e recusa qualquer dado de cartão enviado ao servidor', async (t) => {
  const ctx = await montarCobranca(t, { now: NOW });
  const numeroProibido = '4111111111111111';
  for (const extra of [
    { creditCard: { number: numeroProibido } },
    { card_number: numeroProibido },
    { cardNumber: numeroProibido },
    { cvv: '123' },
  ]) {
    const blocked = await ctx.call('u-bia', 'POST', '/api/billing/checkout', checkout({ billing_type: 'CREDIT_CARD', ...extra }));
    assert.equal(blocked.status, 400, JSON.stringify(extra));
    assert.equal(blocked.json.code, 'card_data_forbidden');
  }
  assert.equal(ctx.fake.calls.length, 0);
  assert.equal(ctx.logs.join('\n').includes(numeroProibido), false);

  const ok = await ctx.call('u-bia', 'POST', '/api/billing/checkout', checkout({ billing_type: 'CREDIT_CARD' }));
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.json.billing_type, 'CREDIT_CARD');
  assert.match(ok.json.invoice_url, /^https:\/\/sandbox\.asaas\.com\/i\/pay_/);
  assert.equal(ok.json.pix, null);
  assert.equal(ok.json.boleto, null);
});

test('Anual à vista: cria cobrança única POST /payments (NUNCA assinatura nem parcelamento) e libera 12 meses', async (t) => {
  const ctx = await montarCobranca(t, { now: NOW });

  // Qualquer tentativa de parcelar anual é recusada na entrada.
  for (const extra of [{ installmentCount: 12 }, { installment_count: 12 }, { installments: 6 }, { parcelas: 12 }]) {
    const negado = await ctx.call('u-bia', 'POST', '/api/billing/checkout', checkout({ cycle: 'yearly', ...extra }));
    assert.equal(negado.status, 400, JSON.stringify(extra));
    assert.equal(negado.json.code, 'installments_not_allowed');
  }
  assert.equal(ctx.fake.calls.length, 0);

  // Trava no cliente Asaas impede passar parcelamento mesmo por chamada interna (sabotagem).
  const asaas = createAsaasClient({ fetch: ctx.fake.fetch, config: () => ({ apiKey: 'k', baseUrl: 'https://api-sandbox.asaas.com/v3' }) });
  await assert.rejects(() => asaas.createPayment({ customer: 'cus_1', billingType: 'PIX', value: 299, dueDate: '2027-03-10', installmentCount: 12 }));
  await assert.rejects(() => asaas.createPayment({ customer: 'cus_1', billingType: 'PIX', value: 299, dueDate: '2027-03-10', installmentValue: 24.92 }));

  const res = await ctx.call('u-bia', 'POST', '/api/billing/checkout', checkout({ plan: 'pro', cycle: 'yearly', billing_type: 'PIX' }));
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.cycle, 'yearly');
  assert.equal(res.json.value_cents, 29900);
  assert.equal(ctx.fake.count('POST', '/subscriptions'), 0, 'anual à vista NÃO cria assinatura');
  assert.equal(ctx.fake.count('POST', '/payments'), 1, 'anual à vista cria uma cobrança única');

  const reqPayment = ctx.fake.calls.find((c) => c.method === 'POST' && c.path === '/payments').body;
  assert.equal(reqPayment.value, 299);
  assert.equal(reqPayment.installmentCount, undefined);
  assert.equal(reqPayment.installmentValue, undefined);
  assert.equal(reqPayment.totalValue, undefined);

  const antes = ctx.conta('u-bia');
  assert.equal(antes.asaas_subscription_id, null);
  assert.equal(antes.asaas_pending_payment_id, res.json.payment_id);
  assert.equal(antes.plan, null, 'ainda não liberado antes do pagamento');

  // Webhook confirma o pagamento único e libera 12 meses.
  await confirmarNoWebhook(ctx, res.json.payment_id);
  const depois = ctx.conta('u-bia');
  assert.equal(depois.plan, 'pro');
  assert.equal(depois.billing_cycle, 'yearly');
  assert.equal(depois.plan_status, 'active');
  assert.equal(depois.asaas_pending_payment_id, null);
  assert.equal(depois.pending_plan, null);
  assert.equal(depois.paid_until, fimDoDia('2028-03-10'), 'libera exatamente 12 meses');
  const access = resolveAccess(depois, { now: NOW, enforcement: true });
  assert.equal(access.effective_plan, 'pro');
});

test('Anual parcelado forjado no webhook é ignorado e nunca libera 12 meses', async (t) => {
  const ctx = await montarCobranca(t, { now: NOW });
  const res = await ctx.call('u-bia', 'POST', '/api/billing/checkout', checkout({ plan: 'pro', cycle: 'yearly' }));
  assert.equal(res.status, 200);
  ctx.fake.setPayment(res.json.payment_id, { status: 'CONFIRMED', installment: 'inst_123', installmentCount: 12, value: 299 });
  const hook = await ctx.webhookCall({
    id: novoEvento(),
    event: 'PAYMENT_CONFIRMED',
    payment: { id: res.json.payment_id, customer: ctx.conta('u-bia').asaas_customer_id },
  });
  assert.equal(hook.status, 200);
  assert.equal(ctx.conta('u-bia').plan, null, 'pagamento parcelado não libera plano');
});

test('Troca: upgrade cobra a diferença e só libera após pagamento; downgrade vale no fim do período; anual pode trocar e cancelar', async (t) => {
  const ctx = await montarCobranca(t, { now: NOW });
  ctx.state.env = { ...ctx.state.env, PRAXIS_PLAN_ENFORCEMENT: '1' };

  // 1. Pro mensal ativo com 15 dias restantes (metade do mês)
  const first = await ctx.call('u-bia', 'POST', '/api/billing/checkout', checkout({ plan: 'pro', cycle: 'monthly', billing_type: 'PIX' }));
  assert.equal(first.status, 200);
  await confirmarNoWebhook(ctx, first.json.payment_id);
  const proSub = ctx.conta('u-bia').asaas_subscription_id;
  // Avança 15 dias (metade do período de 30 dias até 10/04)
  ctx.state.now = Date.parse('2027-03-26T15:00:00.000Z');

  // Upgrade para Business mensal -> gera cobrança avulsa da diferença proporcional (~R$ 10), sem liberar ainda
  const up = await ctx.call('u-bia', 'POST', '/api/billing/change', { plan: 'business', cycle: 'monthly', billing_type: 'PIX' });
  assert.equal(up.status, 200, up.text);
  assert.equal(up.json.scheduled, 'now_after_payment');
  assert.equal(up.json.access.effective_plan, 'pro', 'segue Pro até pagar a diferença');
  assert.ok(up.json.payment_id, 'devolve id da cobrança da diferença');
  assert.ok(up.json.value_cents >= 500 && up.json.value_cents < 2000, `diferença proporcional esperada: ${up.json.value_cents}`);
  assert.ok(up.json.pix?.payload, 'devolve Pix para pagar a diferença');
  assert.equal(ctx.fake.subscriptions.get(proSub).value, 29.9, 'não altera valor da assinatura mensal antes de pagar a diferença');

  // Confirma pagamento da diferença -> promove para Business e atualiza assinatura mensal para R$ 49,90
  await confirmarNoWebhook(ctx, up.json.payment_id);
  assert.equal(ctx.conta('u-bia').plan, 'business');
  assert.equal(ctx.conta('u-bia').pending_plan, null);
  assert.equal(ctx.fake.subscriptions.get(proSub).value, 49.9, 'próxima mensalidade já ajustada para Business');

  // 2. Downgrade Business mensal -> Pro mensal: vale só no fim do período pago
  const down = await ctx.call('u-bia', 'POST', '/api/billing/change', { plan: 'pro', cycle: 'monthly' });
  assert.equal(down.status, 200, down.text);
  assert.equal(down.json.scheduled, 'at_period_end');
  assert.equal(down.json.access.effective_plan, 'business');
  assert.equal(ctx.conta('u-bia').pending_plan, 'pro');

  // 3. Upgrade mensal -> anual à vista (Caio): cobra diferença descontando crédito e cancela assinatura mensal ao confirmar
  const caioFirst = await ctx.call('u-caio', 'POST', '/api/billing/checkout', checkout({ plan: 'pro', cycle: 'monthly', cpf_cnpj: CNPJ }));
  await confirmarNoWebhook(ctx, caioFirst.json.payment_id);
  const caioSub = ctx.conta('u-caio').asaas_subscription_id;
  const toYearly = await ctx.call('u-caio', 'POST', '/api/billing/change', { plan: 'pro', cycle: 'yearly', billing_type: 'PIX' });
  assert.equal(toYearly.status, 200, toYearly.text);
  assert.equal(toYearly.json.scheduled, 'now_after_payment');
  assert.ok(toYearly.json.value_cents < 29900 && toYearly.json.value_cents >= 26900, `desconta crédito do mês: ${toYearly.json.value_cents}`);
  assert.equal(ctx.fake.subscriptions.get(caioSub).deleted, false, 'mantém mensal até pagar o anual');
  await confirmarNoWebhook(ctx, toYearly.json.payment_id);
  assert.equal(ctx.conta('u-caio').billing_cycle, 'yearly');
  assert.equal(ctx.conta('u-caio').asaas_subscription_id, null);
  assert.equal(ctx.fake.subscriptions.get(caioSub).deleted, true, 'cancela assinatura mensal após confirmar anual à vista');

  // 4. Anual à vista (sem assinatura): pode cancelar mantendo paid_until
  const subAnual = await ctx.call('u-caio', 'GET', '/api/billing/subscription');
  assert.equal(subAnual.json.can_cancel, true);
  assert.equal(subAnual.json.can_change, true);
  const cancelAnual = await ctx.call('u-caio', 'POST', '/api/billing/cancel');
  assert.equal(cancelAnual.status, 200, cancelAnual.text);
  assert.equal(cancelAnual.json.access.cancel_at_period_end, true);
  assert.equal(cancelAnual.json.access.effective_plan, 'pro', 'segue liberado até paid_until');
});

test('PCF-1 (Argos): Pro anual não sobe para Business mensal pelo mínimo; sobe para Business anual pagando a diferença proporcional', async (t) => {
  const ctx = await montarCobranca(t, { now: NOW });
  const anual = await ctx.call('u-bia', 'POST', '/api/billing/checkout', checkout({ plan: 'pro', cycle: 'yearly', billing_type: 'PIX' }));
  assert.equal(anual.status, 200, anual.text);
  await confirmarNoWebhook(ctx, anual.json.payment_id);
  assert.equal(ctx.conta('u-bia').billing_cycle, 'yearly');
  const paidUntilAntes = ctx.conta('u-bia').paid_until;
  const pagamentosAntes = ctx.fake.count('POST', '/payments');

  // O furo: Business mensal a partir do Pro anual cobrava o mínimo (R$ 5) e mantinha 12 meses de Business.
  const mensal = await ctx.call('u-bia', 'POST', '/api/billing/change', { plan: 'business', cycle: 'monthly', billing_type: 'PIX' });
  assert.equal(mensal.status, 409, mensal.text);
  assert.equal(mensal.json.code, 'annual_upgrade_only');
  assert.equal(ctx.fake.count('POST', '/payments'), pagamentosAntes, 'nenhuma cobrança criada');
  assert.equal(ctx.conta('u-bia').plan, 'pro');

  // O caminho certo: Business anual, diferença do tempo que falta (perto de R$ 200 com o ano inteiro pela frente).
  const certo = await ctx.call('u-bia', 'POST', '/api/billing/change', { plan: 'business', cycle: 'yearly', billing_type: 'PIX' });
  assert.equal(certo.status, 200, certo.text);
  assert.ok(certo.json.value_cents >= 19000 && certo.json.value_cents <= 20000, `diferença proporcional: ${certo.json.value_cents}`);
  await confirmarNoWebhook(ctx, certo.json.payment_id);
  assert.equal(ctx.conta('u-bia').plan, 'business');
  assert.equal(ctx.conta('u-bia').paid_until, paidUntilAntes, 'a diferença não estica o período pago');
});

test('PCF-2 (Argos): cancelar durante uma compra em andamento cancela o que a compra criou', async (t) => {
  const ctx = await montarCobranca(t, { now: NOW });
  ctx.fake.setDelay(150);
  const compra = ctx.call('u-bia', 'POST', '/api/billing/checkout', checkout({ plan: 'pro', cycle: 'monthly', billing_type: 'PIX' }));
  await new Promise((resolve) => setTimeout(resolve, 60)); // a compra já está em voo, esperando o Asaas
  const cancela = ctx.call('u-bia', 'POST', '/api/billing/cancel');
  const [c1, c2] = await Promise.all([compra, cancela]);
  assert.equal(c1.status, 200, c1.text);
  assert.equal(c2.status, 200, c2.text);
  ctx.fake.setDelay(0);
  const conta = ctx.conta('u-bia');
  assert.equal(conta.asaas_subscription_id, null, 'nenhuma assinatura sobra viva depois do cancelamento');
  assert.equal(conta.asaas_pending_payment_id, null);
});

test('Recibo: GET /api/billing/payments devolve só as cobranças da própria conta, nunca de outra conta', async (t) => {
  const ctx = await montarCobranca(t, { now: NOW });
  const bia = await ctx.call('u-bia', 'POST', '/api/billing/checkout', checkout({ plan: 'pro', cycle: 'monthly', billing_type: 'PIX' }));
  await confirmarNoWebhook(ctx, bia.json.payment_id);

  const caio = await ctx.call('u-caio', 'POST', '/api/billing/checkout', checkout({ plan: 'business', cycle: 'yearly', billing_type: 'BOLETO', cpf_cnpj: CNPJ }));
  await confirmarNoWebhook(ctx, caio.json.payment_id);

  // Mesmo injetando pagamento vazado de Caio no retorno do Asaas e passando query maliciosa, Bia só vê o dela.
  ctx.fake.injectLeakedPayment(ctx.fake.payments.get(caio.json.payment_id));
  const biaList = await ctx.call('u-bia', 'GET', `/api/billing/payments?customer=${ctx.conta('u-caio').asaas_customer_id}&user_id=u-caio`);
  ctx.fake.clearLeakedPayments();
  assert.equal(biaList.status, 200, biaList.text);
  assert.equal(biaList.headers.get('cache-control'), 'private, no-store');
  assert.equal(biaList.json.payments.length, 1);
  assert.equal(biaList.json.payments[0].id, bia.json.payment_id);
  assert.equal(biaList.json.payments[0].value_cents, 2990);
  assert.equal(biaList.json.payments[0].billing_type, 'PIX');
  assert.equal(biaList.json.payments[0].status, 'CONFIRMED');
  assert.match(biaList.json.payments[0].receipt_url, /^https:\/\/sandbox\.asaas\.com\/comprovantes\/h\//);
  assert.match(biaList.json.payments[0].invoice_url, /^https:\/\/sandbox\.asaas\.com\/i\//);
  assert.equal(biaList.text.includes(caio.json.payment_id), false, 'nunca vaza pagamento de outra conta');
  assert.equal(biaList.text.includes(CPF), false, 'nunca vaza CPF');

  // Caio vê apenas o dele
  const caioList = await ctx.call('u-caio', 'GET', '/api/billing/payments');
  assert.equal(caioList.status, 200);
  assert.equal(caioList.json.payments.length, 1);
  assert.equal(caioList.json.payments[0].id, caio.json.payment_id);
  assert.equal(caioList.json.payments[0].value_cents, 49900);
  assert.equal(caioList.json.payments[0].billing_type, 'BOLETO');

  // Asaas fora do ar: fallback local (eventos da própria conta), nunca 500 e nunca outra conta
  ctx.state.now += 61 * 1000;
  ctx.fake.failNext({ method: 'GET', path: '/payments', kind: 'network' });
  const fallback = await ctx.call('u-bia', 'GET', '/api/billing/payments');
  assert.equal(fallback.status, 200);
  assert.equal(fallback.json.payments.length, 1);
  assert.equal(fallback.json.payments[0].id, bia.json.payment_id);
  assert.equal(fallback.text.includes(caio.json.payment_id), false);

  // Demo 403, chave 403, titular lista vazia
  assert.equal((await ctx.call('u-demo', 'GET', '/api/billing/payments')).status, 403);
  assert.equal((await ctx.call('chave', 'GET', '/api/billing/payments')).status, 403);
  assert.deepEqual((await ctx.call('u-owner', 'GET', '/api/billing/payments')).json.payments, []);
});

test('Idempotência: clique duplo simultâneo e sequencial em checkout e troca nunca cria duas cobranças', async (t) => {
  const ctx = await montarCobranca(t, { now: NOW });

  // 1. Clique duplo simultâneo em checkout anual
  ctx.fake.setDelay(40);
  const [r1, r2] = await Promise.all([
    ctx.call('u-bia', 'POST', '/api/billing/checkout', checkout({ plan: 'pro', cycle: 'yearly', billing_type: 'PIX' }), { 'idempotency-key': 'chk-bia-1' }),
    ctx.call('u-bia', 'POST', '/api/billing/checkout', checkout({ plan: 'pro', cycle: 'yearly', billing_type: 'PIX' }), { 'idempotency-key': 'chk-bia-1' }),
  ]);
  ctx.fake.setDelay(0);
  assert.deepEqual([r1.status, r2.status], [200, 200]);
  assert.equal(r1.json.payment_id, r2.json.payment_id);
  assert.equal(ctx.fake.count('POST', '/payments'), 1, 'clique duplo simultâneo cria só 1 cobrança');

  // 2. Clique duplo sequencial com mesma chave/intenção devolve a mesma cobrança
  const r3 = await ctx.call('u-bia', 'POST', '/api/billing/checkout', checkout({ plan: 'pro', cycle: 'yearly', billing_type: 'PIX' }), { 'idempotency-key': 'chk-bia-1' });
  assert.equal(r3.status, 200);
  assert.equal(r3.json.payment_id, r1.json.payment_id);
  assert.equal(r3.json.idempotent, true);
  assert.equal(ctx.fake.count('POST', '/payments'), 1);

  // 3. Mesma chave de idempotência com plano diferente -> 409 idempotency_conflict
  const conflict = await ctx.call('u-bia', 'POST', '/api/billing/checkout', checkout({ plan: 'business', cycle: 'yearly', billing_type: 'PIX' }), { 'idempotency-key': 'chk-bia-1' });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.json.code, 'idempotency_conflict');
  assert.equal(ctx.fake.count('POST', '/payments'), 1);

  // 4. Clique duplo simultâneo e sequencial em troca (upgrade)
  await confirmarNoWebhook(ctx, r1.json.payment_id);
  ctx.fake.setDelay(40);
  const [u1, u2] = await Promise.all([
    ctx.call('u-bia', 'POST', '/api/billing/change', { plan: 'business', cycle: 'yearly', billing_type: 'PIX' }, { 'idempotency-key': 'chg-bia-1' }),
    ctx.call('u-bia', 'POST', '/api/billing/change', { plan: 'business', cycle: 'yearly', billing_type: 'PIX' }, { 'idempotency-key': 'chg-bia-1' }),
  ]);
  ctx.fake.setDelay(0);
  assert.deepEqual([u1.status, u2.status], [200, 200]);
  assert.equal(u1.json.payment_id, u2.json.payment_id);
  assert.equal(ctx.fake.count('POST', '/payments'), 2, 'só 1 cobrança extra para o upgrade');

  const u3 = await ctx.call('u-bia', 'POST', '/api/billing/change', { plan: 'business', cycle: 'yearly', billing_type: 'PIX' }, { 'idempotency-key': 'chg-bia-1' });
  assert.equal(u3.status, 200);
  assert.equal(u3.json.payment_id, u1.json.payment_id);
  assert.equal(u3.json.idempotent, true);
  assert.equal(ctx.fake.count('POST', '/payments'), 2);
});
