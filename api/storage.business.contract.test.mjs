/**
 * Mission Control, fase 1: contrato dos domínios `bizClients`, `bizDeals` e `bizEvents` nos dois
 * motores, com as mesmas asserções (CRUD, filtros, ordem, slug único, revisão, rollback de transação
 * e isolamento entre donos). No SQLite roda sempre; no Firestore, só com o emulador ligado.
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
import { BUSINESS_TABLES } from './storage/sqlite/businessTables.js';
import { columnNames } from './storage/sqlite/financeTables.js';
import { initBusinessSchema } from './lib/businessSchema.js';

async function fixture(kind) {
  const scope = new AsyncLocalStorage(), databases = new Map();
  let client;
  const driver = kind === 'sqlite' ? createSqliteDriver({
    open(owner) {
      if (!databases.has(owner)) { const db = createTestDb({ withProjects: true }); initBusinessSchema(db); databases.set(owner, db); }
      return databases.get(owner);
    },
  }) : (() => {
    const host = process.env.FIRESTORE_EMULATOR_HOST;
    assert.match(host || '', /^(127\.0\.0\.1|localhost):\d+$/);
    client = new Firestore({ projectId: 'demo-praxis-storage', host, ssl: false });
    return createFirestoreDriver({ client, root: client.collection('businessContractRuns').doc(randomUUID()) });
  })();
  return {
    storage: createStorage({ driver, currentOwner: () => scope.getStore() }),
    as: (owner, fn) => scope.run(owner, fn),
    close: async () => { for (const db of databases.values()) db.close(); if (client) await client.terminate(); },
  };
}

const T1 = '2026-12-01T10:00:00.000Z', T2 = '2026-12-01T11:00:00.000Z', T3 = '2026-12-02T09:00:00.000Z';
const client = (id, extra = {}) => ({
  id, slug: id, name: id, kind: 'empresa', status: 'prospect', contact_name: null, contact_channel: null,
  asaas_name: null, origin: null, notes: null, revision: 0, created_date: T1, updated_date: T1, ...extra,
});
const deal = (id, extra = {}) => ({
  id, slug: id, client_id: null, title: id, type: 'produto_proprio', category: 'software', stage: 'potencial',
  frente_slug: null, scope_summary: null, next_step: null, next_step_due: null, est_value_cents: null,
  setup_total_cents: null, monthly_cents: null, contract_start: null, contract_months: null, terms_note: null,
  contract_ref: null, money_confirmed: 0, money_source: null, hours_setup: null, hours_support_month: null,
  stack: null, prod_url: null, repo_path: null, doc_url: null, lost_reason: null, started_on: null, closed_on: null,
  sort_order: null, revision: 0, created_date: T1, updated_date: T1, ...extra,
});
const event = (id, extra = {}) => ({
  id, entity_type: 'client', entity_id: 'c1', kind: 'nota', summary: id, actor: 'ana', payload_json: null,
  date: '2026-12-01', created_at: T1, ...extra,
});

/** Cria registro + evento numa transação só, como o serviço faz (leituras antes, escritas depois). */
function createWithEvent(s, domain, row, ev) {
  return s.transaction(async (tx) => {
    await tx[domain].reserve(1);
    await tx.bizEvents.reserve(1);
    await tx[domain].create(row);
    await tx.bizEvents.create(ev);
  });
}

async function sampleData(s) {
  await createWithEvent(s, 'bizClients', client('c1', { name: 'Rede Teste', status: 'ativo' }), event('e1', { kind: 'criado' }));
  await s.bizClients.create(client('c2', { name: 'Alfa Ltda', status: 'prospect' }));
  await s.bizClients.create(client('c3', { name: 'Zeta', status: 'ativo' }));
  // Ordem dos negócios: sort_order (nulo no fim), depois updated_date mais recente, depois inserção.
  await s.bizDeals.create(deal('d-sem-ordem-velho', { client_id: 'c1', type: 'projeto', stage: 'piloto', updated_date: T1 }));
  await s.bizDeals.create(deal('d-ordem-2', { client_id: 'c1', type: 'projeto', stage: 'negociacao', sort_order: 2, updated_date: T3 }));
  await s.bizDeals.create(deal('d-sem-ordem-novo', { client_id: 'c2', type: 'servico_recorrente', stage: 'piloto', updated_date: T3 }));
  await s.bizDeals.create(deal('d-ordem-1-velho', { stage: 'piloto', sort_order: 1, updated_date: T1 }));
  await s.bizDeals.create(deal('d-ordem-1-novo', { stage: 'operacao', sort_order: 1, updated_date: T2, est_value_cents: 150000, hours_setup: 12.5 }));
  await s.bizDeals.create(deal('d-empate-a', { stage: 'pausado', sort_order: 5, updated_date: T2 }));
  await s.bizDeals.create(deal('d-empate-b', { stage: 'pausado', sort_order: 5, updated_date: T2 }));
  // Eventos: data mais recente, depois created_at mais recente, depois inserção.
  await s.bizEvents.create(event('e2', { date: '2026-11-30', created_at: T3 }));
  await s.bizEvents.create(event('e3', { date: '2026-12-02', created_at: T1 }));
  await s.bizEvents.create(event('e4', { date: '2026-12-02', created_at: T2 }));
  await s.bizEvents.create(event('e5', { entity_type: 'deal', entity_id: 'd-ordem-2', date: '2026-12-03' }));
  await s.bizEvents.create(event('e6', { entity_id: 'c2' }));
  await s.bizEvents.create(event('e7', { date: '2026-12-01', created_at: T1 }));
}

const T1A = '2026-12-02T10:00:00.000Z', T2A = '2026-12-02T10:00:01.000Z', T3A = '2026-12-02T10:00:02.000Z', T4A = '2026-12-02T10:00:03.000Z';
/** Eventos da atividade: três no mesmo created_at (um lote), inseridos fora da ordem de tempo. */
async function activityData(s) {
  await s.bizEvents.create(event('a3', { entity_type: 'deal', entity_id: 'd1', kind: 'incidente', actor: 'argos', created_at: T3A }));
  await s.bizEvents.create(event('a1', { kind: 'nota', actor: 'ana', created_at: T1A }));
  await s.bizEvents.create(event('a2a', { entity_type: 'deal', entity_id: 'd1', kind: 'dinheiro', actor: 'midas', created_at: T2A }));
  await s.bizEvents.create(event('a2b', { entity_type: 'deal', entity_id: 'd2', kind: 'dinheiro', actor: 'midas', created_at: T2A }));
  await s.bizEvents.create(event('a2c', { entity_type: 'deal', entity_id: 'd3', kind: 'dinheiro', actor: 'midas', created_at: T2A }));
  await s.bizEvents.create(event('a4', { entity_type: 'deal', entity_id: 'd1', kind: 'entrega', actor: 'ana', created_at: T4A }));
}

for (const kind of ['sqlite', 'firestore']) {
  test(`${kind}: contrato dos negócios (clientes, negócios e histórico)`, { skip: kind === 'firestore' && !process.env.FIRESTORE_EMULATOR_HOST }, async (t) => {
    const f = await fixture(kind); t.after(f.close);
    const { storage: s, as } = f;

    await t.test('sem escopo falha fechado; linha incompleta, campo estranho e tipo errado são recusados', async () => {
      await assert.rejects(() => s.bizClients.list(), { code: 'tenant_scope_missing' });
      await as('alice', async () => {
        const { revision: _r, ...missing } = client('x');
        await assert.rejects(() => s.bizClients.create(missing), { code: 'incomplete_business_row' });
        await assert.rejects(() => s.bizClients.create(client('x', { owner: 'bob' })), { code: 'unknown_business_field' });
        await assert.rejects(() => s.bizClients.create(client('x', { name: null })), { code: 'invalid_business_value' });
        await assert.rejects(() => s.bizClients.create(client('x', { revision: '1' })), { code: 'invalid_business_value' });
        await assert.rejects(() => s.bizDeals.create(deal('x', { est_value_cents: 10.5 })), { code: 'invalid_business_value' });
        await assert.rejects(() => s.bizDeals.create(deal('x', { money_confirmed: true })), { code: 'invalid_business_value' });
        await assert.rejects(() => s.bizDeals.create(deal('x', { hours_setup: '3' })), { code: 'invalid_business_value' });
        await assert.rejects(() => s.bizDeals.create(deal('x', { title: 7 })), { code: 'invalid_business_value' });
        await assert.rejects(() => s.bizDeals.list({ stage: ['piloto'] }), { code: 'invalid_business_query' });
        await assert.rejects(() => s.bizDeals.list({ frente_slug: 'praxis' }), { code: 'invalid_business_query' });
        await assert.rejects(() => s.bizClients.patch('x', { id: 'y' }), { code: 'immutable_record_id' });
        await assert.rejects(() => s.bizClients.patch('x', { slug: 'y' }), { code: 'immutable_unique_field' });
        await assert.rejects(() => s.bizClients.patch('x', {}), { code: 'empty_patch' });
        assert.equal(typeof s.bizEvents.patch, 'undefined', 'evento só é inserido');
        assert.equal(typeof s.bizEvents.remove, 'undefined', 'evento não é apagado');
        assert.equal(typeof s.bizDeals.remove, 'undefined', 'negócio não é apagado nesta fase');
        assert.deepEqual(await s.bizClients.list(), []);
      });
    });

    await t.test('CRUD: cria, lê por id e por slug, altera e devolve as colunas na ordem da tabela', async () => as('crud', async () => {
      const made = await s.bizDeals.create(deal('d1', { slug: 'negocio-um', est_value_cents: 0, monthly_cents: 990000, hours_support_month: 2.5, contract_months: 12 }));
      const got = await s.bizDeals.get('d1');
      assert.deepEqual(got, made);
      assert.deepEqual(Object.keys(got), columnNames(BUSINESS_TABLES.bizDeals));
      assert.equal(got.est_value_cents, 0, 'zero gravado continua zero');
      assert.equal(got.setup_total_cents, null, 'sem dado continua null');
      assert.deepEqual(await s.bizDeals.findUnique('slug', 'negocio-um'), made);
      assert.equal(await s.bizDeals.findUnique('slug', 'ninguem'), null);
      assert.equal(await s.bizDeals.get('ninguem'), null);
      await s.bizDeals.patch('d1', { stage: 'piloto', monthly_cents: null, revision: 1, updated_date: T2 });
      const after = await s.bizDeals.get('d1');
      assert.equal(after.stage, 'piloto');
      assert.equal(after.monthly_cents, null, 'null explícito limpa');
      assert.equal(after.contract_months, 12, 'campo ausente fica');
      assert.equal(after.revision, 1);
      await assert.rejects(() => s.bizDeals.patch('ninguem', { title: 'x' }), { code: 'not_found' });
      const ev = await s.bizEvents.create(event('ev1', { entity_type: 'deal', entity_id: 'd1', payload_json: '{"from":"potencial","to":"piloto"}' }));
      assert.deepEqual(await s.bizEvents.get('ev1'), ev);
      assert.deepEqual(Object.keys(ev), columnNames(BUSINESS_TABLES.bizEvents));
    }));

    await t.test('filtros e ordem iguais nos dois motores', async () => as('ordem', async () => {
      await sampleData(s);
      assert.deepEqual((await s.bizClients.list()).map((r) => r.id), ['c2', 'c1', 'c3'], 'clientes por nome');
      assert.deepEqual((await s.bizClients.list({ status: 'ativo' })).map((r) => r.id), ['c1', 'c3']);
      assert.deepEqual((await s.bizDeals.list()).map((r) => r.id),
        ['d-ordem-1-novo', 'd-ordem-1-velho', 'd-ordem-2', 'd-empate-a', 'd-empate-b', 'd-sem-ordem-novo', 'd-sem-ordem-velho']);
      assert.deepEqual((await s.bizDeals.list({ stage: 'piloto' })).map((r) => r.id), ['d-ordem-1-velho', 'd-sem-ordem-novo', 'd-sem-ordem-velho']);
      assert.deepEqual((await s.bizDeals.list({ client_id: 'c1' })).map((r) => r.id), ['d-ordem-2', 'd-sem-ordem-velho']);
      assert.deepEqual((await s.bizDeals.list({ type: 'produto_proprio', stage: 'pausado' })).map((r) => r.id), ['d-empate-a', 'd-empate-b']);
      assert.deepEqual((await s.bizEvents.list({ entity_type: 'client', entity_id: 'c1' })).map((r) => r.id), ['e4', 'e3', 'e1', 'e7', 'e2'], 'empate total: ordem de inserção');
      assert.deepEqual((await s.bizEvents.list({ entity_type: 'deal' })).map((r) => r.id), ['e5']);
      assert.deepEqual((await s.bizEvents.list()).map((r) => r.id), ['e5', 'e4', 'e3', 'e1', 'e6', 'e7', 'e2']);
    }));

    await t.test('atividade: mais recentes primeiro, filtros, cursor e empate completo na página', async () => as('atividade', async () => {
      await activityData(s);
      const ids = async (query) => (await s.bizEvents.activity(query)).map((r) => r.id);
      assert.deepEqual(await ids({ limit: 100 }), ['a4', 'a3', 'a2c', 'a2b', 'a2a', 'a1'], 'created_at decrescente; empate pela inserção mais nova');
      assert.deepEqual(await ids({ limit: 2 }), ['a4', 'a3']);
      assert.deepEqual(await ids({ limit: 3 }), ['a4', 'a3', 'a2c', 'a2b', 'a2a'], 'a página não corta um grupo de mesmo created_at');
      assert.deepEqual(await ids({ limit: 1, before: T4A }), ['a3']);
      assert.deepEqual(await ids({ limit: 1, before: T3A }), ['a2c', 'a2b', 'a2a']);
      assert.deepEqual(await ids({ limit: 5, before: T2A }), ['a1']);
      assert.deepEqual(await ids({ limit: 5, before: T1A }), []);
      assert.deepEqual(await ids({ limit: 100, actor: 'midas' }), ['a2c', 'a2b', 'a2a']);
      assert.deepEqual(await ids({ limit: 100, entity_type: 'client' }), ['a1']);
      assert.deepEqual(await ids({ limit: 100, kind: 'entrega' }), ['a4']);
      assert.deepEqual(await ids({ limit: 100, actor: 'ana', entity_type: 'deal' }), ['a4']);
      assert.deepEqual(await ids({ limit: 100, actor: 'ana', before: T4A }), ['a1']);
      assert.deepEqual(Object.keys((await s.bizEvents.activity({ limit: 1 }))[0]), columnNames(BUSINESS_TABLES.bizEvents));
      for (const bad of [{}, { limit: 0 }, { limit: 101 }, { limit: '3' }, { limit: 1.5 }, { limit: 3, before: 7 }, { limit: 3, actor: 1 }, { limit: 3, entity_id: 'x' }]) {
        await assert.rejects(() => s.bizEvents.activity(bad), { code: 'invalid_business_query' }, JSON.stringify(bad));
      }
      assert.deepEqual(await as('vazio', () => s.bizEvents.activity({ limit: 30 })), []);
    }));

    await t.test('slug único por conta: repetido é already_exists, fora e dentro de transação', async () => as('slug', async () => {
      await s.bizClients.create(client('c1', { slug: 'rede-teste' }));
      await assert.rejects(() => s.bizClients.create(client('c2', { slug: 'rede-teste' })), { code: 'already_exists' });
      await assert.rejects(() => createWithEvent(s, 'bizClients', client('c3', { slug: 'rede-teste' }), event('e-c3')), { code: 'already_exists' });
      assert.equal(await s.bizClients.get('c3'), null);
      assert.equal(await s.bizEvents.get('e-c3'), null, 'evento da criação recusada não ficou');
      await assert.rejects(() => s.bizClients.create(client('c1', { slug: 'outro' })), { code: 'already_exists' });
      await s.bizDeals.create(deal('d1', { slug: 'rede-teste' }));
      assert.equal((await s.bizDeals.findUnique('slug', 'rede-teste')).id, 'd1', 'slug de cliente e de negócio são espaços separados');
      await as('outra-conta', () => s.bizClients.create(client('c9', { slug: 'rede-teste' })));
    }));

    await t.test('revisão: duas gravações que leram a mesma revisão, só uma passa', async () => as('revisao', async () => {
      await s.bizClients.create(client('c1'));
      const bump = (name) => s.transaction(async (tx) => {
        const row = await tx.bizClients.get('c1');
        if (row.revision !== 0) { const error = new Error('REVISION_CHANGED'); error.code = 'REVISION_CHANGED'; throw error; }
        await tx.bizClients.patch('c1', { name, revision: row.revision + 1, updated_date: T2 });
      });
      const results = await Promise.allSettled([bump('primeiro'), bump('segundo')]);
      assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1, JSON.stringify(results.map((r) => r.reason?.code ?? r.status)));
      assert.equal(results.find((r) => r.status === 'rejected').reason.code, 'REVISION_CHANGED');
      const row = await s.bizClients.get('c1');
      assert.equal(row.revision, 1);
      assert.ok(['primeiro', 'segundo'].includes(row.name));
    }));

    await t.test('rollback: falha depois de gravar desfaz registro, evento e slug', async () => as('rollback', async () => {
      await assert.rejects(() => s.transaction(async (tx) => {
        await tx.bizDeals.reserve(1);
        await tx.bizEvents.reserve(1);
        await tx.bizDeals.create(deal('d1', { slug: 'some' }));
        await tx.bizEvents.create(event('e1', { entity_type: 'deal', entity_id: 'd1', kind: 'criado' }));
        throw new Error('falhou no meio');
      }), /falhou no meio/);
      assert.equal(await s.bizDeals.get('d1'), null);
      assert.equal(await s.bizEvents.get('e1'), null);
      assert.equal(await s.bizDeals.findUnique('slug', 'some'), null);
      // Evento repetido (id já existe) derruba a criação do negócio junto.
      await s.bizEvents.create(event('e-existente'));
      await assert.rejects(() => createWithEvent(s, 'bizDeals', deal('d2', { slug: 'some' }), event('e-existente')), { code: 'already_exists' });
      assert.equal(await s.bizDeals.get('d2'), null);
      // Troca de estágio e evento: a falha do evento desfaz a troca.
      await s.bizDeals.create(deal('d3'));
      await assert.rejects(() => s.transaction(async (tx) => {
        await tx.bizDeals.get('d3');
        await tx.bizEvents.reserve(1);
        await tx.bizDeals.patch('d3', { stage: 'piloto', revision: 1, updated_date: T2 });
        await tx.bizEvents.create(event('e-existente'));
      }), { code: 'already_exists' });
      assert.equal((await s.bizDeals.get('d3')).stage, 'potencial');
      // Depois do rollback o slug está livre.
      await createWithEvent(s, 'bizDeals', deal('d4', { slug: 'some' }), event('e4'));
      assert.equal((await s.bizDeals.findUnique('slug', 'some')).id, 'd4');
      await assert.rejects(() => s.transaction(async (tx) => { await tx.bizDeals.create(deal('d5')); }), { code: 'sequence_not_reserved' });
    }));

    await t.test('duas contas não se cruzam', async () => {
      await as('alice', () => s.bizClients.create(client('mesmo', { name: 'da alice' })));
      await as('bob', () => s.bizClients.create(client('mesmo', { name: 'do bob' })));
      await as('alice', () => s.bizEvents.create(event('ev-alice', { entity_id: 'mesmo' })));
      assert.equal((await as('alice', () => s.bizClients.get('mesmo'))).name, 'da alice');
      assert.equal((await as('bob', () => s.bizClients.get('mesmo'))).name, 'do bob');
      assert.deepEqual(await as('bob', () => s.bizEvents.list({ entity_type: 'client', entity_id: 'mesmo' })), []);
      assert.deepEqual(await as('vazio', () => s.bizDeals.list()), []);
      assert.deepEqual(await as('vazio', () => s.bizClients.list()), []);
      assert.deepEqual(await as('vazio', () => s.bizEvents.list()), []);
    });
  });
}

test('negócios: mesmas linhas e mesma ordem, byte a byte, nos dois motores', { skip: !process.env.FIRESTORE_EMULATOR_HOST }, async (t) => {
  const sql = await fixture('sqlite'), fire = await fixture('firestore');
  t.after(sql.close); t.after(fire.close);
  const replay = (f) => f.as('paridade', async () => {
    await sampleData(f.storage);
    const s = f.storage;
    return JSON.stringify([
      await s.bizClients.list(), await s.bizClients.list({ status: 'ativo' }),
      await s.bizDeals.list(), await s.bizDeals.list({ client_id: 'c1', stage: 'negociacao' }),
      await s.bizEvents.list(), await s.bizEvents.list({ entity_type: 'client', entity_id: 'c1' }),
    ]);
  });
  const activity = (f) => f.as('paridade-atividade', async () => {
    await activityData(f.storage);
    const s = f.storage;
    return JSON.stringify([
      await s.bizEvents.activity({ limit: 100 }), await s.bizEvents.activity({ limit: 3 }),
      await s.bizEvents.activity({ limit: 1, before: T3A, actor: 'midas', entity_type: 'deal', kind: 'dinheiro' }),
    ]);
  });
  assert.equal(await activity(fire), await activity(sql));
  assert.equal(await replay(fire), await replay(sql));
});
