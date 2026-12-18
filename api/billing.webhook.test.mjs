/**
 * FROZEN LF2/3 6.6 e seção 9, com a revisão do Argos (12.3 a 12.10, 12.13, 12.17): webhook do Asaas com o Asaas
 * falso em memória. Token, corpo, idempotência, rebusca, simultâneos, fora de ordem, forjado, rede fora (200 + failed
 * + reprocesso sem reenvio), estorno, assinatura apagada, referência divergente, assinatura antiga, serialização por
 * conta, retomada atômica, descida e conta apagada.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { CPF, CNPJ, ENV_LIGADO, montarCobranca } from './test-support/billingApp.mjs';
import { resolveAccess } from './lib/entitlements.js';
import { backoffMs, webhookTokenMatches } from './lib/billing/webhook.js';

const NOW = Date.parse('2027-03-10T15:00:00.000Z'); // 12:00 em Fortaleza
const MIN = 60 * 1000;
const fimDoDia = (ymd) => new Date(Date.parse(`${ymd}T23:59:59.999-03:00`)).toISOString();
let seq = 0;
const novoEvento = () => `evt_${String(++seq).padStart(4, '0')}`;

async function assinar(ctx, user = 'u-bia', plan = 'pro', cycle = 'monthly', doc = CPF) {
  const res = await ctx.call(user, 'POST', '/api/billing/checkout', { plan, cycle, billing_type: 'PIX', cpf_cnpj: doc });
  assert.equal(res.status, 200, res.text);
  const row = ctx.conta(user);
  return { sub: row.asaas_subscription_id, cus: row.asaas_customer_id, pay: ctx.fake.paymentsOf(row.asaas_subscription_id)[0] };
}

/** Corpo como o Asaas manda; o valor e o status do corpo são mentira de propósito (só os ids podem valer). */
function corpo(event, pay, id = novoEvento()) {
  return { id, event, payment: { id: pay.id, subscription: pay.subscription, customer: pay.customer, status: 'RECEIVED', value: 9999, externalReference: 'u-owner' } };
}

async function pagar(ctx, pay, event = 'PAYMENT_CONFIRMED', status = 'CONFIRMED') {
  ctx.fake.setPayment(pay.id, { status });
  const body = corpo(event, pay);
  const res = await ctx.webhookCall(body);
  assert.equal(res.status, 200, res.text);
  return { res, id: body.id };
}

test('token comparado em tempo constante (hash de tamanho fixo)', () => {
  assert.equal(webhookTokenMatches('abc', 'abc'), true);
  assert.equal(webhookTokenMatches('abd', 'abc'), false);
  assert.equal(webhookTokenMatches('abc-muito-mais-longo', 'abc'), false);
  assert.equal(webhookTokenMatches('', 'abc'), false);
  assert.equal(webhookTokenMatches(undefined, 'abc'), false);
  assert.equal(webhookTokenMatches('abc', ''), false);
});

test('cobrança desligada: 503 antes de tudo, sem chamar o Asaas nem gravar evento', async (t) => {
  const ctx = await montarCobranca(t, { env: {} });
  const res = await ctx.webhookCall({ id: 'evt_x', event: 'PAYMENT_CONFIRMED', payment: { id: 'pay_1' } });
  assert.equal(res.status, 503);
  assert.equal(res.json.code, 'billing_disabled');
  assert.equal(ctx.fake.calls.length, 0);
  assert.equal(ctx.evento('evt_x'), undefined);
});

test('token errado ou ausente: 401, sem rebusca e sem evento gravado', async (t) => {
  const ctx = await montarCobranca(t);
  for (const token of [null, '', 'token-errado', 'token-do-webhook-falsO', 'token-do-webhook-falso-e-mais']) {
    const res = await ctx.webhookCall({ id: 'evt_tok', event: 'PAYMENT_CONFIRMED', payment: { id: 'pay_1' } }, { token });
    assert.equal(res.status, 401, String(token));
    assert.equal(res.json.code, 'invalid_token');
  }
  assert.equal(ctx.fake.calls.length, 0);
  assert.equal(ctx.evento('evt_tok'), undefined);
});

test('corpo: sem id ou sem event dá 400; JSON quebrado 400; acima de 64 KB 413 (12.17)', async (t) => {
  const ctx = await montarCobranca(t);
  for (const body of [{ event: 'PAYMENT_CONFIRMED' }, { id: 'evt_1' }, { id: '', event: 'PAYMENT_CONFIRMED' }, [], { id: 'evt_1', event: 'pagamento' }]) {
    const res = await ctx.webhookCall(body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.json.code, 'invalid_event');
  }
  assert.equal((await ctx.webhookCall(null, { raw: '{"id":' })).status, 400);
  const grande = { id: 'evt_grande', event: 'PAYMENT_CONFIRMED', payment: { id: 'pay_1' }, lixo: 'x'.repeat(70 * 1024) };
  const res = await ctx.webhookCall(grande);
  assert.equal(res.status, 413);
  assert.equal(res.json.code, 'payload_too_large');
  assert.equal(ctx.fake.calls.filter((c) => c.path.startsWith('/payments')).length, 0);
});

test('pagamento confirmado: promove pelo estado rebuscado (nunca pelo corpo) e grava o evento sem dado pessoal', async (t) => {
  const ctx = await montarCobranca(t);
  const { pay } = await assinar(ctx);
  const { res, id } = await pagar(ctx, pay);
  assert.equal(res.json.status, 'processed');
  const row = ctx.conta('u-bia');
  assert.equal(row.plan, 'pro');
  assert.equal(row.billing_cycle, 'monthly');
  assert.equal(row.pending_plan, null);
  assert.equal(row.plan_status, 'active');
  assert.equal(row.had_paid_plan, 1);
  assert.equal(row.paid_until, fimDoDia('2027-04-10'), 'vencimento 10/03 + 1 mês, fim do dia em Fortaleza');
  const ev = ctx.evento(id);
  assert.equal(ev.status, 'processed');
  assert.equal(ev.user_id, 'u-bia');
  assert.equal(ev.value_cents, 2990, 'valor rebuscado, não o 9999 do corpo');
  assert.equal(ev.payment_status, 'CONFIRMED');
  assert.equal(ev.extended_until, row.paid_until);
  assert.equal(ev.paid_until_before, null);
  assert.equal(ev.plan_before, null);
  assert.equal(JSON.stringify(ev).includes(CPF), false);
  assert.equal(JSON.stringify(ev).includes('Bia'), false);
  const access = resolveAccess(row, { now: NOW, enforcement: true });
  assert.equal(access.effective_plan, 'pro');
});

test('idempotência: o mesmo evento de novo é 200 duplicate, sem segunda rebusca', async (t) => {
  const ctx = await montarCobranca(t);
  const { pay } = await assinar(ctx);
  ctx.fake.setPayment(pay.id, { status: 'CONFIRMED' });
  const body = corpo('PAYMENT_CONFIRMED', pay);
  assert.equal((await ctx.webhookCall(body)).json.status, 'processed');
  const antes = ctx.conta('u-bia').paid_until;
  const dup = await ctx.webhookCall(body);
  assert.equal(dup.status, 200);
  assert.deepEqual(dup.json, { received: true, duplicate: true });
  assert.equal(ctx.fake.count('GET', `/payments/${pay.id}`), 1);
  assert.equal(ctx.conta('u-bia').paid_until, antes);
});

test('dois webhooks simultâneos do mesmo evento: só um processa', async (t) => {
  const ctx = await montarCobranca(t);
  const { pay } = await assinar(ctx);
  ctx.fake.setPayment(pay.id, { status: 'CONFIRMED' });
  ctx.fake.setDelay(40);
  const body = corpo('PAYMENT_CONFIRMED', pay);
  const [a, b] = await Promise.all([ctx.webhookCall(body), ctx.webhookCall(body)]);
  ctx.fake.setDelay(0);
  assert.deepEqual([a.status, b.status], [200, 200]);
  assert.equal([a.json, b.json].filter((j) => j.duplicate === true).length, 1);
  assert.equal([a.json, b.json].filter((j) => j.status === 'processed').length, 1);
  assert.equal(ctx.fake.count('GET', `/payments/${pay.id}`), 1);
  assert.equal(ctx.conta('u-bia').paid_until, fimDoDia('2027-04-10'));
});

test('fora de ordem: OVERDUE chegando depois do RECEIVED não rebaixa (status rebuscado é RECEIVED)', async (t) => {
  const ctx = await montarCobranca(t);
  const { pay } = await assinar(ctx);
  await pagar(ctx, pay, 'PAYMENT_RECEIVED', 'RECEIVED');
  const atrasado = await ctx.webhookCall(corpo('PAYMENT_OVERDUE', pay));
  assert.equal(atrasado.status, 200);
  const row = ctx.conta('u-bia');
  assert.equal(row.plan_status, 'active');
  assert.equal(row.overdue_since, null);
  assert.equal(row.paid_until, fimDoDia('2027-04-10'));
});

test('forjado: corpo diz RECEIVED, o Asaas diz PENDING: nada muda', async (t) => {
  const ctx = await montarCobranca(t);
  const { pay } = await assinar(ctx);
  const body = corpo('PAYMENT_RECEIVED', pay);
  const res = await ctx.webhookCall(body);
  assert.equal(res.status, 200);
  assert.equal(ctx.evento(body.id).status, 'ignored');
  const row = ctx.conta('u-bia');
  assert.equal(row.plan, null);
  assert.equal(row.paid_until, null);
  assert.equal(row.pending_plan, 'pro');
});

test('pagamento inexistente no Asaas: 200 e ignored', async (t) => {
  const ctx = await montarCobranca(t);
  const body = { id: novoEvento(), event: 'PAYMENT_CONFIRMED', payment: { id: 'pay_nao_existe', customer: 'cus_x' } };
  const res = await ctx.webhookCall(body);
  assert.equal(res.status, 200);
  assert.equal(ctx.evento(body.id).status, 'ignored');
  assert.equal(ctx.evento(body.id).reason, 'not_found');
});

test('12.6 (F23-6) Asaas fora do ar: 200 e evento failed; a rotina reprocessa sem reenvio, com intervalo crescente e alerta depois de 5 falhas', async (t) => {
  const ctx = await montarCobranca(t);
  const { pay } = await assinar(ctx);
  ctx.fake.setPayment(pay.id, { status: 'CONFIRMED' });
  ctx.fake.failNext({ method: 'GET', path: `/payments/${pay.id}`, kind: 'network' });
  const body = corpo('PAYMENT_CONFIRMED', pay);
  const res = await ctx.webhookCall(body);
  assert.equal(res.status, 200, 'nunca 500: a fila do Asaas não pode travar');
  assert.equal(ctx.evento(body.id).status, 'failed');
  assert.equal(ctx.evento(body.id).attempts, 1);
  assert.equal(ctx.conta('u-bia').plan, null);
  // Reenvio do mesmo evento enquanto failed: reprocessa (não é duplicado).
  // Aqui não há reenvio: a rotina do cleanup tenta antes do prazo e não faz nada; depois do prazo, faz.
  assert.equal(await ctx.webhook.retryFailed(), 0, 'antes do intervalo não tenta');
  const proximas = [Date.parse(ctx.evento(body.id).next_retry_at)];
  for (let falha = 2; falha <= 5; falha += 1) {
    ctx.state.now = proximas.at(-1) + 1000;
    ctx.fake.failNext({ method: 'GET', path: `/payments/${pay.id}`, kind: 'status', status: 503 });
    assert.equal(await ctx.webhook.retryFailed(), 1);
    assert.equal(ctx.evento(body.id).attempts, falha);
    proximas.push(Date.parse(ctx.evento(body.id).next_retry_at));
  }
  const intervalos = proximas.slice(1).map((p, i) => p - (proximas[i] + 1000));
  for (let i = 1; i < intervalos.length; i += 1) assert.ok(intervalos[i] > intervalos[i - 1], 'intervalo crescente');
  assert.equal(ctx.logs.filter((l) => l.includes('ALERTA') && l.includes(body.id)).length, 1, 'um alerta ao chegar a 5');
  ctx.state.now = proximas.at(-1) + 1000;
  assert.equal(await ctx.webhook.retryFailed(), 1);
  assert.equal(ctx.evento(body.id).status, 'processed');
  assert.equal(ctx.conta('u-bia').plan, 'pro');
  assert.equal(backoffMs(1), MIN);
  assert.ok(backoffMs(30) <= 6 * 60 * MIN);
  // Desligada, a rotina não fala com o Asaas.
  ctx.state.env = {};
  const chamadas = ctx.fake.calls.length;
  assert.equal(await ctx.webhook.retryFailed(), 0);
  assert.equal(ctx.fake.calls.length, chamadas);
});

test('12.5 (F23-5) estorno do único pagamento: Free na hora, status refunded, sem carência', async (t) => {
  const ctx = await montarCobranca(t);
  const { pay } = await assinar(ctx);
  await pagar(ctx, pay);
  ctx.fake.setPayment(pay.id, { status: 'REFUNDED' });
  const body = corpo('PAYMENT_REFUNDED', pay);
  assert.equal((await ctx.webhookCall(body)).json.status, 'processed');
  const row = ctx.conta('u-bia');
  assert.equal(row.plan_status, 'refunded');
  assert.equal(row.paid_until, null);
  assert.equal(row.plan, null);
  const access = resolveAccess(row, { now: NOW, enforcement: true });
  assert.equal(access.effective_plan, 'free');
  assert.equal(access.grace_ends_at, null);
  // Chargeback depois do estorno do mesmo pagamento: nada mais a desfazer.
  ctx.fake.setPayment(pay.id, { status: 'CHARGEBACK_REQUESTED' });
  const again = corpo('PAYMENT_CHARGEBACK_REQUESTED', pay);
  await ctx.webhookCall(again);
  assert.equal(ctx.evento(again.id).status, 'ignored');
});

test('12.5 (F23-5) upgrade pago e estornado volta para Pro com o paid_until anterior', async (t) => {
  const ctx = await montarCobranca(t);
  const { pay, sub } = await assinar(ctx);
  await pagar(ctx, pay);
  const proAte = ctx.conta('u-bia').paid_until;
  const troca = await ctx.call('u-bia', 'POST', '/api/billing/change', { plan: 'business', cycle: 'monthly' });
  assert.equal(troca.json.scheduled, 'now_after_payment');
  const fatura = ctx.fake.addPayment(sub, '2027-03-12', { value: 49.9 });
  await pagar(ctx, fatura);
  assert.equal(ctx.conta('u-bia').plan, 'business');
  ctx.fake.setPayment(fatura.id, { status: 'REFUNDED' });
  await ctx.webhookCall(corpo('PAYMENT_REFUNDED', fatura));
  const row = ctx.conta('u-bia');
  assert.equal(row.plan, 'pro');
  assert.equal(row.paid_until, proAte);
  assert.equal(row.plan_status, 'refunded');
  assert.equal(resolveAccess(row, { now: NOW, enforcement: true }).effective_plan, 'pro');
});

test('I1 conta com plano: pagamento confirmado só estende se o valor pagar o plano (preço travado vale)', async (t) => {
  const ctx = await montarCobranca(t);
  const { sub, pay } = await assinar(ctx);
  await pagar(ctx, pay);
  const ate = ctx.conta('u-bia').paid_until;
  const barato = ctx.fake.addPayment(sub, '2027-04-10', { value: 10 });
  const { id } = await pagar(ctx, barato, 'PAYMENT_RECEIVED', 'RECEIVED');
  assert.equal(ctx.evento(id).reason, 'value_below_price');
  assert.equal(ctx.conta('u-bia').paid_until, ate);
  assert.equal(ctx.conta('u-bia').plan, 'pro');
  // Business pago com o valor do Pro: não estende.
  ctx.db.prepare("UPDATE praxis_users SET plan = 'business' WHERE id = 'u-bia'").run();
  const doPro = ctx.fake.addPayment(sub, '2027-04-10', { value: 29.9 });
  assert.equal(ctx.evento((await pagar(ctx, doPro, 'PAYMENT_RECEIVED', 'RECEIVED')).id).reason, 'value_below_price');
  assert.equal(ctx.conta('u-bia').paid_until, ate);
  // Preço travado da conta (price_cents, Founders) menor que o de tabela: paga o plano.
  ctx.db.prepare("UPDATE praxis_users SET plan = 'pro', price_cents = 1990 WHERE id = 'u-bia'").run();
  const travado = ctx.fake.addPayment(sub, '2027-04-10', { value: 19.9 });
  assert.equal(ctx.evento((await pagar(ctx, travado, 'PAYMENT_RECEIVED', 'RECEIVED')).id).reason, 'extended');
  assert.equal(ctx.conta('u-bia').paid_until, fimDoDia('2027-05-10'));
});

test('A234-1 (W7) estorno do único pagamento com a assinatura ativa: o pagamento seguinte da mesma assinatura promove de novo', async (t) => {
  const ctx = await montarCobranca(t);
  const { sub, pay } = await assinar(ctx);
  await pagar(ctx, pay);
  ctx.fake.setPayment(pay.id, { status: 'REFUNDED' });
  await ctx.webhookCall(corpo('PAYMENT_REFUNDED', pay));
  const meio = ctx.conta('u-bia');
  assert.equal(meio.plan, null);
  assert.equal(meio.plan_status, 'refunded');
  assert.equal(meio.asaas_subscription_id, sub);
  assert.equal(meio.pending_plan, 'pro');
  assert.equal(meio.pending_plan_cycle, 'monthly');
  const seguinte = ctx.fake.addPayment(sub, '2027-04-10');
  const { id } = await pagar(ctx, seguinte, 'PAYMENT_RECEIVED', 'RECEIVED');
  const row = ctx.conta('u-bia');
  assert.equal(row.plan, 'pro', `pagou o mês seguinte e ficou sem plano (${ctx.evento(id).reason})`);
  assert.equal(row.plan_status, 'active');
  assert.equal(row.paid_until, fimDoDia('2027-05-10'));
  assert.equal(row.pending_plan, null);
});

test('A234-1 (W8) disputa em aberto ou ganha pela loja não tira o plano; RECEIVED depois mantém Pro', async (t) => {
  const ctx = await montarCobranca(t);
  const { pay } = await assinar(ctx);
  await pagar(ctx, pay);
  const ate = ctx.conta('u-bia').paid_until;
  for (const status of ['CHARGEBACK_DISPUTE', 'AWAITING_CHARGEBACK_REVERSAL']) {
    ctx.fake.setPayment(pay.id, { status });
    const body = corpo(`PAYMENT_${status}`, pay);
    await ctx.webhookCall(body);
    assert.equal(ctx.evento(body.id).reason, 'no_effect', status);
    assert.equal(ctx.conta('u-bia').plan, 'pro', status);
    assert.equal(ctx.conta('u-bia').paid_until, ate, status);
  }
  await pagar(ctx, pay, 'PAYMENT_RECEIVED', 'RECEIVED');
  const row = ctx.conta('u-bia');
  assert.equal(row.plan, 'pro');
  assert.equal(row.plan_status, 'active');
  assert.equal(row.paid_until, ate);
});

test('A234-1 chargeback pedido e depois revertido: volta ao período; novo estorno do mesmo pagamento desfaz de novo', async (t) => {
  const ctx = await montarCobranca(t);
  const { pay } = await assinar(ctx);
  await pagar(ctx, pay);
  const ate = ctx.conta('u-bia').paid_until;
  ctx.fake.setPayment(pay.id, { status: 'CHARGEBACK_REQUESTED' });
  await ctx.webhookCall(corpo('PAYMENT_CHARGEBACK_REQUESTED', pay));
  assert.equal(ctx.conta('u-bia').plan, null);
  assert.equal(ctx.conta('u-bia').plan_status, 'refunded');
  // A loja ganhou a disputa: o mesmo pagamento volta a RECEIVED.
  await pagar(ctx, pay, 'PAYMENT_RECEIVED', 'RECEIVED');
  let row = ctx.conta('u-bia');
  assert.equal(row.plan, 'pro');
  assert.equal(row.plan_status, 'active');
  assert.equal(row.paid_until, ate);
  const conc = await ctx.call('chave', 'GET', '/api/billing/reconciliation');
  assert.equal(conc.status, 200, conc.text);
  assert.equal(conc.json.totals.refunded_cents, 0, JSON.stringify(conc.json.totals));
  assert.equal(conc.json.totals.confirmed_cents, 2990);
  // Estorno de verdade depois: desfaz outra vez (não fica preso no "já desfeito" da primeira vez).
  ctx.fake.setPayment(pay.id, { status: 'REFUNDED' });
  const body = corpo('PAYMENT_REFUNDED', pay);
  await ctx.webhookCall(body);
  assert.equal(ctx.evento(body.id).reason, 'refund_undone');
  row = ctx.conta('u-bia');
  assert.equal(row.plan, null);
  assert.equal(row.paid_until, null);
});

test('A234-1 estorno depois de cancelar: desfaz o período e não agenda nova promoção', async (t) => {
  const ctx = await montarCobranca(t);
  const { pay } = await assinar(ctx, 'u-bia', 'pro', 'yearly');
  await pagar(ctx, pay);
  assert.equal((await ctx.call('u-bia', 'POST', '/api/billing/cancel')).status, 200);
  assert.equal(ctx.conta('u-bia').asaas_subscription_id, null);
  ctx.fake.setPayment(pay.id, { status: 'REFUNDED' });
  const body = corpo('PAYMENT_REFUNDED', pay);
  await ctx.webhookCall(body);
  assert.equal(ctx.evento(body.id).reason, 'refund_undone');
  const row = ctx.conta('u-bia');
  assert.equal(row.plan, null);
  assert.equal(row.paid_until, null);
  assert.equal(row.plan_status, 'refunded');
  assert.equal(row.pending_plan, null);
  assert.equal(resolveAccess(row, { now: NOW, enforcement: true }).effective_plan, 'free');
});

test('assinatura apagada no Asaas: canceled, mantém paid_until', async (t) => {
  const ctx = await montarCobranca(t);
  const { pay, sub, cus } = await assinar(ctx);
  await pagar(ctx, pay);
  const ate = ctx.conta('u-bia').paid_until;
  // Forjado primeiro: assinatura ainda ativa no Asaas.
  const forjado = { id: novoEvento(), event: 'SUBSCRIPTION_DELETED', subscription: { id: sub, customer: cus, deleted: true } };
  await ctx.webhookCall(forjado);
  assert.equal(ctx.evento(forjado.id).reason, 'subscription_active');
  assert.equal(ctx.conta('u-bia').plan_status, 'active');
  ctx.fake.subscriptions.get(sub).deleted = true;
  ctx.fake.subscriptions.get(sub).status = 'INACTIVE';
  const body = { id: novoEvento(), event: 'SUBSCRIPTION_DELETED', subscription: { id: sub, customer: cus } };
  assert.equal((await ctx.webhookCall(body)).json.status, 'processed');
  const row = ctx.conta('u-bia');
  assert.equal(row.plan_status, 'canceled');
  assert.equal(row.paid_until, ate);
  assert.equal(resolveAccess(row, { now: NOW, enforcement: true }).cancel_at_period_end, true);
});

test('externalReference divergente: ignored reference_mismatch', async (t) => {
  const ctx = await montarCobranca(t);
  const { pay } = await assinar(ctx);
  ctx.fake.setPayment(pay.id, { status: 'CONFIRMED', externalReference: 'u-caio' });
  const body = corpo('PAYMENT_CONFIRMED', pay);
  await ctx.webhookCall(body);
  assert.equal(ctx.evento(body.id).reason, 'reference_mismatch');
  assert.equal(ctx.conta('u-bia').plan, null);
});

test('12.3 (F23-3) webhook nunca promove para interno, demo ou plano sem preço', async (t) => {
  const ctx = await montarCobranca(t);
  const { pay } = await assinar(ctx);
  for (const pendente of ['interno', 'demo', 'PRO', 'free']) {
    ctx.db.prepare('UPDATE praxis_users SET pending_plan = ?, plan = NULL WHERE id = ?').run(pendente, 'u-bia');
    ctx.fake.setPayment(pay.id, { status: 'CONFIRMED', value: 499 });
    const body = corpo('PAYMENT_CONFIRMED', pay);
    await ctx.webhookCall(body);
    assert.notEqual(ctx.conta('u-bia').plan, pendente, pendente);
    assert.equal(ctx.conta('u-bia').plan, null, pendente);
    assert.equal(resolveAccess(ctx.conta('u-bia'), { now: NOW, enforcement: true }).effective_plan, 'free');
  }
});

test('12.4 (F23-4) troca pendente para anual + pagamento de 2990 = +1 mês e ciclo mensal; pagamento anual = +1 ano', async (t) => {
  const ctx = await montarCobranca(t);
  const { pay, sub } = await assinar(ctx);
  await pagar(ctx, pay);
  const troca = await ctx.call('u-bia', 'POST', '/api/billing/change', { plan: 'pro', cycle: 'yearly' });
  assert.equal(troca.status, 200);
  assert.equal(ctx.fake.subscriptions.get(sub).cycle, 'MONTHLY', 'anual vira cobrança única, sem mudar assinatura para YEARLY');
  const mensal = ctx.fake.addPayment(sub, '2027-04-10', { value: 29.9 });
  await pagar(ctx, mensal);
  let row = ctx.conta('u-bia');
  assert.equal(row.paid_until, fimDoDia('2027-05-10'), '+1 mês: o valor não paga o anual');
  assert.equal(row.billing_cycle, 'monthly');
  assert.equal(row.pending_plan_cycle, 'yearly');
  const anual = ctx.fake.payments.get(troca.json.payment_id);
  anual.dueDate = '2027-05-10';
  await pagar(ctx, anual);
  row = ctx.conta('u-bia');
  assert.equal(row.paid_until, fimDoDia('2028-05-10'));
  assert.equal(row.billing_cycle, 'yearly');
  assert.equal(row.pending_plan, null);
});

test('12.8 (F23-8) pagamento de assinatura antiga é ignorado (stale_subscription); pelo cliente só sem assinatura', async (t) => {
  const ctx = await montarCobranca(t);
  const { pay, sub, cus } = await assinar(ctx);
  await pagar(ctx, pay);
  await ctx.call('u-bia', 'POST', '/api/billing/cancel');
  await assinar(ctx);
  assert.notEqual(ctx.conta('u-bia').asaas_subscription_id, sub);
  const antes = ctx.conta('u-bia');
  const velho = ctx.fake.addPayment(sub, '2027-04-10', { value: 29.9 });
  const { id } = await pagar(ctx, velho);
  assert.equal(ctx.evento(id).status, 'ignored');
  assert.equal(ctx.evento(id).reason, 'stale_subscription');
  assert.equal(ctx.conta('u-bia').paid_until, antes.paid_until);
  // Pagamento avulso (sem assinatura) acha a conta pelo cliente.
  ctx.fake.payments.set('pay_avulso', { object: 'payment', id: 'pay_avulso', customer: cus, subscription: null, value: 29.9,
    status: 'CONFIRMED', dueDate: '2027-04-10', externalReference: 'u-bia' });
  const avulso = { id: novoEvento(), event: 'PAYMENT_CONFIRMED', payment: { id: 'pay_avulso', customer: cus } };
  await ctx.webhookCall(avulso);
  assert.equal(ctx.evento(avulso.id).status, 'processed');
  assert.equal(ctx.evento(avulso.id).user_id, 'u-bia');
});

test('12.9 (F23-9) eventos da mesma conta são serializados com a rebusca dentro; contas diferentes seguem em paralelo', async (t) => {
  const ctx = await montarCobranca(t);
  const bia = await assinar(ctx);
  const caio = await assinar(ctx, 'u-caio', 'pro', 'monthly', CNPJ);
  const outra = ctx.fake.addPayment(bia.sub, '2027-04-10', { value: 29.9 });
  for (const p of [bia.pay, outra, caio.pay]) ctx.fake.setPayment(p.id, { status: 'CONFIRMED' });
  ctx.fake.setDelay(30);
  ctx.fake.resetInFlight();
  await Promise.all([ctx.webhookCall(corpo('PAYMENT_CONFIRMED', bia.pay)), ctx.webhookCall(corpo('PAYMENT_CONFIRMED', outra))]);
  assert.equal(ctx.fake.maxInFlight(), 1, 'mesma conta: uma rebusca por vez');
  ctx.fake.resetInFlight();
  await Promise.all([ctx.webhookCall(corpo('PAYMENT_RECEIVED', bia.pay)), ctx.webhookCall(corpo('PAYMENT_CONFIRMED', caio.pay))]);
  assert.equal(ctx.fake.maxInFlight(), 2, 'contas diferentes não esperam uma pela outra');
  ctx.fake.setDelay(0);
  assert.equal(ctx.conta('u-bia').paid_until, fimDoDia('2027-05-10'));
});

test('12.10 (F23-10) retomada atômica: processing recente é duplicado (200, nunca 409); antigo ou failed reprocessa', async (t) => {
  const ctx = await montarCobranca(t);
  const { pay } = await assinar(ctx);
  ctx.fake.setPayment(pay.id, { status: 'CONFIRMED' });
  const insert = ctx.db.prepare(`INSERT INTO praxis_billing_events (event_id, event_type, payment_id, status, received_at, claimed_at)
    VALUES (?, 'PAYMENT_CONFIRMED', ?, ?, ?, ?)`);
  const recente = new Date(NOW - 4 * MIN).toISOString();
  const antigo = new Date(NOW - 6 * MIN).toISOString();
  insert.run('evt_recente', pay.id, 'processing', recente, recente);
  insert.run('evt_antigo', pay.id, 'processing', antigo, antigo);
  insert.run('evt_falhou', pay.id, 'failed', recente, recente);
  const r1 = await ctx.webhookCall({ ...corpo('PAYMENT_CONFIRMED', pay), id: 'evt_recente' });
  assert.equal(r1.status, 200);
  assert.equal(r1.json.duplicate, true);
  assert.equal(ctx.evento('evt_recente').status, 'processing');
  const r2 = await ctx.webhookCall({ ...corpo('PAYMENT_CONFIRMED', pay), id: 'evt_antigo' });
  assert.equal(r2.json.status, 'processed');
  const r3 = await ctx.webhookCall({ ...corpo('PAYMENT_CONFIRMED', pay), id: 'evt_falhou' });
  assert.equal(r3.json.status, 'processed');
});

test('12.13 (F23-13) descida: a fatura atrasada do período corrente não adianta a troca; a do período seguinte aplica', async (t) => {
  const ctx = await montarCobranca(t);
  const { pay, sub } = await assinar(ctx, 'u-bia', 'business');
  await pagar(ctx, pay);
  assert.equal(ctx.conta('u-bia').plan, 'business');
  assert.equal(ctx.conta('u-bia').paid_until, fimDoDia('2027-04-10'));
  // O Asaas gera a fatura do período seguinte (vence 10/04, valor do Business); ela atrasa.
  const corrente = ctx.fake.addPayment(sub, '2027-04-10', { value: 49.9 });
  ctx.state.now = Date.parse('2027-04-12T15:00:00.000Z');
  const descida = await ctx.call('u-bia', 'POST', '/api/billing/change', { plan: 'pro', cycle: 'monthly' });
  assert.equal(descida.json.scheduled, 'at_period_end');
  assert.equal(ctx.fake.payments.get(corrente.id).value, 49.9, 'updatePendingPayments false: a fatura corrente não baixa');
  // Paga atrasada: segue Business por mais um período; a troca continua agendada.
  await pagar(ctx, corrente);
  let row = ctx.conta('u-bia');
  assert.equal(row.plan, 'business');
  assert.equal(row.pending_plan, 'pro');
  assert.equal(row.paid_until, fimDoDia('2027-05-10'));
  // Fatura do período que começa em paid_until, já no valor do Pro: aplica a troca.
  const seguinte = ctx.fake.addPayment(sub, '2027-05-10', { value: 29.9 });
  ctx.state.now = Date.parse('2027-05-10T15:00:00.000Z');
  await pagar(ctx, seguinte);
  row = ctx.conta('u-bia');
  assert.equal(row.plan, 'pro');
  assert.equal(row.pending_plan, null);
  assert.equal(row.paid_until, fimDoDia('2027-06-10'));
});

test('12.7 (F23-7) pagamento confirmado de assinatura de conta apagada: failed deleted_account, alerta e fora do reprocesso', async (t) => {
  const ctx = await montarCobranca(t, { env: { ...ENV_LIGADO } });
  const { pay, sub, cus } = await assinar(ctx);
  // Exclusão: a assinatura vai para a fila de cancelamento e a conta some.
  ctx.db.prepare('INSERT INTO praxis_pending_billing_cancels (subscription_id, customer_id, created_at) VALUES (?, ?, ?)')
    .run(sub, cus, new Date(NOW).toISOString());
  ctx.db.prepare('UPDATE praxis_users SET asaas_subscription_id = NULL, asaas_customer_id = NULL WHERE id = ?').run('u-bia');
  const { id } = await pagar(ctx, pay);
  const ev = ctx.evento(id);
  assert.equal(ev.status, 'failed');
  assert.equal(ev.reason, 'deleted_account');
  assert.equal(ev.user_id, null);
  assert.ok(ctx.logs.some((l) => l.includes('ALERTA') && l.includes('reembolso manual')));
  ctx.state.now += 24 * 60 * MIN;
  assert.equal(await ctx.webhook.retryFailed(), 0);
});
