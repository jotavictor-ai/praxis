/**
 * FROZEN LF2/3 2.3 com a revisão do Argos (12.7): exclusão de conta com assinatura. Antes de apagar, a assinatura e o
 * cliente do Asaas vão para praxis_pending_billing_cancels (só controle); a exclusão tenta cancelar na hora (rede fora
 * não impede) e a limpeza repete até 200 ou 404, com intervalo crescente. Eventos de cobrança ficam sem user_id.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAccountApp } from './test-support/accountApp.mjs';
import { createFakeAsaas } from './test-support/fakeAsaas.mjs';
import { ENV_LIGADO } from './test-support/billingApp.mjs';
import { billingConfig } from './lib/billing/config.js';
import { createAsaasClient } from './lib/billing/asaasClient.js';
import { processPendingBillingCancels } from './lib/billing/cancelQueue.js';

const CONFIRM = 'EXCLUIR';
const MIN = 60 * 1000;

async function montar(t, { env = { ...ENV_LIGADO } } = {}) {
  const fake = createFakeAsaas();
  const state = { env, now: Date.parse('2027-03-10T15:00:00.000Z') };
  const logs = [];
  const log = { log: (...a) => logs.push(a.join(' ')), warn: (...a) => logs.push(a.join(' ')), error: (...a) => logs.push(a.join(' ')) };
  const config = () => billingConfig(state.env);
  const client = createAsaasClient({ fetch: fake.fetch, config });
  let controlDb = null;
  const cancelBilling = () => processPendingBillingCancels(controlDb, { client, config, now: () => state.now, log });
  const app = await buildAccountApp(t, { deletionExtra: { cancelBilling } });
  controlDb = app.controlDb;
  // Conta com assinatura no Asaas falso.
  const conta = await app.newPasswordAccount('bia.cobranca');
  const cliente = await fake.fetch('https://api-sandbox.asaas.com/v3/customers', { method: 'POST',
    headers: { access_token: 'chave-falsa-do-asaas' }, body: JSON.stringify({ name: 'x', cpfCnpj: '52998224725', externalReference: conta.id }) }).then((r) => r.json());
  const assinatura = await fake.fetch('https://api-sandbox.asaas.com/v3/subscriptions', { method: 'POST',
    headers: { access_token: 'chave-falsa-do-asaas' }, body: JSON.stringify({ customer: cliente.id, cycle: 'MONTHLY', value: 29.9, nextDueDate: '2027-03-10' }) }).then((r) => r.json());
  controlDb.prepare(`UPDATE praxis_users SET plan = 'pro', plan_status = 'active', asaas_customer_id = ?, asaas_subscription_id = ?
    WHERE id = ?`).run(cliente.id, assinatura.id, conta.id);
  controlDb.prepare(`INSERT INTO praxis_billing_events (event_id, event_type, user_id, status, received_at, value_cents)
    VALUES ('evt_da_bia', 'PAYMENT_CONFIRMED', ?, 'processed', '2027-03-10T15:00:00.000Z', 2990)`).run(conta.id);
  fake.calls.length = 0;
  const excluir = () => app.call('DELETE', '/api/auth/account', { cookie: conta.cookie, body: { confirm: CONFIRM, password: conta.password } });
  const fila = () => controlDb.prepare('SELECT * FROM praxis_pending_billing_cancels').all();
  return { app, fake, state, logs, conta, cliente, assinatura, excluir, fila, cancelBilling, controlDb };
}

test('12.7 (F23-7) exclusão com assinatura: fila antes de apagar, DELETE da assinatura e do cliente no Asaas, eventos sem user_id', async (t) => {
  const ctx = await montar(t);
  const res = await ctx.excluir();
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(ctx.controlDb.prepare('SELECT 1 FROM praxis_users WHERE id = ?').get(ctx.conta.id), undefined);
  assert.equal(ctx.fake.count('DELETE', `/subscriptions/${ctx.assinatura.id}`), 1);
  assert.equal(ctx.fake.count('DELETE', `/customers/${ctx.cliente.id}`), 1);
  assert.equal(ctx.fake.subscriptions.get(ctx.assinatura.id).deleted, true);
  const [linha] = ctx.fila();
  assert.equal(linha.subscription_id, ctx.assinatura.id);
  assert.equal(linha.customer_id, ctx.cliente.id);
  assert.ok(linha.done_at, 'concluída: o Asaas respondeu 200');
  assert.equal(ctx.controlDb.prepare("SELECT user_id FROM praxis_billing_events WHERE event_id = 'evt_da_bia'").pluck().get(), null);
  const recibo = JSON.stringify(ctx.controlDb.prepare('SELECT * FROM praxis_account_deletions').all());
  assert.equal(recibo.includes(ctx.conta.id), false);
  assert.equal(recibo.includes(ctx.assinatura.id), false);
});

test('rede fora não impede a exclusão; a limpeza repete com intervalo crescente até 200, 404 conta como feito, alerta em 5', async (t) => {
  const ctx = await montar(t);
  ctx.fake.failNext({ method: 'DELETE', kind: 'network' });
  const res = await ctx.excluir();
  assert.equal(res.status, 200, 'a exclusão segue mesmo com o Asaas fora');
  assert.equal(ctx.controlDb.prepare('SELECT 1 FROM praxis_users WHERE id = ?').get(ctx.conta.id), undefined);
  let [linha] = ctx.fila();
  assert.equal(linha.attempts, 1);
  assert.equal(linha.last_error_code, 'asaas_network');
  assert.equal(linha.done_at, null);
  // Antes do intervalo, não tenta.
  const chamadas = ctx.fake.calls.length;
  await ctx.cancelBilling();
  assert.equal(ctx.fake.calls.length, chamadas);
  const tentativas = [ctx.state.now];
  for (let n = 2; n <= 5; n += 1) {
    ctx.state.now += 6 * 60 * MIN;
    ctx.fake.failNext({ method: 'DELETE', kind: 'status', status: 503 });
    await ctx.cancelBilling();
    [linha] = ctx.fila();
    assert.equal(linha.attempts, n);
    assert.equal(linha.last_error_code, 'asaas_503');
    tentativas.push(ctx.state.now);
  }
  assert.equal(ctx.logs.filter((l) => l.includes('ALERTA')).length, 1);
  // Já apagada no painel: 404 conta como cancelada.
  ctx.fake.subscriptions.delete(ctx.assinatura.id);
  ctx.state.now += 24 * 60 * MIN;
  await ctx.cancelBilling();
  [linha] = ctx.fila();
  assert.ok(linha.done_at);
  assert.equal(ctx.fake.customers.get(ctx.cliente.id).deleted, true);
  // Concluída não é refeita.
  const depois = ctx.fake.calls.length;
  ctx.state.now += 24 * 60 * MIN;
  await ctx.cancelBilling();
  assert.equal(ctx.fake.calls.length, depois);
});

test('cobrança desligada: a exclusão enfileira, mas nada sai para o Asaas', async (t) => {
  const ctx = await montar(t, { env: {} });
  assert.equal((await ctx.excluir()).status, 200);
  assert.equal(ctx.fake.calls.length, 0);
  const [linha] = ctx.fila();
  assert.equal(linha.subscription_id, ctx.assinatura.id);
  assert.equal(linha.done_at, null);
  assert.equal(linha.attempts, 0);
});

test('conta sem assinatura: nada na fila e nenhuma chamada', async (t) => {
  const ctx = await montar(t);
  ctx.controlDb.prepare('UPDATE praxis_users SET asaas_customer_id = NULL, asaas_subscription_id = NULL WHERE id = ?').run(ctx.conta.id);
  assert.equal((await ctx.excluir()).status, 200);
  assert.deepEqual(ctx.fila(), []);
  assert.equal(ctx.fake.calls.length, 0);
});
