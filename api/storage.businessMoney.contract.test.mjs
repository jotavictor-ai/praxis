/**
 * Mission Control, fase 3A: contrato dos domínios do dinheiro do negócio (`bizReceivables`, `bizCosts`,
 * `bizCostAllocations`, e os eventos em lote gravados por `bizEvents` com reserva de até 1000) nos dois motores, com as
 * mesmas asserções: linha à risca, filtros, ordem, UNIQUE (external_ref, key e o par custo e negócio),
 * troca de external_ref, remoção de rateio, rollback de transação e isolamento entre donos.
 * No SQLite roda sempre; no Firestore, só com o emulador ligado.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { Firestore } from '@google-cloud/firestore';
import { createTestDb } from './test-support/helpers.mjs';
import { createStorage } from './storage/index.js';
import { createSqliteDriver } from './storage/sqlite/driver.js';
import { createFirestoreDriver } from './storage/firestore/driver.js';
import { BUSINESS_MONEY_TABLES, allocationId } from './storage/sqlite/businessMoneyTables.js';
import { columnNames } from './storage/sqlite/financeTables.js';
import { initBusinessSchema } from './lib/businessSchema.js';
import { initBusinessMoneySchema } from './lib/businessMoneySchema.js';

async function fixture(kind) {
  const scope = new AsyncLocalStorage(), databases = new Map();
  let client;
  const driver = kind === 'sqlite' ? createSqliteDriver({
    open(owner) {
      if (!databases.has(owner)) {
        const db = createTestDb({ withProjects: true });
        initBusinessSchema(db);
        initBusinessMoneySchema(db);
        databases.set(owner, db);
      }
      return databases.get(owner);
    },
  }) : (() => {
    const host = process.env.FIRESTORE_EMULATOR_HOST;
    assert.match(host || '', /^(127\.0\.0\.1|localhost):\d+$/);
    client = new Firestore({ projectId: 'demo-praxis-storage', host, ssl: false });
    return createFirestoreDriver({ client, root: client.collection('businessMoneyContractRuns').doc(randomUUID()) });
  })();
  return {
    storage: createStorage({ driver, currentOwner: () => scope.getStore() }),
    as: (owner, fn) => scope.run(owner, fn),
    close: async () => { for (const db of databases.values()) db.close(); if (client) await client.terminate(); },
  };
}

const T1 = '2026-12-01T10:00:00.000Z', T2 = '2026-12-01T11:00:00.000Z';
const receivable = (id, extra = {}) => ({
  id, deal_id: 'd1', kind: 'mensalidade', description: null, amount_cents: 150000, due_on: '2026-12-10', status: 'prevista',
  received_on: null, method: null, external_ref: null, source: 'midas', created_at: T1, updated_at: T1, ...extra,
});
const cost = (id, extra = {}) => ({
  id, key: id, name: id, amount_cents: 10000, cadence: 'mensal', incurred_on: null, category: 'infra', paid_by: null,
  active: 1, note: null, source: 'midas', created_at: T1, updated_at: T1, ...extra,
});
const allocation = (costId, dealId, extra = {}) => ({
  id: allocationId(costId, dealId), cost_id: costId, deal_id: dealId, share_bps: 4000, created_at: T1, ...extra,
});
const event = (id, extra = {}) => ({
  id, entity_type: 'deal', entity_id: 'd1', kind: 'dinheiro', summary: id, actor: 'midas', payload_json: null,
  date: '2026-12-01', created_at: T1, ...extra,
});

async function sampleData(s) {
  await s.bizReceivables.create(receivable('r-dez-b', { due_on: '2026-12-10', created_at: T2 }));
  await s.bizReceivables.create(receivable('r-nov', { due_on: '2026-11-10', status: 'recebida', received_on: '2026-11-09', external_ref: 'pay_nov' }));
  await s.bizReceivables.create(receivable('r-dez-a', { due_on: '2026-12-10', created_at: T1, deal_id: 'd2' }));
  await s.bizReceivables.create(receivable('r-dez-empate', { due_on: '2026-12-10', created_at: T1, kind: 'implantacao' }));
  await s.bizReceivables.create(receivable('r-jan', { due_on: '2027-01-10', status: 'cobrada', external_ref: 'pay_jan' }));
  await s.bizCosts.create(cost('vps', { name: 'VPS' }));
  await s.bizCosts.create(cost('anual', { name: 'Domínio', cadence: 'anual', amount_cents: 120000 }));
  await s.bizCosts.create(cost('ia', { name: 'API de IA', amount_cents: null, category: 'ia' }));
  await s.bizCostAllocations.create(allocation('vps', 'd2', { share_bps: 3000, created_at: T2 }));
  await s.bizCostAllocations.create(allocation('vps', 'd1', { created_at: T1 }));
  await s.bizCostAllocations.create(allocation('ia', 'd1', { share_bps: 10000, created_at: T1 }));
}

for (const kind of ['sqlite', 'firestore']) {
  test(`${kind}: contrato do dinheiro do negócio (parcelas, custos e rateios)`, { skip: kind === 'firestore' && !process.env.FIRESTORE_EMULATOR_HOST }, async (t) => {
    const f = await fixture(kind); t.after(f.close);
    const { storage: s, as } = f;

    await t.test('sem escopo falha fechado; linha incompleta, campo estranho, fração de centavo e tipo errado são recusados', async () => {
      await assert.rejects(() => s.bizReceivables.list(), { code: 'tenant_scope_missing' });
      await as('alice', async () => {
        const { source: _s, ...missing } = receivable('x');
        await assert.rejects(() => s.bizReceivables.create(missing), { code: 'incomplete_business_row' });
        await assert.rejects(() => s.bizReceivables.create(receivable('x', { owner: 'bob' })), { code: 'unknown_business_field' });
        await assert.rejects(() => s.bizReceivables.create(receivable('x', { amount_cents: 10.5 })), { code: 'invalid_business_value' });
        await assert.rejects(() => s.bizReceivables.create(receivable('x', { amount_cents: null })), { code: 'invalid_business_value' });
        await assert.rejects(() => s.bizCosts.create(cost('x', { amount_cents: 99.9 })), { code: 'invalid_business_value' });
        await assert.rejects(() => s.bizCosts.create(cost('x', { active: true })), { code: 'invalid_business_value' });
        await assert.rejects(() => s.bizCostAllocations.create(allocation('c', 'd', { share_bps: 0.5 })), { code: 'invalid_business_value' });
        await assert.rejects(() => s.bizCostAllocations.create({ ...allocation('c', 'd'), id: 'outro' }), { code: 'invalid_allocation_id' });
        await assert.rejects(() => s.bizCostAllocations.create({ ...allocation('c', 'd'), id: 'c:x:d', cost_id: 'c:x' }), { code: 'invalid_allocation_id' });
        await assert.rejects(() => s.bizReceivables.list({ deal_id: ['d1'] }), { code: 'invalid_business_query' });
        await assert.rejects(() => s.bizReceivables.list({ kind: 'mensalidade' }), { code: 'invalid_business_query' });
        await assert.rejects(() => s.bizReceivables.patch('x', { id: 'y' }), { code: 'immutable_record_id' });
        await assert.rejects(() => s.bizReceivables.patch('x', { external_ref: 'pay' }), { code: 'previous_unique_required' });
        await assert.rejects(() => s.bizCosts.patch('x', { key: 'y' }), { code: 'immutable_unique_field' });
        await assert.rejects(() => s.bizCostAllocations.patch('x', { deal_id: 'y' }), { code: 'immutable_allocation_pair' });
        await assert.rejects(() => s.bizCosts.patch('x', {}), { code: 'empty_patch' });
        await assert.rejects(() => s.bizEvents.create(event('x', { summary: null })), { code: 'invalid_business_value' });
        assert.equal(typeof s.bizReceivables.remove, 'undefined', 'parcela não é apagada nesta fase');
        assert.equal(typeof s.bizCosts.remove, 'undefined', 'custo não é apagado nesta fase');
        assert.equal(s.bizMoneyEvents, undefined, 'fase 5A: o gravador à parte saiu; o lote grava por bizEvents');
        assert.deepEqual(await s.bizReceivables.list(), []);
      });
    });

    await t.test('CRUD: cria, lê, altera e devolve as colunas na ordem da tabela; zero é zero e null é null', async () => as('crud', async () => {
      const made = await s.bizReceivables.create(receivable('r1', { amount_cents: 0, description: 'Implantação 1/2' }));
      assert.deepEqual(await s.bizReceivables.get('r1'), made);
      assert.deepEqual(Object.keys(made), columnNames(BUSINESS_MONEY_TABLES.bizReceivables));
      assert.equal((await s.bizReceivables.get('r1')).amount_cents, 0, 'zero gravado continua zero');
      await s.bizReceivables.patch('r1', { status: 'recebida', received_on: '2026-12-09', description: null, updated_at: T2 });
      const after = await s.bizReceivables.get('r1');
      assert.deepEqual([after.status, after.received_on, after.description, after.amount_cents], ['recebida', '2026-12-09', null, 0]);
      await assert.rejects(() => s.bizReceivables.patch('ninguem', { status: 'cobrada' }), { code: 'not_found' });

      const vps = await s.bizCosts.create(cost('c1', { key: 'vps', amount_cents: null }));
      assert.deepEqual(Object.keys(vps), columnNames(BUSINESS_MONEY_TABLES.bizCosts));
      assert.equal((await s.bizCosts.get('c1')).amount_cents, null, 'custo sem dado continua null');
      assert.deepEqual(await s.bizCosts.findUnique('key', 'vps'), vps);
      assert.equal(await s.bizCosts.findUnique('key', 'nada'), null);
      await s.bizCosts.patch('c1', { amount_cents: 4990, updated_at: T2 });
      assert.equal((await s.bizCosts.get('c1')).amount_cents, 4990);

      const share = await s.bizCostAllocations.create(allocation('c1', 'd1'));
      assert.equal(share.id, 'c1:d1');
      assert.deepEqual(Object.keys(share), columnNames(BUSINESS_MONEY_TABLES.bizCostAllocations));
      await s.bizCostAllocations.patch(share.id, { share_bps: 2500 });
      assert.equal((await s.bizCostAllocations.get(share.id)).share_bps, 2500);
      await s.bizCostAllocations.remove(share.id);
      assert.equal(await s.bizCostAllocations.get(share.id), null, 'rateio removido');
      await s.bizCostAllocations.create(allocation('c1', 'd1', { share_bps: 100 }));
      assert.equal((await s.bizCostAllocations.get('c1:d1')).share_bps, 100, 'o par volta depois de removido');
    }));

    await t.test('filtros e ordem iguais nos dois motores', async () => as('ordem', async () => {
      await sampleData(s);
      assert.deepEqual((await s.bizReceivables.list()).map((r) => r.id), ['r-nov', 'r-dez-a', 'r-dez-empate', 'r-dez-b', 'r-jan'], 'vencimento, criação, inserção');
      assert.deepEqual((await s.bizReceivables.list({ deal_id: 'd1' })).map((r) => r.id), ['r-nov', 'r-dez-empate', 'r-dez-b', 'r-jan']);
      assert.deepEqual((await s.bizReceivables.list({ deal_id: 'd1', status: 'prevista' })).map((r) => r.id), ['r-dez-empate', 'r-dez-b']);
      assert.deepEqual((await s.bizCosts.list()).map((r) => r.id), ['ia', 'anual', 'vps'], 'custos por nome');
      assert.deepEqual((await s.bizCostAllocations.list({ cost_id: 'vps' })).map((r) => r.deal_id), ['d1', 'd2'], 'rateios por criação');
      assert.deepEqual((await s.bizCostAllocations.list({ deal_id: 'd1' })).map((r) => r.cost_id), ['ia', 'vps'], 'empate: fração maior primeiro');
      assert.deepEqual((await s.bizCostAllocations.list()).map((r) => r.id), ['ia:d1', 'vps:d1', 'vps:d2']);
      await s.bizCostAllocations.create(allocation('vps', 'd0', { share_bps: 4000, created_at: T1 }));
      assert.deepEqual((await s.bizCostAllocations.list({ cost_id: 'vps' })).map((r) => r.deal_id), ['d0', 'd1', 'd2'], 'empate total: pelo id, não pela inserção');
    }));

    await t.test('únicos: external_ref quando preenchido, key do custo e o par custo e negócio', async () => as('unicos', async () => {
      await s.bizReceivables.create(receivable('r1'));
      await s.bizReceivables.create(receivable('r2'));
      assert.equal((await s.bizReceivables.list()).length, 2, 'vários sem external_ref convivem');
      await s.bizReceivables.create(receivable('r3', { external_ref: 'pay_1' }));
      await assert.rejects(() => s.bizReceivables.create(receivable('r4', { external_ref: 'pay_1' })), { code: 'already_exists' });
      await assert.rejects(() => s.transaction(async (tx) => { await tx.bizReceivables.reserve(1); await tx.bizReceivables.create(receivable('r5', { external_ref: 'pay_1' })); }), { code: 'already_exists' });
      assert.equal(await s.bizReceivables.get('r5'), null);
      assert.equal((await s.bizReceivables.findUnique('external_ref', 'pay_1')).id, 'r3');

      // Trocar o external_ref: o antigo fica livre, o novo passa a valer; limpar também libera.
      await s.transaction(async (tx) => { await tx.bizReceivables.patch('r1', { external_ref: 'pay_2', updated_at: T2 }, null); });
      assert.equal((await s.bizReceivables.findUnique('external_ref', 'pay_2')).id, 'r1');
      await assert.rejects(() => s.transaction(async (tx) => { await tx.bizReceivables.patch('r2', { external_ref: 'pay_2' }, null); }), { code: 'already_exists' });
      assert.equal((await s.bizReceivables.get('r2')).external_ref, null, 'troca recusada não gravou');
      await s.transaction(async (tx) => { await tx.bizReceivables.patch('r3', { external_ref: 'pay_3' }, 'pay_1'); });
      await s.bizReceivables.create(receivable('r6', { external_ref: 'pay_1' }));
      await s.transaction(async (tx) => { await tx.bizReceivables.patch('r6', { external_ref: null }, 'pay_1'); });
      await s.bizReceivables.create(receivable('r7', { external_ref: 'pay_1' }));
      assert.equal((await s.bizReceivables.findUnique('external_ref', 'pay_1')).id, 'r7');

      await s.bizCosts.create(cost('c1', { key: 'vps' }));
      await assert.rejects(() => s.bizCosts.create(cost('c2', { key: 'vps' })), { code: 'already_exists' });
      await s.bizCostAllocations.create(allocation('c1', 'd1'));
      await assert.rejects(() => s.bizCostAllocations.create(allocation('c1', 'd1', { share_bps: 10 })), { code: 'already_exists' });
      await assert.rejects(() => s.transaction(async (tx) => {
        await tx.bizCostAllocations.reserve(2);
        await tx.bizCostAllocations.create(allocation('c1', 'd2'));
        await tx.bizCostAllocations.create(allocation('c1', 'd2'));
      }), { code: 'already_exists' });
      assert.equal(await s.bizCostAllocations.get('c1:d2'), null);
      await as('outra-conta', async () => {
        await s.bizCosts.create(cost('c9', { key: 'vps' }));
        await s.bizReceivables.create(receivable('r9', { external_ref: 'pay_1' }));
      });
    }));

    await t.test('eventos em lote: mais de 50 numa transação, lidos pelo histórico do negócio', async () => as('eventos', async () => {
      await s.transaction(async (tx) => {
        await tx.bizEvents.reserve(60);
        for (let i = 0; i < 60; i += 1) await tx.bizEvents.create(event(`ev-${String(i).padStart(2, '0')}`, { created_at: T1 }));
      });
      const listed = await s.bizEvents.list({ entity_type: 'deal', entity_id: 'd1' });
      assert.equal(listed.length, 60);
      assert.deepEqual(listed.slice(0, 2).map((e) => e.id), ['ev-00', 'ev-01'], 'empate: ordem de inserção');
      assert.deepEqual(await s.bizEvents.get('ev-59'), event('ev-59'));
      // Uma nova criação pela fase 1 continua a sequência sem colidir.
      await s.bizEvents.create(event('ev-depois'));
      assert.equal((await s.bizEvents.list({ entity_type: 'deal' })).at(-1).id, 'ev-depois');
      await s.transaction(async (tx) => { await tx.bizEvents.reserve(1000); });
      await assert.rejects(() => s.transaction(async (tx) => { await tx.bizEvents.reserve(1001); }), { code: 'invalid_reservation' });
      await assert.rejects(() => s.transaction(async (tx) => { await tx.bizEvents.create(event('sem-reserva')); }), { code: 'sequence_not_reserved' });
    }));

    await t.test('rollback: falha depois de gravar desfaz parcela, custo, rateio e evento, e libera os únicos', async () => as('rollback', async () => {
      await s.bizReceivables.create(receivable('r-antes'));
      await assert.rejects(() => s.transaction(async (tx) => {
        await tx.bizReceivables.reserve(1);
        await tx.bizCosts.reserve(1);
        await tx.bizCostAllocations.reserve(1);
        await tx.bizEvents.reserve(1);
        await tx.bizReceivables.create(receivable('r1', { external_ref: 'pay_x' }));
        await tx.bizReceivables.patch('r-antes', { status: 'cancelada', external_ref: 'pay_y' }, null);
        await tx.bizCosts.create(cost('c1', { key: 'vps' }));
        await tx.bizCostAllocations.create(allocation('c1', 'd1'));
        await tx.bizEvents.create(event('e1'));
        throw new Error('falhou no meio');
      }), /falhou no meio/);
      assert.equal(await s.bizReceivables.get('r1'), null);
      assert.deepEqual(await s.bizReceivables.get('r-antes'), receivable('r-antes'));
      assert.equal(await s.bizCosts.get('c1'), null);
      assert.equal(await s.bizCostAllocations.get('c1:d1'), null);
      assert.equal(await s.bizEvents.get('e1'), null);
      await s.bizReceivables.create(receivable('r2', { external_ref: 'pay_x' }));
      await s.bizReceivables.create(receivable('r3', { external_ref: 'pay_y' }));
      await s.bizCosts.create(cost('c2', { key: 'vps' }));
    }));

    await t.test('duas contas não se cruzam', async () => {
      await as('alice', async () => {
        await s.bizReceivables.create(receivable('mesmo', { amount_cents: 1 }));
        await s.bizCosts.create(cost('mesmo', { amount_cents: 1 }));
        await s.bizCostAllocations.create(allocation('mesmo', 'd1'));
      });
      await as('bob', () => s.bizReceivables.create(receivable('mesmo', { amount_cents: 2 })));
      assert.equal((await as('alice', () => s.bizReceivables.get('mesmo'))).amount_cents, 1);
      assert.equal((await as('bob', () => s.bizReceivables.get('mesmo'))).amount_cents, 2);
      assert.equal(await as('bob', () => s.bizCosts.get('mesmo')), null);
      assert.deepEqual(await as('vazio', () => s.bizReceivables.list()), []);
      assert.deepEqual(await as('vazio', () => s.bizCosts.list()), []);
      assert.deepEqual(await as('vazio', () => s.bizCostAllocations.list()), []);
    });
  });
}

test('dinheiro: mesmas linhas e mesma ordem, byte a byte, nos dois motores', { skip: !process.env.FIRESTORE_EMULATOR_HOST }, async (t) => {
  const sql = await fixture('sqlite'), fire = await fixture('firestore');
  t.after(sql.close); t.after(fire.close);
  const replay = (f) => f.as('paridade', async () => {
    await sampleData(f.storage);
    const s = f.storage;
    return JSON.stringify([
      await s.bizReceivables.list(), await s.bizReceivables.list({ deal_id: 'd1', status: 'prevista' }),
      await s.bizCosts.list(), await s.bizCostAllocations.list(), await s.bizCostAllocations.list({ cost_id: 'vps' }),
    ]);
  });
  assert.equal(await replay(fire), await replay(sql));
});
