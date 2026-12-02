/**
 * Mission Control, fase 3A: envio do Midas pelo serviço, nos dois motores (Firestore só com o emulador).
 * Tudo ou nada, idempotência, dois envios iguais em paralelo, regra do valor confirmado e o envio em
 * blocos do Firestore (limite de escritas por commit) com o mesmo resultado de um commit só.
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
import { initBusinessSchema } from './lib/businessSchema.js';
import { initBusinessMoneySchema } from './lib/businessMoneySchema.js';
import { createBusinessService } from './services/business/index.js';
import { createBusinessMoneyService } from './services/business/money.js';

const TODAY = '2026-12-10';
const NOW = () => new Date('2026-12-10T15:00:00.000Z');

async function fixture(kind, { chunkWeight } = {}) {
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
    client = new Firestore({ projectId: 'demo-praxis-storage', host: process.env.FIRESTORE_EMULATOR_HOST, ssl: false });
    return createFirestoreDriver({ client, root: client.collection('businessMoneyServiceRuns').doc(randomUUID()) });
  })();
  const storage = createStorage({ driver, currentOwner: () => scope.getStore() });
  const business = createBusinessService({ storage, today: () => TODAY, now: NOW });
  const commits = { count: 0 };
  const counted = { ...storage, transaction: (callback) => { commits.count += 1; return storage.transaction(callback); } };
  const money = createBusinessMoneyService({ storage: counted, today: () => TODAY, now: NOW, ...(chunkWeight ? { chunkWeight } : {}) });
  const as = (fn) => scope.run('dono', fn);
  await as(async () => {
    const rede = await business.createClient({ slug: 'rede', name: 'Rede Teste', kind: 'empresa', status: 'ativo' }, 'ana');
    await business.createDeal({ slug: 'agente', title: 'Agente', type: 'servico_recorrente', category: 'agente_ia', stage: 'piloto', client_id: rede.slug }, 'ana');
    await business.createDeal({ slug: 'site', title: 'Site', type: 'projeto', category: 'site', stage: 'operacao', client_id: rede.slug }, 'ana');
    await business.createDeal({ slug: 'app', title: 'App próprio', type: 'produto_proprio', category: 'software', stage: 'negociacao' }, 'ana');
  });
  return {
    storage, business, money, as, commits,
    close: async () => { for (const db of databases.values()) db.close(); if (client) await client.terminate(); },
  };
}

const batch = () => ({
  generated_at: '2026-12-10T12:00:00Z',
  deals: [{ slug: 'agente', monthly_cents: 150000, setup_total_cents: 500000, contract_start: '2026-11-01', hours_support_month: 4 }],
  receivables: [
    { deal_slug: 'agente', kind: 'implantacao', description: 'Implantação 1/2', amount_cents: 250000, due_on: '2026-11-05', status: 'recebida', received_on: '2026-11-06', method: 'pix', external_ref: 'pay_1' },
    { deal_slug: 'agente', kind: 'mensalidade', amount_cents: 150000, due_on: '2026-12-05', status: 'cobrada', external_ref: 'pay_2' },
    { deal_slug: 'site', kind: 'avulso', amount_cents: 80000, due_on: '2026-12-20', status: 'prevista' },
  ],
  costs: [
    { key: 'vps', name: 'VPS', amount_cents: 10000, cadence: 'mensal', category: 'infra', allocations: [{ deal_slug: 'agente', share_bps: 4000 }, { deal_slug: 'site', share_bps: 3000 }] },
    { key: 'dominio', name: 'Domínio', amount_cents: 120000, cadence: 'anual', category: 'ferramenta' },
  ],
});

/** Tudo o que o envio pode tocar, para provar "nada mudou". */
async function snapshot(s) {
  return JSON.stringify({
    deals: await s.bizDeals.list(), receivables: await s.bizReceivables.list(), costs: await s.bizCosts.list(),
    allocations: await s.bizCostAllocations.list(), events: await s.bizEvents.list(),
  });
}

async function rejectsBatch(promise, check) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.status, 400);
    assert.equal(error.code, 'invalid_batch');
    check(error.extra.problems);
    return true;
  });
}

for (const kind of ['sqlite', 'firestore']) {
  const skip = kind === 'firestore' && !process.env.FIRESTORE_EMULATOR_HOST;

  test(`${kind}: envio feliz, reenvio igual não muda nada`, { skip }, async (t) => {
    const f = await fixture(kind); t.after(f.close);
    await f.as(async () => {
      const s = f.storage;
      const first = await f.money.ingestMidas(batch(), 'midas');
      assert.deepEqual(first, {
        deals: { updated: 1, unchanged: 0, held: 0 },
        receivables: { created: 3, updated: 0, unchanged: 0 },
        costs: { created: 2, updated: 0, unchanged: 0 },
        held: [],
      });
      const agente = await s.bizDeals.findUnique('slug', 'agente');
      assert.deepEqual([agente.monthly_cents, agente.setup_total_cents, agente.contract_start, agente.hours_support_month], [150000, 500000, '2026-11-01', 4]);
      assert.deepEqual([agente.money_source, agente.money_confirmed, agente.revision, agente.updated_date], ['midas', 0, 1, NOW().toISOString()]);
      assert.equal(agente.est_value_cents, null, 'campo ausente no item não mexe');
      const events = await s.bizEvents.list({ entity_type: 'deal', entity_id: agente.id });
      assert.deepEqual(events.map((e) => [e.kind, e.actor]).sort(), [['criado', 'ana'], ['dinheiro', 'midas']]);
      const moneyEvent = events.find((e) => e.kind === 'dinheiro');
      assert.deepEqual(JSON.parse(moneyEvent.payload_json), { fields: ['setup_total_cents', 'monthly_cents', 'contract_start'] }, 'sem valores no payload');

      const receivables = await s.bizReceivables.list();
      assert.deepEqual(receivables.map((r) => [r.kind, r.amount_cents, r.status, r.external_ref, r.source]), [
        ['implantacao', 250000, 'recebida', 'pay_1', 'midas'], ['mensalidade', 150000, 'cobrada', 'pay_2', 'midas'], ['avulso', 80000, 'prevista', null, 'midas'],
      ]);
      assert.equal(receivables[2].description, null);
      const vps = await s.bizCosts.findUnique('key', 'vps');
      assert.deepEqual([vps.amount_cents, vps.cadence, vps.active, vps.incurred_on, vps.source], [10000, 'mensal', 1, null, 'midas']);
      const site = await s.bizDeals.findUnique('slug', 'site');
      assert.deepEqual((await s.bizCostAllocations.list({ cost_id: vps.id })).map((a) => [a.deal_id, a.share_bps]), [[agente.id, 4000], [site.id, 3000]]);

      const before = await snapshot(s);
      const again = await f.money.ingestMidas(batch(), 'midas');
      assert.deepEqual(again, {
        deals: { updated: 0, unchanged: 1, held: 0 },
        receivables: { created: 0, updated: 0, unchanged: 3 },
        costs: { created: 0, updated: 0, unchanged: 2 },
        held: [],
      });
      assert.equal(await snapshot(s), before, 'reenvio não cria, não altera e não mexe em updated_at');
    });
  });

  test(`${kind}: campo ausente não mexe, null explícito limpa, rateio ausente fica e presente substitui`, { skip }, async (t) => {
    const f = await fixture(kind); t.after(f.close);
    await f.as(async () => {
      const s = f.storage;
      await f.money.ingestMidas(batch(), 'midas');
      const body = batch();
      delete body.receivables[0].description;
      delete body.receivables[0].method;
      body.receivables[1].received_on = null;
      delete body.costs[0].allocations;
      body.deals[0] = { slug: 'agente' };
      const same = await f.money.ingestMidas(body, 'midas');
      assert.deepEqual([same.receivables.unchanged, same.costs.unchanged, same.deals.unchanged], [3, 2, 1]);
      assert.equal((await s.bizReceivables.findUnique('external_ref', 'pay_1')).description, 'Implantação 1/2');

      body.receivables[0].description = null;
      body.costs[0].allocations = [{ deal_slug: 'site', share_bps: 5000 }];
      body.costs[1].note = 'renova em março';
      body.deals[0] = { slug: 'agente', setup_total_cents: null };
      const changed = await f.money.ingestMidas(body, 'midas');
      assert.deepEqual(changed.receivables, { created: 0, updated: 1, unchanged: 2 });
      assert.deepEqual(changed.costs, { created: 0, updated: 2, unchanged: 0 });
      assert.deepEqual(changed.deals, { updated: 1, unchanged: 0, held: 0 });
      const r = await s.bizReceivables.findUnique('external_ref', 'pay_1');
      assert.deepEqual([r.description, r.method, r.updated_at], [null, 'pix', NOW().toISOString()]);
      const vps = await s.bizCosts.findUnique('key', 'vps');
      const site = await s.bizDeals.findUnique('slug', 'site');
      assert.deepEqual((await s.bizCostAllocations.list({ cost_id: vps.id })).map((a) => [a.deal_id, a.share_bps]), [[site.id, 5000]]);
      assert.equal((await s.bizCosts.findUnique('key', 'dominio')).note, 'renova em março');
      assert.equal((await s.bizDeals.findUnique('slug', 'agente')).setup_total_cents, null);

      body.costs[0].allocations = [];
      await f.money.ingestMidas(body, 'midas');
      assert.deepEqual(await s.bizCostAllocations.list({ cost_id: vps.id }), [], 'lista vazia tira o rateio');
    });
  });

  test(`${kind}: parcela casa por external_ref ou por negócio, tipo e vencimento`, { skip }, async (t) => {
    const f = await fixture(kind); t.after(f.close);
    await f.as(async () => {
      const s = f.storage;
      await f.money.ingestMidas(batch(), 'midas');
      const body = batch();
      // Cobrança gerada no Asaas: a parcela que não tinha external_ref ganha o id, sem duplicar.
      Object.assign(body.receivables[2], { status: 'cobrada', external_ref: 'pay_3' });
      // Pelo external_ref, mudar o vencimento continua sendo a mesma parcela.
      body.receivables[1].due_on = '2026-12-06';
      const res = await f.money.ingestMidas(body, 'midas');
      assert.deepEqual(res.receivables, { created: 0, updated: 2, unchanged: 1 });
      const rows = await s.bizReceivables.list();
      assert.equal(rows.length, 3);
      assert.deepEqual(rows.find((r) => r.kind === 'avulso').external_ref, 'pay_3');
      assert.equal((await s.bizReceivables.findUnique('external_ref', 'pay_2')).due_on, '2026-12-06');
      // Sem external_ref no item, casa pela chave natural (mesmo com a parcela já tendo um id).
      delete body.receivables[2].external_ref;
      body.receivables[2].status = 'recebida';
      body.receivables[2].received_on = '2026-12-09';
      await f.money.ingestMidas(body, 'midas');
      const avulso = await s.bizReceivables.findUnique('external_ref', 'pay_3');
      assert.deepEqual([avulso.status, avulso.received_on], ['recebida', '2026-12-09']);
      assert.equal((await s.bizReceivables.list()).length, 3);
    });
  });

  test(`${kind}: tudo ou nada: um item inválido no último lugar recusa o lote inteiro`, { skip }, async (t) => {
    const f = await fixture(kind); t.after(f.close);
    await f.as(async () => {
      const s = f.storage;
      const empty = await snapshot(s);
      const cases = [
        [(b) => { b.costs[1].allocations = [{ deal_slug: 'agente', share_bps: 6000 }, { deal_slug: 'site', share_bps: 4001 }]; }, 'costs', 1, /100%|10000/],
        [(b) => { b.costs[1].amount_cents = 10.5; }, 'costs', 1, /centavos/],
        [(b) => { b.receivables[2].deal_slug = 'nao-existe'; }, 'receivables', 2, /nao-existe/],
        [(b) => { b.receivables[2].due_on = '2026-02-30'; }, 'receivables', 2, /data/],
        [(b) => { b.receivables[2].status = 'paga'; }, 'receivables', 2, /status|Situação/i],
        [(b) => { b.receivables.push({ ...b.receivables[0] }); }, 'receivables', 3, /repetid/],
        [(b) => { b.costs.push({ ...b.costs[0], allocations: undefined }); delete b.costs[2].allocations; }, 'costs', 2, /repetid/],
        [(b) => { b.deals.push({ slug: 'agente' }); }, 'deals', 1, /repetid/],
        [(b) => { b.deals.push({ slug: 'fantasma' }); }, 'deals', 1, /fantasma/],
        [(b) => { b.costs[1].cadence = 'avulso'; }, 'costs', 1, /incurred_on/],
      ];
      for (const [mutate, list, index, reason] of cases) {
        const body = batch();
        mutate(body);
        await rejectsBatch(f.money.ingestMidas(body, 'midas'), (problems) => {
          assert.equal(problems.length, 1, JSON.stringify(problems));
          assert.deepEqual([problems[0].list, problems[0].index], [list, index], JSON.stringify(problems));
          assert.match(problems[0].reason, reason);
        });
        assert.equal(await snapshot(s), empty, `nada gravado (${list}[${index}])`);
      }
      const many = batch();
      many.receivables[0].amount_cents = -1;
      many.costs[0].category = 'luxo';
      await rejectsBatch(f.money.ingestMidas(many, 'midas'), (problems) => {
        assert.deepEqual(problems.map((p) => [p.list, p.index]), [['receivables', 0], ['costs', 0]], 'lista todos os problemas');
      });
      assert.equal(await snapshot(s), empty);
    });
  });

  test(`${kind}: dois envios iguais em paralelo deixam uma linha por parcela e por custo`, { skip }, async (t) => {
    const f = await fixture(kind); t.after(f.close);
    await f.as(async () => {
      const s = f.storage;
      const results = await Promise.all([f.money.ingestMidas(batch(), 'midas'), f.money.ingestMidas(batch(), 'midas')]);
      assert.deepEqual(results.map((r) => r.receivables.created + r.receivables.unchanged), [3, 3]);
      assert.equal((await s.bizReceivables.list()).length, 3);
      assert.equal((await s.bizCosts.list()).length, 2);
      assert.equal((await s.bizCostAllocations.list()).length, 2);
      const agente = await s.bizDeals.findUnique('slug', 'agente');
      assert.equal(agente.revision, 1, 'o negócio mudou uma vez só');
      assert.equal((await s.bizEvents.list({ entity_type: 'deal', entity_id: agente.id })).filter((e) => e.kind === 'dinheiro').length, 1);
    });
  });

  test(`${kind}: valor confirmado pelo João fica retido, com um evento só por proposta`, { skip }, async (t) => {
    const f = await fixture(kind); t.after(f.close);
    await f.as(async () => {
      const s = f.storage;
      const site = await s.bizDeals.findUnique('slug', 'site');
      const confirmed = await f.business.patchDeal('site', { monthly_cents: 90000, setup_total_cents: 300000, money_confirmed: 1, expected_revision: site.revision }, 'joao');
      const body = { generated_at: '2026-12-10T12:00:00Z', deals: [{ slug: 'site', monthly_cents: 95000, setup_total_cents: 300000, hours_support_month: 2 }] };
      const res = await f.money.ingestMidas(body, 'midas');
      assert.deepEqual(res.deals, { updated: 1, unchanged: 0, held: 1 });
      assert.deepEqual(res.held, [{ slug: 'site', fields: ['monthly_cents'] }]);
      const after = await s.bizDeals.findUnique('slug', 'site');
      assert.deepEqual([after.monthly_cents, after.money_confirmed, after.money_source, after.hours_support_month], [90000, 1, 'joao', 2],
        'valor confirmado não muda; horas (fora do dinheiro) entram');
      assert.equal(after.revision, confirmed.revision + 1);
      const held = () => s.bizEvents.list({ entity_type: 'deal', entity_id: site.id }).then((list) => list.filter((e) => e.summary.includes('diferente do confirmado')));
      const first = await held();
      assert.equal(first.length, 1);
      assert.deepEqual([first[0].kind, first[0].actor], ['dinheiro', 'midas']);
      assert.deepEqual(JSON.parse(first[0].payload_json), { held: true, fields: ['monthly_cents'], proposed: { monthly_cents: 95000 } });

      const again = await f.money.ingestMidas(body, 'midas');
      assert.deepEqual(again.deals, { updated: 0, unchanged: 0, held: 1 });
      assert.equal((await held()).length, 1, 'mesmo valor proposto não repete o evento');
      assert.equal((await s.bizDeals.findUnique('slug', 'site')).revision, after.revision);

      body.deals[0].monthly_cents = 96000;
      await f.money.ingestMidas(body, 'midas');
      assert.equal((await held()).length, 2, 'proposta nova, evento novo');
      body.deals[0].monthly_cents = 90000;
      const equal = await f.money.ingestMidas(body, 'midas');
      assert.deepEqual([equal.deals, equal.held], [{ updated: 0, unchanged: 1, held: 0 }, []], 'valor igual ao confirmado não é retido');
    });
  });

  test(`${kind}: envio em blocos (limite de escritas por commit) dá o mesmo resultado, inclusive em paralelo`, { skip }, async (t) => {
    const f = await fixture(kind, { chunkWeight: 12 }); t.after(f.close);
    await f.as(async () => {
      const s = f.storage;
      const body = batch();
      for (let i = 0; i < 20; i += 1) body.receivables.push({ deal_slug: 'site', kind: 'mensalidade', amount_cents: 1000 + i, due_on: `2027-${String((i % 12) + 1).padStart(2, '0')}-${String(10 + Math.floor(i / 12)).padStart(2, '0')}`, status: 'prevista', external_ref: `lote-${i}` });
      f.commits.count = 0;
      await f.money.ingestMidas(batch(), 'midas');
      if (kind === 'sqlite') assert.equal(f.commits.count, 1, 'SQLite: um commit só');
      else assert.ok(f.commits.count > 1, `Firestore: vários commits (${f.commits.count})`);
      const results = await Promise.all([f.money.ingestMidas(body, 'midas'), f.money.ingestMidas(body, 'midas')]);
      for (const r of results) assert.equal(r.receivables.created + r.receivables.updated + r.receivables.unchanged, 23);
      assert.equal((await s.bizReceivables.list()).length, 23);
      assert.equal(new Set((await s.bizReceivables.list()).map((r) => r.id)).size, 23);
      assert.equal((await s.bizCostAllocations.list()).length, 2);
      const before = await snapshot(s);
      const again = await f.money.ingestMidas(body, 'midas');
      assert.deepEqual(again.receivables, { created: 0, updated: 0, unchanged: 23 });
      assert.equal(await snapshot(s), before);
    });
  });
}

test('limites do lote: 500 parcelas, 200 negócios e 200 custos; acima disso 400 sem ler o banco', async (t) => {
  const f = await fixture('sqlite'); t.after(f.close);
  await f.as(async () => {
    const over = (list, n, item) => ({ generated_at: '2026-12-10T12:00:00Z', [list]: Array.from({ length: n }, (_, i) => item(i)) });
    for (const [list, n, item] of [
      ['receivables', 501, (i) => ({ deal_slug: 'site', kind: 'avulso', amount_cents: 1, due_on: '2026-12-01', status: 'prevista', external_ref: `x${i}` })],
      ['deals', 201, () => ({ slug: 'site' })],
      ['costs', 201, (i) => ({ key: `c${i}`, name: 'c', amount_cents: 1, cadence: 'mensal', category: 'outro' })],
    ]) {
      await assert.rejects(f.money.ingestMidas(over(list, n, item), 'midas'), (error) => {
        assert.equal(error.status, 400);
        assert.equal(error.code, 'batch_too_large');
        return true;
      });
    }
    await assert.rejects(f.money.ingestMidas([], 'midas'), { code: 'invalid_body' });
    await assert.rejects(f.money.ingestMidas({ generated_at: 'ontem' }, 'midas'), { code: 'invalid_batch' });
    await assert.rejects(f.money.ingestMidas({ generated_at: '2026-12-10T12:00:00Z', extra: 1 }, 'midas'), { code: 'invalid_batch' });
  });
});
