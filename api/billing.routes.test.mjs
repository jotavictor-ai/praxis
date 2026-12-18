/**
 * FROZEN LF2/3 seções 6.1 a 6.5 e 6.7, com a revisão do Argos (12.3, 12.11, 12.13, 12.15): rotas de cobrança
 * com o Asaas falso em memória (fetch injetado, conta as chamadas). Nenhum teste fala com a rede.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { FAKE_KEY } from './test-support/fakeAsaas.mjs';
import { CNPJ, CPF, ENV_LIGADO, montarCobranca } from './test-support/billingApp.mjs';
import { isValidDocument } from './lib/billing/documents.js';
import { createAsaasClient, AsaasError } from './lib/billing/asaasClient.js';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2027-03-10T15:00:00.000Z'); // 12:00 em Fortaleza
const futuro = new Date(NOW + 20 * DAY).toISOString();
const PURCHASE = ['/api/billing/checkout', '/api/billing/change', '/api/billing/cancel'];
const checkout = (extra = {}) => ({ plan: 'pro', cycle: 'monthly', billing_type: 'PIX', cpf_cnpj: CPF, ...extra });

function assinante(db, id, campos) {
  const sets = Object.keys(campos).map((k) => `${k} = @${k}`).join(', ');
  db.prepare(`UPDATE praxis_users SET ${sets} WHERE id = @id`).run({ ...campos, id });
}

test('documentos: CPF e CNPJ pelos dígitos verificadores', () => {
  for (const ok of [CPF, '529.982.247-25', CNPJ, '11.222.333/0001-81']) assert.equal(isValidDocument(ok), true, ok);
  for (const ruim of ['52998224724', '11111111111', '1122233300018', '00000000000000', '', null, 52998224725, 'abc']) {
    assert.equal(isValidDocument(ruim), false, String(ruim));
  }
});

test('cliente Asaas: cabeçalhos, base pelo ambiente, GET sem corpo, erro de rede distinto de 404, id validado', async () => {
  const pedidos = [];
  const fetchFalso = async (url, init) => {
    pedidos.push({ url, init });
    if (url.endsWith('/payments/pay_404')) return new Response('{"errors":[]}', { status: 404 });
    if (url.endsWith('/payments/pay_rede')) throw new TypeError('fetch failed');
    if (url.endsWith('/payments/pay_500')) return new Response('{}', { status: 503 });
    return new Response('{"id":"pay_1"}', { status: 200 });
  };
  const sandbox = createAsaasClient({ fetch: fetchFalso, config: () => ({ apiKey: 'k1', baseUrl: 'https://api-sandbox.asaas.com/v3' }) });
  assert.deepEqual(await sandbox.getPayment('pay_1'), { id: 'pay_1' });
  assert.equal(pedidos[0].url, 'https://api-sandbox.asaas.com/v3/payments/pay_1');
  assert.equal(pedidos[0].init.headers.access_token, 'k1');
  assert.ok(pedidos[0].init.headers['User-Agent']);
  assert.equal(pedidos[0].init.body, undefined);
  assert.ok(pedidos[0].init.signal, 'timeout curto por AbortSignal');
  const erro = async (id) => { try { await sandbox.getPayment(id); } catch (e) { return e; } return null; };
  const nf = await erro('pay_404');
  assert.ok(nf instanceof AsaasError);
  assert.equal(nf.kind, 'not_found');
  assert.equal((await erro('pay_rede')).kind, 'network');
  assert.equal((await erro('pay_500')).kind, 'server');
  assert.equal((await erro('../customers')).kind, 'invalid_id');
  assert.equal(pedidos.length, 4, 'id inválido nem sai');
});

test('cobrança desligada: planos e assinatura respondem; compra dá 503 sem nenhuma chamada ao Asaas', async (t) => {
  const { call, fake } = await montarCobranca(t, { env: {} });
  const planos = await call('u-bia', 'GET', '/api/billing/plans');
  assert.equal(planos.status, 200);
  assert.equal(planos.headers.get('cache-control'), 'private, no-store');
  assert.equal(planos.json.billing_enabled, false);
  // Preços confirmados pelo João (15/12/2026): aparecem mesmo com a cobrança desligada, sem abrir compra.
  assert.equal(planos.json.prices_visible, true);
  assert.deepEqual(planos.json.plans.map((p) => p.id), ['free', 'pro', 'business']);
  assert.deepEqual(planos.json.plans.map((p) => p.prices), [
    { monthly_cents: 0, yearly_cents: 0 },
    { monthly_cents: 2990, yearly_cents: 29900 },
    { monthly_cents: 4990, yearly_cents: 49900 },
  ]);
  const sub = await call('u-bia', 'GET', '/api/billing/subscription');
  assert.equal(sub.status, 200);
  assert.equal(sub.json.billing_enabled, false);
  assert.equal(sub.json.invoice_url, null);
  for (const url of PURCHASE) {
    const res = await call('u-bia', 'POST', url, url.endsWith('checkout') ? checkout() : { plan: 'business', cycle: 'monthly' });
    assert.equal(res.status, 503, url);
    assert.equal(res.json.code, 'billing_disabled', url);
  }
  assert.equal(fake.calls.length, 0);
});

test('planos: preço em centavos também com a chave antiga PRAXIS_PRICES_CONFIRMED=1', async (t) => {
  const { call } = await montarCobranca(t, { env: { ...ENV_LIGADO, PRAXIS_PRICES_CONFIRMED: '1' } });
  const planos = await call('u-bia', 'GET', '/api/billing/plans');
  assert.equal(planos.json.prices_visible, true);
  const pro = planos.json.plans.find((p) => p.id === 'pro');
  assert.deepEqual(pro.prices, { monthly_cents: 2990, yearly_cents: 29900 });
  assert.equal(pro.name, 'Pro');
  assert.ok(Array.isArray(pro.highlights) && pro.highlights.length > 0);
});

test('quem pode: demo 403, chave dos agentes 403 (sessão web), titular 409 nas compras', async (t) => {
  const { call, fake } = await montarCobranca(t);
  for (const url of ['/api/billing/plans', '/api/billing/subscription']) {
    assert.equal((await call('u-demo', 'GET', url)).json.code, 'demo_account', url);
    assert.equal((await call('chave', 'GET', url)).status, 403, url);
  }
  for (const url of PURCHASE) {
    const demo = await call('u-demo', 'POST', url, checkout());
    assert.equal(demo.status, 403);
    assert.equal(demo.json.code, 'demo_account');
    const chave = await call('chave', 'POST', url, checkout());
    assert.equal(chave.status, 403);
    const titular = await call('u-owner', 'POST', url, checkout());
    assert.equal(titular.status, 409, url);
    assert.equal(titular.json.code, 'internal_plan');
    assert.equal(titular.json.error, 'A conta principal não usa assinatura.');
  }
  const minha = await call('u-owner', 'GET', '/api/billing/subscription');
  assert.equal(minha.json.access.plan, 'interno');
  assert.equal(minha.json.can_cancel, false);
  assert.equal(minha.json.can_change, false);
  assert.equal(fake.calls.length, 0);
});

test('12.3 (F23-3) checkout e troca: plano e ciclo só os do contrato, comparação exata; documento validado', async (t) => {
  const { call, fake } = await montarCobranca(t);
  for (const plan of ['interno', 'demo', 'PRO', 'Pro', 'free', '', null, 'business ']) {
    const res = await call('u-bia', 'POST', '/api/billing/checkout', checkout({ plan }));
    assert.equal(res.status, 400, String(plan));
    assert.equal(res.json.code, 'invalid_plan');
  }
  for (const cycle of ['weekly', 'MONTHLY', '', 'anual']) {
    assert.equal((await call('u-bia', 'POST', '/api/billing/checkout', checkout({ cycle }))).json.code, 'invalid_plan', cycle);
  }
  assert.equal((await call('u-bia', 'POST', '/api/billing/checkout', checkout({ cpf_cnpj: '52998224724' }))).json.code, 'invalid_document');
  assert.equal((await call('u-bia', 'POST', '/api/billing/checkout', checkout({ billing_type: 'BITCOIN' }))).json.code, 'invalid_billing_type');
  for (const body of [{ plan: 'interno', cycle: 'monthly' }, { plan: 'demo', cycle: 'monthly' }, { plan: 'PRO', cycle: 'monthly' },
    { plan: 'pro', cycle: 'weekly' }, { plan: 'business' }]) {
    const res = await call('u-bia', 'POST', '/api/billing/change', body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.json.code, 'invalid_plan');
  }
  assert.equal(fake.calls.length, 0);
});

test('checkout grava cliente e assinatura na hora, não muda o plano e nunca guarda o documento', async (t) => {
  const { call, fake, conta, db, logs } = await montarCobranca(t);
  const res = await call('u-bia', 'POST', '/api/billing/checkout', checkout({ cpf_cnpj: '529.982.247-25' }));
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.subscription_status, 'awaiting_payment');
  assert.match(res.json.invoice_url, /^https:\/\/sandbox\.asaas\.com\/i\/pay_/);
  const row = conta('u-bia');
  assert.match(row.asaas_customer_id, /^cus_/);
  assert.match(row.asaas_subscription_id, /^sub_/);
  assert.equal(row.pending_plan, 'pro');
  assert.equal(row.pending_plan_cycle, 'monthly');
  assert.equal(row.plan, null, 'o plano só muda com o pagamento confirmado');
  const cliente = fake.calls.find((c) => c.method === 'POST' && c.path === '/customers');
  assert.deepEqual(cliente.body, { name: 'Bia Teste', cpfCnpj: CPF, externalReference: 'u-bia' });
  assert.equal(cliente.headers.access_token, FAKE_KEY);
  assert.ok(cliente.headers['user-agent']);
  const assinatura = fake.calls.find((c) => c.method === 'POST' && c.path === '/subscriptions').body;
  assert.equal(assinatura.cycle, 'MONTHLY');
  assert.equal(assinatura.value, 29.9);
  assert.equal(assinatura.billingType, 'PIX');
  assert.equal(assinatura.nextDueDate, '2027-03-10');
  assert.equal(assinatura.externalReference, 'u-bia');
  const tudo = JSON.stringify(db.prepare('SELECT * FROM praxis_users').all()) + JSON.stringify(db.prepare('SELECT * FROM praxis_billing_events').all());
  assert.equal(tudo.includes(CPF), false);
  assert.equal(logs.join('\n').includes(CPF), false);
});

test('checkout repetido reaproveita o cliente; 5xx dá 502, 4xx dá 400, sem eco do Asaas', async (t) => {
  const { call, fake, conta } = await montarCobranca(t);
  fake.failNext({ method: 'POST', path: '/subscriptions', kind: 'status', status: 500 });
  const falhou = await call('u-bia', 'POST', '/api/billing/checkout', checkout());
  assert.equal(falhou.status, 502);
  assert.equal(falhou.json.code, 'billing_unavailable');
  const clienteGravado = conta('u-bia').asaas_customer_id;
  assert.match(clienteGravado, /^cus_/, 'cliente gravado na hora, antes da assinatura');
  assert.equal(conta('u-bia').asaas_subscription_id, null);
  fake.failNext({ method: 'POST', path: '/subscriptions', kind: 'status', status: 400 });
  const recusado = await call('u-bia', 'POST', '/api/billing/checkout', checkout());
  assert.equal(recusado.status, 400);
  assert.equal(recusado.json.code, 'billing_rejected');
  assert.equal(recusado.text.includes('erro_simulado'), false);
  fake.failNext({ method: 'POST', path: '/subscriptions', kind: 'network' });
  assert.equal((await call('u-bia', 'POST', '/api/billing/checkout', checkout())).status, 502);
  const ok = await call('u-bia', 'POST', '/api/billing/checkout', checkout());
  assert.equal(ok.status, 200, ok.text);
  assert.equal(fake.count('POST', '/customers'), 1, 'nova tentativa reaproveita o cliente');
  assert.equal(conta('u-bia').asaas_customer_id, clienteGravado);
});

test('12.11 (F23-11) checkout aguardando pagamento dá 409 awaiting_payment com a fatura existente; assinante dá already_subscribed', async (t) => {
  const { call, fake, db } = await montarCobranca(t);
  const primeiro = await call('u-bia', 'POST', '/api/billing/checkout', checkout());
  const segundo = await call('u-bia', 'POST', '/api/billing/checkout', checkout({ plan: 'business' }));
  assert.equal(segundo.status, 409);
  assert.equal(segundo.json.code, 'awaiting_payment');
  assert.equal(segundo.json.invoice_url, primeiro.json.invoice_url);
  assert.equal(fake.count('POST', '/subscriptions'), 1, 'não cria segunda assinatura');
  assinante(db, 'u-bia', { plan: 'pro', plan_status: 'active', paid_until: futuro, pending_plan: null, pending_plan_cycle: null, had_paid_plan: 1 });
  const ativo = await call('u-bia', 'POST', '/api/billing/checkout', checkout());
  assert.equal(ativo.status, 409);
  assert.equal(ativo.json.code, 'already_subscribed');
});

test('12.11 (F23-11) reativar: nextDueDate = max(hoje, paid_until) em Fortaleza', async (t) => {
  const { call, fake, db } = await montarCobranca(t);
  // Cancelada, pago até o fim de 24/03 em Fortaleza.
  assinante(db, 'u-bia', { plan: 'pro', plan_status: 'canceled', paid_until: '2027-03-25T02:59:59.999Z', billing_cycle: 'monthly', had_paid_plan: 1 });
  assert.equal((await call('u-bia', 'POST', '/api/billing/checkout', checkout())).status, 200);
  assert.equal(fake.calls.find((c) => c.path === '/subscriptions').body.nextDueDate, '2027-03-24');
  // Período já vencido: hoje.
  assinante(db, 'u-caio', { plan: 'pro', plan_status: 'canceled', paid_until: '2027-02-01T02:59:59.999Z', had_paid_plan: 1 });
  assert.equal((await call('u-caio', 'POST', '/api/billing/checkout', checkout({ cpf_cnpj: CNPJ }))).status, 200);
  assert.equal(fake.calls.filter((c) => c.path === '/subscriptions')[1].body.nextDueDate, '2027-03-10');
});

test('limite: 5 checkouts por conta por hora', async (t) => {
  const { call, fake, state } = await montarCobranca(t);
  for (let i = 0; i < 5; i += 1) {
    fake.failNext({ method: 'POST', path: '/subscriptions', kind: 'status', status: 500 });
    assert.equal((await call('u-bia', 'POST', '/api/billing/checkout', checkout())).status, 502);
  }
  const barrado = await call('u-bia', 'POST', '/api/billing/checkout', checkout());
  assert.equal(barrado.status, 429);
  assert.equal(barrado.json.code, 'rate_limited');
  assert.equal((await call('u-caio', 'POST', '/api/billing/checkout', checkout())).status, 200, 'outra conta não é afetada');
  state.now += 60 * 60 * 1000 + 1000;
  assert.equal((await call('u-bia', 'POST', '/api/billing/checkout', checkout())).status, 200);
});

test('cancelar: DELETE no Asaas, canceled, mantém paid_until; sem assinatura 409; 404 conta como já cancelada; rede fora não muda nada', async (t) => {
  const { call, fake, db, conta } = await montarCobranca(t);
  assert.equal((await call('u-bia', 'POST', '/api/billing/cancel')).json.code, 'no_subscription');
  await call('u-bia', 'POST', '/api/billing/checkout', checkout());
  const sub = conta('u-bia').asaas_subscription_id;
  assinante(db, 'u-bia', { plan: 'pro', plan_status: 'active', paid_until: futuro, pending_plan: null, had_paid_plan: 1 });
  fake.failNext({ method: 'DELETE', kind: 'network' });
  const fora = await call('u-bia', 'POST', '/api/billing/cancel');
  assert.equal(fora.status, 502);
  assert.equal(conta('u-bia').plan_status, 'active');
  const ok = await call('u-bia', 'POST', '/api/billing/cancel');
  assert.equal(ok.status, 200, ok.text);
  assert.equal(fake.subscriptions.get(sub).deleted, true);
  assert.equal(ok.json.access.cancel_at_period_end, true);
  assert.equal(ok.json.access.paid_until, futuro);
  const row = conta('u-bia');
  assert.equal(row.plan_status, 'canceled');
  assert.equal(row.paid_until, futuro);
  assert.equal(row.asaas_subscription_id, null);
  // Já apagada no painel: 404 do Asaas conta como cancelada.
  await call('u-caio', 'POST', '/api/billing/checkout', checkout());
  const subCaio = conta('u-caio').asaas_subscription_id;
  fake.subscriptions.delete(subCaio);
  assert.equal((await call('u-caio', 'POST', '/api/billing/cancel')).status, 200);
  assert.equal(conta('u-caio').plan_status, 'canceled');
});

test('troca: upgrade gera cobrança da diferença e só vale depois do pagamento; 12.13 downgrade no fim do período com updatePendingPayments false', async (t) => {
  const { call, fake, db, conta, state } = await montarCobranca(t);
  state.env = { ...state.env, PRAXIS_PLAN_ENFORCEMENT: '1' };
  await call('u-bia', 'POST', '/api/billing/checkout', checkout());
  const sub = conta('u-bia').asaas_subscription_id;
  assinante(db, 'u-bia', { plan: 'pro', plan_status: 'active', billing_cycle: 'monthly', paid_until: futuro, pending_plan: null, pending_plan_cycle: null, had_paid_plan: 1 });
  assert.equal((await call('u-bia', 'POST', '/api/billing/change', { plan: 'pro', cycle: 'monthly' })).json.code, 'same_plan');

  const subida = await call('u-bia', 'POST', '/api/billing/change', { plan: 'business', cycle: 'monthly' });
  assert.equal(subida.status, 200, subida.text);
  assert.equal(subida.json.scheduled, 'now_after_payment');
  assert.equal(subida.json.access.effective_plan, 'pro', 'upgrade não vale antes do pagamento');
  assert.match(subida.json.payment_id, /^pay_/, 'upgrade cria cobrança avulsa da diferença');
  const diffPayment = fake.calls.filter((c) => c.method === 'POST' && c.path === '/payments').at(-1).body;
  assert.equal(diffPayment.installmentCount, undefined);
  assert.ok(diffPayment.value >= 5 && diffPayment.value <= 20, `diferença proporcional: ${diffPayment.value}`);
  assert.equal(conta('u-bia').plan, 'pro');
  assert.equal(conta('u-bia').pending_plan, 'business');

  const anual = await call('u-bia', 'POST', '/api/billing/change', { plan: 'pro', cycle: 'yearly' });
  assert.equal(anual.json.scheduled, 'now_after_payment', 'mensal para anual é subida');
  const anualPayment = fake.calls.filter((c) => c.method === 'POST' && c.path === '/payments').at(-1).body;
  assert.equal(anualPayment.installmentCount, undefined, 'anual nunca parcelado');
  assert.ok(anualPayment.value > 200 && anualPayment.value <= 299, `anual com crédito do mês: ${anualPayment.value}`);

  assinante(db, 'u-bia', { plan: 'business', billing_cycle: 'monthly', pending_plan: null, pending_plan_cycle: null, asaas_pending_payment_id: null });
  const valoresAntes = fake.paymentsOf(sub).map((p) => p.value);
  const descida = await call('u-bia', 'POST', '/api/billing/change', { plan: 'pro', cycle: 'monthly' });
  assert.equal(descida.status, 200);
  assert.equal(descida.json.scheduled, 'at_period_end');
  const update = fake.calls.filter((c) => c.method === 'POST' && c.path === `/subscriptions/${sub}`).at(-1).body;
  assert.deepEqual(update, { value: 29.9, cycle: 'MONTHLY', updatePendingPayments: false });
  assert.equal(descida.json.access.effective_plan, 'business', 'segue Business até paid_until');
  assert.equal(conta('u-bia').pending_plan, 'pro');
  // A fatura do período corrente não baixa de valor.
  assert.deepEqual(fake.paymentsOf(sub).map((p) => p.value), valoresAntes);

  const gratis = await call('u-bia', 'POST', '/api/billing/change', { plan: 'free' });
  assert.equal(gratis.status, 200);
  assert.equal(conta('u-bia').plan_status, 'canceled');
  assert.equal(fake.subscriptions.get(sub).deleted, true);
  assert.equal((await call('u-caio', 'POST', '/api/billing/change', { plan: 'business', cycle: 'monthly' })).json.code, 'no_subscription');
});

test('assinatura: próxima cobrança e fatura lidas do Asaas; rede fora dá campos nulos, nunca 500', async (t) => {
  const { call, fake, db, conta, state } = await montarCobranca(t);
  await call('u-bia', 'POST', '/api/billing/checkout', checkout());
  assinante(db, 'u-bia', { plan: 'pro', plan_status: 'active', billing_cycle: 'monthly', paid_until: futuro, pending_plan: null, had_paid_plan: 1 });
  const sub = conta('u-bia').asaas_subscription_id;
  const lida = await call('u-bia', 'GET', '/api/billing/subscription');
  assert.equal(lida.status, 200);
  assert.equal(lida.json.next_due_date, '2027-03-10');
  assert.equal(lida.json.invoice_url, fake.paymentsOf(sub)[0].invoiceUrl);
  assert.equal(lida.json.cycle, 'monthly');
  assert.equal(lida.json.can_cancel, true);
  assert.equal(lida.json.can_change, true);
  assert.equal(lida.json.access.effective_plan, 'pro');
  state.now += 61 * 1000; // passa o cache de 60 s (A234-3)
  fake.failNext({ kind: 'network' });
  const fora = await call('u-bia', 'GET', '/api/billing/subscription');
  assert.equal(fora.status, 200);
  assert.equal(fora.json.invoice_url, null);
  assert.equal(fora.json.next_due_date, null);
});

test('A234-3 assinatura: 20 GET seguidos (ou em paralelo) = no máximo 1 leitura no Asaas por conta em 60 s', async (t) => {
  const { call, fake, db, conta, state } = await montarCobranca(t);
  await call('u-bia', 'POST', '/api/billing/checkout', checkout());
  await call('u-caio', 'POST', '/api/billing/checkout', checkout());
  const LISTA = /^\/subscriptions\/[^/]+\/payments/;
  const leituras = () => fake.count('GET', LISTA);
  const antes = leituras();
  for (let i = 0; i < 20; i += 1) {
    const res = await call('u-bia', 'GET', '/api/billing/subscription');
    assert.equal(res.status, 200);
    assert.equal(res.json.next_due_date, '2027-03-10');
  }
  assert.equal(leituras() - antes, 1, '20 GET seguidos');
  fake.setDelay(60); // as 20 leituras se sobrepõem de verdade
  await Promise.all(Array.from({ length: 20 }, () => call('u-caio', 'GET', '/api/billing/subscription')));
  fake.setDelay(0);
  assert.equal(leituras() - antes, 2, 'outra conta tem a própria leitura, e 20 em paralelo viram 1');
  // Depois de 60 s lê de novo.
  state.now += 61 * 1000;
  await call('u-bia', 'GET', '/api/billing/subscription');
  assert.equal(leituras() - antes, 3);
  // A conta mudou (webhook confirmou e estendeu): lê de novo na hora, sem esperar o minuto.
  assinante(db, 'u-bia', { plan: 'pro', plan_status: 'active', billing_cycle: 'monthly', paid_until: futuro, pending_plan: null, had_paid_plan: 1 });
  await call('u-bia', 'GET', '/api/billing/subscription');
  assert.equal(leituras() - antes, 4);
  // Cancelar limpa a assinatura: nada mais é lido.
  assert.equal((await call('u-bia', 'POST', '/api/billing/cancel')).status, 200);
  const depois = leituras();
  const sem = await call('u-bia', 'GET', '/api/billing/subscription');
  assert.equal(sem.json.invoice_url, null);
  assert.equal(leituras(), depois);
  void conta;
});

test('conciliação: só titular (sessão ou chave), sem dado pessoal, totais sem repetir pagamento', async (t) => {
  const { call, db } = await montarCobranca(t);
  const insert = db.prepare(`INSERT INTO praxis_billing_events (event_id, event_type, payment_id, subscription_id, customer_id, user_id,
    value_cents, status, received_at, payment_status) VALUES (?, ?, ?, 'sub_1', 'cus_1', ?, ?, ?, ?, ?)`);
  insert.run('evt_1', 'PAYMENT_CONFIRMED', 'pay_1', 'u-bia', 2990, 'processed', '2027-03-01T10:00:00.000Z', 'CONFIRMED');
  insert.run('evt_2', 'PAYMENT_RECEIVED', 'pay_1', 'u-bia', 2990, 'processed', '2027-03-02T10:00:00.000Z', 'RECEIVED');
  insert.run('evt_3', 'PAYMENT_CONFIRMED', 'pay_2', 'u-caio', 4990, 'processed', '2027-03-03T10:00:00.000Z', 'CONFIRMED');
  insert.run('evt_4', 'PAYMENT_REFUNDED', 'pay_2', 'u-caio', 4990, 'processed', '2027-03-04T10:00:00.000Z', 'REFUNDED');
  insert.run('evt_5', 'PAYMENT_CONFIRMED', 'pay_3', null, 2990, 'ignored', '2027-03-05T10:00:00.000Z', 'CONFIRMED');
  insert.run('evt_6', 'PAYMENT_CONFIRMED', 'pay_4', 'u-bia', 2990, 'processed', '2027-04-01T10:00:00.000Z', 'CONFIRMED');
  for (const who of ['u-bia', 'u-demo']) assert.equal((await call(who, 'GET', '/api/billing/reconciliation')).status, 403);
  assert.equal((await call('u-bia', 'GET', '/api/billing/reconciliation')).json.code, 'owner_only');
  const res = await call('chave', 'GET', '/api/billing/reconciliation?from=2027-03-01&to=2027-03-31');
  assert.equal(res.status, 200, res.text);
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(res.json.events.map((e) => e.event_id), ['evt_1', 'evt_2', 'evt_3', 'evt_4', 'evt_5']);
  const ref = createHash('sha256').update('u-bia').digest('hex').slice(0, 12);
  assert.equal(res.json.events[0].account_ref, ref);
  assert.equal(res.json.events[4].account_ref, null);
  assert.deepEqual(Object.keys(res.json.events[0]).sort(),
    ['account_ref', 'event_id', 'event_type', 'payment_id', 'received_at', 'status', 'subscription_id', 'value_cents']);
  assert.equal(res.text.includes('u-bia'), false);
  assert.equal(res.text.includes('Bia'), false);
  assert.deepEqual(res.json.totals, { confirmed_cents: 2990 + 4990, refunded_cents: 4990, count: 5 });
  assert.equal((await call('u-owner', 'GET', '/api/billing/reconciliation?from=2027-03-01&to=2027-03-31')).status, 200);
  assert.equal((await call('chave', 'GET', '/api/billing/reconciliation?from=2027-3-1&to=2027-03-31')).json.code, 'invalid_range');
});

test('12.15 (F23-15) erro do Asaas com o CPF e o nome: nada disso vai para a resposta nem para o log', async (t) => {
  const { call, fake, logs } = await montarCobranca(t);
  fake.failNext({
    method: 'POST', path: '/customers', kind: 'status', status: 400,
    body: { errors: [{ code: 'invalid_cpfCnpj', description: `O CPF/CNPJ 529.982.247-25 (${CPF}) de Bia Teste é inválido.` }] },
  });
  const res = await call('u-bia', 'POST', '/api/billing/checkout', checkout());
  assert.equal(res.status, 400);
  assert.equal(res.json.code, 'billing_rejected');
  const saida = res.text + '\n' + logs.join('\n');
  for (const proibido of [CPF, '529.982.247-25', 'Bia Teste', 'invalid_cpfCnpj']) assert.equal(saida.includes(proibido), false, proibido);
  assert.ok(logs.some((linha) => /\[billing\].*asaas_400/.test(linha)), 'o log leva só o código curto');
});
