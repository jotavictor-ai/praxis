/**
 * Mission Control, fase 4A: contrato dos domínios `opsMonitors`, `opsMonitorLinks` e `opsReadings`
 * nos dois motores, com as mesmas asserções (CRUD, filtros, ordem, unicidade composta pelo id
 * determinístico, poda, rollback de transação e isolamento entre donos). No SQLite roda sempre; no
 * Firestore, só com o emulador ligado.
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
import { INFRA_TABLES, opsMonitorId, opsReadingId, opsLinkId } from './storage/sqlite/infraTables.js';
import { columnNames } from './storage/sqlite/financeTables.js';
import { initBusinessSchema } from './lib/businessSchema.js';
import { initInfraSchema } from './lib/infraSchema.js';
import { createInfraService } from './services/infra/index.js';

async function infraFixture(kind) {
  const scope = new AsyncLocalStorage(), databases = new Map();
  let client;
  const driver = kind === 'sqlite' ? createSqliteDriver({
    open(owner) {
      if (!databases.has(owner)) {
        const db = createTestDb({ withProjects: true });
        initBusinessSchema(db);
        initInfraSchema(db);
        databases.set(owner, db);
      }
      return databases.get(owner);
    },
  }) : (() => {
    const host = process.env.FIRESTORE_EMULATOR_HOST;
    assert.match(host || '', /^(127\.0\.0\.1|localhost):\d+$/);
    client = new Firestore({ projectId: 'demo-praxis-storage', host, ssl: false });
    return createFirestoreDriver({ client, root: client.collection('infraContractRuns').doc(randomUUID()) });
  })();
  return {
    storage: createStorage({ driver, currentOwner: () => scope.getStore() }),
    as: (owner, fn) => scope.run(owner, fn),
    close: async () => { for (const db of databases.values()) db.close(); if (client) await client.terminate(); },
  };
}

const T1 = '2026-12-01T10:00:00.000Z', T2 = '2026-12-01T11:00:00.000Z';
const monitor = (key, extra = {}) => ({
  id: opsMonitorId(key), key, kind: 'servidor', name: key, host_label: null, parent_key: null,
  expected_every_minutes: 360, active: 1, sort_order: null, created_at: T1, updated_at: T1, ...extra,
});
const reading = (monitorId, checkedAt, extra = {}) => ({
  id: opsReadingId(monitorId, checkedAt), monitor_id: monitorId, status: 'ok', summary: 'tudo certo',
  metrics_json: null, checked_at: checkedAt, received_at: T2, source: 'argos', ...extra,
});
const link = (monitorId, dealId) => ({ id: opsLinkId(monitorId, dealId), monitor_id: monitorId, deal_id: dealId, created_at: T1 });
const minute = (n) => new Date(Date.parse('2026-12-01T00:00:00.000Z') + n * 60000).toISOString();

async function sampleData(s) {
  // Monitores: sort_order (nulo no fim), depois nome, depois inserção.
  await s.opsMonitors.create(monitor('servidor:hermes', { name: 'VPS Hermes', sort_order: 2 }));
  await s.opsMonitors.create(monitor('agente:rise', { kind: 'agente', name: 'Rise', parent_key: 'servidor:hermes', expected_every_minutes: 60 }));
  await s.opsMonitors.create(monitor('site:cdl-balsas', { kind: 'site', name: 'CDL Balsas', host_label: 'vercel', sort_order: 1 }));
  await s.opsMonitors.create(monitor('backup:praxis', { kind: 'backup', name: 'Backup', active: 0 }));
  await s.opsMonitors.create(monitor('agente:cedelito', { kind: 'agente', name: 'Cedelito', sort_order: 2 }));
  // Leituras: checked_at mais recente primeiro.
  await s.opsReadings.create(reading('servidor:hermes', minute(10)));
  await s.opsReadings.create(reading('servidor:hermes', minute(30), { status: 'falha', summary: 'disco cheio', metrics_json: '{"disk":99}' }));
  await s.opsReadings.create(reading('servidor:hermes', minute(20), { status: 'atencao' }));
  await s.opsReadings.create(reading('agente:rise', minute(25)));
  await s.opsMonitorLinks.create(link('agente:rise', 'deal-rise'));
  await s.opsMonitorLinks.create(link('servidor:hermes', 'deal-rise'));
  await s.opsMonitorLinks.create(link('agente:rise', 'deal-cdl'));
}

for (const kind of ['sqlite', 'firestore']) {
  test(`${kind}: contrato da infra (monitores, vínculos e leituras)`, { skip: kind === 'firestore' && !process.env.FIRESTORE_EMULATOR_HOST }, async (t) => {
    const f = await infraFixture(kind); t.after(f.close);
    const { storage: s, as } = f;

    await t.test('sem escopo falha fechado; linha incompleta, campo estranho, tipo errado e id fora da regra são recusados', async () => {
      await assert.rejects(() => s.opsMonitors.list(), { code: 'tenant_scope_missing' });
      await as('alice', async () => {
        const { active: _a, ...missing } = monitor('servidor:x');
        await assert.rejects(() => s.opsMonitors.create(missing), { code: 'incomplete_business_row' });
        await assert.rejects(() => s.opsMonitors.create(monitor('servidor:x', { owner: 'bob' })), { code: 'unknown_business_field' });
        await assert.rejects(() => s.opsMonitors.create(monitor('servidor:x', { name: null })), { code: 'invalid_business_value' });
        await assert.rejects(() => s.opsMonitors.create(monitor('servidor:x', { expected_every_minutes: 1.5 })), { code: 'invalid_business_value' });
        await assert.rejects(() => s.opsMonitors.create(monitor('servidor:x', { id: 'outro' })), { code: 'invalid_ops_identity' });
        await assert.rejects(() => s.opsReadings.create(reading('servidor:x', T1, { id: 'qualquer' })), { code: 'invalid_ops_identity' });
        await assert.rejects(() => s.opsReadings.create(reading('servidor:x', '2026-12-01T10:00:00Z')), { code: 'invalid_checked_at' });
        await assert.rejects(() => s.opsMonitorLinks.create({ ...link('servidor:x', 'd1'), id: 'servidor:x>d2' }), { code: 'invalid_ops_identity' });
        await assert.rejects(() => s.opsMonitors.patch('servidor:x', { key: 'servidor:y' }), { code: 'immutable_unique_field' });
        await assert.rejects(() => s.opsMonitors.patch('servidor:x', { id: 'y' }), { code: 'immutable_record_id' });
        await assert.rejects(() => s.opsMonitors.patch('servidor:x', {}), { code: 'empty_patch' });
        await assert.rejects(() => s.opsReadings.list({ status: 'ok' }), { code: 'invalid_business_query' });
        assert.equal(typeof s.opsMonitors.remove, 'undefined', 'monitor não é apagado nesta fase');
        assert.equal(typeof s.opsReadings.patch, 'undefined', 'leitura não muda depois de gravada');
        assert.equal(typeof s.opsMonitorLinks.patch, 'undefined', 'vínculo só entra e sai');
        assert.deepEqual(await s.opsMonitors.list(), []);
      });
    });

    await t.test('CRUD: cria, lê, altera e devolve as colunas na ordem da tabela', async () => as('crud', async () => {
      const made = await s.opsMonitors.create(monitor('servidor:hermes', { host_label: 'hostinger' }));
      const got = await s.opsMonitors.get('servidor:hermes');
      assert.deepEqual(got, made);
      assert.deepEqual(Object.keys(got), columnNames(INFRA_TABLES.opsMonitors));
      assert.equal(await s.opsMonitors.get('servidor:ninguem'), null);
      await s.opsMonitors.patch('servidor:hermes', { active: 0, sort_order: 3, host_label: null, updated_at: T2 });
      const after = await s.opsMonitors.get('servidor:hermes');
      assert.deepEqual([after.active, after.sort_order, after.host_label, after.updated_at, after.name], [0, 3, null, T2, 'servidor:hermes']);
      await assert.rejects(() => s.opsMonitors.patch('servidor:ninguem', { active: 1 }), { code: 'not_found' });
      const r = await s.opsReadings.create(reading('servidor:hermes', T1, { metrics_json: '{"cpu":0.5}' }));
      assert.deepEqual(await s.opsReadings.get(opsReadingId('servidor:hermes', T1)), r);
      assert.deepEqual(Object.keys(r), columnNames(INFRA_TABLES.opsReadings));
      const l = await s.opsMonitorLinks.create(link('servidor:hermes', 'deal-1'));
      assert.deepEqual(Object.keys(l), columnNames(INFRA_TABLES.opsMonitorLinks));
      assert.deepEqual(await s.opsMonitorLinks.list({ monitor_id: 'servidor:hermes' }), [l]);
    }));

    await t.test('filtros e ordem iguais nos dois motores', async () => as('ordem', async () => {
      await sampleData(s);
      assert.deepEqual((await s.opsMonitors.list()).map((r) => r.key),
        ['site:cdl-balsas', 'agente:cedelito', 'servidor:hermes', 'backup:praxis', 'agente:rise']);
      assert.deepEqual((await s.opsMonitors.list({ kind: 'agente' })).map((r) => r.key), ['agente:cedelito', 'agente:rise']);
      assert.deepEqual((await s.opsReadings.list({ monitor_id: 'servidor:hermes' })).map((r) => r.checked_at), [minute(30), minute(20), minute(10)]);
      assert.deepEqual((await s.opsReadings.list()).map((r) => [r.monitor_id, r.checked_at]),
        [['servidor:hermes', minute(30)], ['agente:rise', minute(25)], ['servidor:hermes', minute(20)], ['servidor:hermes', minute(10)]]);
      assert.deepEqual((await s.opsMonitorLinks.list({ monitor_id: 'agente:rise' })).map((r) => r.deal_id), ['deal-cdl', 'deal-rise'], 'mesma data: negócio desempata');
      assert.deepEqual((await s.opsMonitorLinks.list({ deal_id: 'deal-rise' })).map((r) => r.monitor_id), ['agente:rise', 'servidor:hermes']);
      assert.deepEqual(await s.opsMonitorLinks.list({ monitor_id: 'agente:rise', deal_id: 'nenhum' }), []);
    }));

    await t.test('unicidade: monitor por key, leitura por (monitor, checked_at) e vínculo por par, fora e dentro de transação', async () => as('unico', async () => {
      await s.opsMonitors.create(monitor('servidor:hermes'));
      await assert.rejects(() => s.opsMonitors.create(monitor('servidor:hermes', { name: 'outro' })), { code: 'already_exists' });
      await s.opsReadings.create(reading('servidor:hermes', T1));
      await assert.rejects(() => s.opsReadings.create(reading('servidor:hermes', T1, { status: 'falha' })), { code: 'already_exists' });
      await assert.rejects(() => s.transaction(async (tx) => {
        await tx.opsReadings.reserve(2);
        await tx.opsReadings.create(reading('servidor:hermes', T2));
        await tx.opsReadings.create(reading('servidor:hermes', T1, { summary: 'repetida' }));
      }), { code: 'already_exists' });
      assert.equal(await s.opsReadings.get(opsReadingId('servidor:hermes', T2)), null, 'a leitura nova da transação recusada não ficou');
      assert.equal((await s.opsReadings.get(opsReadingId('servidor:hermes', T1))).summary, 'tudo certo');
      await s.opsReadings.create(reading('agente:rise', T1));
      assert.equal((await s.opsReadings.list()).length, 2, 'mesmo checked_at em outro monitor é outra leitura');
      await s.opsMonitorLinks.create(link('servidor:hermes', 'd1'));
      await assert.rejects(() => s.opsMonitorLinks.create(link('servidor:hermes', 'd1')), { code: 'already_exists' });
    }));

    await t.test('poda e troca de vínculos: remove leitura e vínculo, dentro de transação, com rollback', async () => as('poda', async () => {
      await sampleData(s);
      await s.opsReadings.remove(opsReadingId('servidor:hermes', minute(10)));
      assert.deepEqual((await s.opsReadings.list({ monitor_id: 'servidor:hermes' })).map((r) => r.checked_at), [minute(30), minute(20)]);
      await s.opsMonitorLinks.remove(opsLinkId('agente:rise', 'deal-cdl'));
      assert.deepEqual((await s.opsMonitorLinks.list({ monitor_id: 'agente:rise' })).map((r) => r.deal_id), ['deal-rise']);
      // Envio na mesma transação: leitura nova entra, a mais antiga sai; a falha no fim desfaz tudo.
      const send = (fail) => s.transaction(async (tx) => {
        const current = await tx.opsReadings.list({ monitor_id: 'servidor:hermes' });
        await tx.opsReadings.reserve(1);
        await tx.opsMonitorLinks.reserve(1);
        await tx.opsReadings.create(reading('servidor:hermes', minute(40)));
        await tx.opsReadings.remove(current.at(-1).id);
        await tx.opsMonitorLinks.remove(opsLinkId('agente:rise', 'deal-rise'));
        await tx.opsMonitorLinks.create(link('agente:rise', 'deal-novo'));
        await tx.opsMonitors.patch('agente:rise', { updated_at: T2 });
        if (fail) throw new Error('falhou no meio');
      });
      await assert.rejects(() => send(true), /falhou no meio/);
      assert.deepEqual((await s.opsReadings.list({ monitor_id: 'servidor:hermes' })).map((r) => r.checked_at), [minute(30), minute(20)]);
      assert.deepEqual((await s.opsMonitorLinks.list({ monitor_id: 'agente:rise' })).map((r) => r.deal_id), ['deal-rise']);
      assert.equal((await s.opsMonitors.get('agente:rise')).updated_at, T1);
      await send(false);
      assert.deepEqual((await s.opsReadings.list({ monitor_id: 'servidor:hermes' })).map((r) => r.checked_at), [minute(40), minute(30)]);
      assert.deepEqual((await s.opsMonitorLinks.list({ monitor_id: 'agente:rise' })).map((r) => r.deal_id), ['deal-novo']);
      // Depois de apagada, a mesma leitura pode voltar (id livre).
      await s.opsReadings.create(reading('servidor:hermes', minute(10)));
      await assert.rejects(() => s.transaction(async (tx) => { await tx.opsReadings.create(reading('servidor:hermes', minute(50))); }), { code: 'sequence_not_reserved' });
    }));

    await t.test('duas contas não se cruzam', async () => {
      await as('alice', () => s.opsMonitors.create(monitor('servidor:hermes', { name: 'da alice' })));
      await as('bob', () => s.opsMonitors.create(monitor('servidor:hermes', { name: 'do bob' })));
      await as('alice', () => s.opsReadings.create(reading('servidor:hermes', T1)));
      assert.equal((await as('alice', () => s.opsMonitors.get('servidor:hermes'))).name, 'da alice');
      assert.equal((await as('bob', () => s.opsMonitors.get('servidor:hermes'))).name, 'do bob');
      assert.deepEqual(await as('bob', () => s.opsReadings.list({ monitor_id: 'servidor:hermes' })), []);
      assert.deepEqual(await as('vazio', () => s.opsMonitors.list()), []);
      assert.deepEqual(await as('vazio', () => s.opsMonitorLinks.list()), []);
      assert.deepEqual(await as('vazio', () => s.opsReadings.list()), []);
    });
  });
}

test('infra: mesmas linhas e mesma ordem, byte a byte, nos dois motores', { skip: !process.env.FIRESTORE_EMULATOR_HOST }, async (t) => {
  const sql = await infraFixture('sqlite'), fire = await infraFixture('firestore');
  t.after(sql.close); t.after(fire.close);
  const replay = (f) => f.as('paridade', async () => {
    await sampleData(f.storage);
    const s = f.storage;
    return JSON.stringify([
      await s.opsMonitors.list(), await s.opsMonitors.list({ kind: 'agente' }),
      await s.opsReadings.list(), await s.opsReadings.list({ monitor_id: 'servidor:hermes' }),
      await s.opsMonitorLinks.list(), await s.opsMonitorLinks.list({ deal_id: 'deal-rise' }),
    ]);
  });
  assert.equal(await replay(fire), await replay(sql));
});

/**
 * Conta as escritas de cada tentativa de transação (create/patch/remove + 1 por sequência reservada),
 * para provar o limite por commit do Firestore, que o emulador não aplica.
 */
function countingStorage(storage) {
  const commits = [];
  const writes = new Set(['create', 'patch', 'remove', 'upsert']);
  return {
    commits,
    storage: {
      ...storage,
      transaction: (callback) => storage.transaction((tx) => {
        const attempt = { writes: 0 };
        commits.push(attempt);
        const wrapped = Object.fromEntries(Object.entries(tx).map(([domain, repo]) => [domain, Object.fromEntries(Object.entries(repo).map(([method, fn]) => [method,
          (...args) => {
            if (writes.has(method)) attempt.writes += 1;
            if (method === 'reserve') attempt.writes += 1;
            return fn(...args);
          }]))]));
        return callback(wrapped);
      }),
    },
  };
}

const NOW = new Date('2026-12-02T12:00:00.000Z');
const at = (minutesAgo) => new Date(NOW.getTime() - minutesAgo * 60000).toISOString();
const sendReadings = (key, from, count) => ({
  generated_at: NOW.toISOString(),
  monitors: [{ key, kind: 'servidor', name: key, expected_every_minutes: 60 }],
  readings: Array.from({ length: count }, (_, i) => ({ monitor_key: key, status: 'ok', summary: `leitura ${from + i}`, checked_at: at(10000 - from - i) })),
});

for (const kind of ['sqlite', 'firestore']) {
  test(`${kind}: envio do Argos (retenção, concorrência e limite de escritas por commit)`, { skip: kind === 'firestore' && !process.env.FIRESTORE_EMULATOR_HOST }, async (t) => {
    const f = await infraFixture(kind); t.after(f.close);
    const { storage: s, as } = f;

    await t.test('retenção: 250 leituras em dois lotes deixam as 200 mais recentes', async () => as('retencao', async () => {
      const infra = createInfraService({ storage: s, now: () => NOW });
      const one = await infra.ingestArgos(sendReadings('servidor:hermes', 0, 150), 'argos');
      assert.deepEqual(one.readings, { created: 150, duplicated: 0, pruned: 0 });
      const two = await infra.ingestArgos(sendReadings('servidor:hermes', 150, 100), 'argos');
      assert.deepEqual(two.readings, { created: 100, duplicated: 0, pruned: 50 });
      const kept = await s.opsReadings.list({ monitor_id: 'servidor:hermes' });
      assert.equal(kept.length, 200);
      assert.equal(kept[0].summary, 'leitura 249', 'a mais recente fica');
      assert.equal(kept.at(-1).summary, 'leitura 50', 'as 50 mais antigas saíram');
      // Reenviar o primeiro lote não traz as podadas de volta nem muda nada.
      const again = await infra.ingestArgos(sendReadings('servidor:hermes', 0, 150), 'argos');
      assert.deepEqual(again.readings, { created: 0, duplicated: 100, pruned: 50 });
      assert.deepEqual(await s.opsReadings.list({ monitor_id: 'servidor:hermes' }), kept);
    }));

    await t.test('dois envios iguais em paralelo: uma leitura por (monitor, checked_at), os dois respondem', async () => as('paralelo', async () => {
      const infra = createInfraService({ storage: s, now: () => NOW });
      const body = sendReadings('agente:rise', 0, 20);
      const results = await Promise.all([infra.ingestArgos(body, 'argos'), infra.ingestArgos(body, 'argos')]);
      assert.equal(results[0].readings.created + results[1].readings.created, 20);
      assert.equal(results[0].readings.duplicated + results[1].readings.duplicated, 20);
      assert.equal(results[0].monitors.created + results[1].monitors.created, 1);
      const rows = await s.opsReadings.list({ monitor_id: 'agente:rise' });
      assert.equal(rows.length, 20);
      assert.equal(new Set(rows.map((r) => r.checked_at)).size, 20);
    }));

    await t.test('lote grande: no Firestore sai em blocos dentro do limite de escritas, monitor inteiro por bloco; no SQLite, uma transação', async () => as('blocos', async () => {
      const counted = countingStorage(s);
      const infra = createInfraService({ storage: counted.storage, now: () => NOW, writeBudget: 60 });
      const body = {
        generated_at: NOW.toISOString(),
        monitors: ['site:a', 'site:b', 'site:c'].map((key) => ({ key, kind: 'site', name: key, expected_every_minutes: 60 })),
        readings: ['site:a', 'site:b', 'site:c'].flatMap((key) => Array.from({ length: 40 }, (_, i) => ({ monitor_key: key, status: 'ok', summary: `${key} ${i}`, checked_at: at(i + 1) }))),
      };
      const result = await infra.ingestArgos(body, 'argos');
      assert.deepEqual(result, { monitors: { created: 3, updated: 0, unchanged: 0 }, readings: { created: 120, duplicated: 0, pruned: 0 } });
      for (const key of ['site:a', 'site:b', 'site:c']) assert.equal((await s.opsReadings.list({ monitor_id: key })).length, 40);
      if (kind === 'sqlite') assert.equal(counted.commits.length, 1);
      else {
        assert.ok(counted.commits.length >= 3, `blocos: ${counted.commits.length}`);
        assert.ok(counted.commits.every((c) => c.writes <= 60), JSON.stringify(counted.commits));
      }
      // Reenvio: nada a gravar, uma transação só, contagens do lote inteiro.
      counted.commits.length = 0;
      assert.deepEqual(await infra.ingestArgos(body, 'argos'), { monitors: { created: 0, updated: 0, unchanged: 3 }, readings: { created: 0, duplicated: 120, pruned: 0 } });
      assert.equal(counted.commits.length, 1);
      assert.equal(counted.commits[0].writes, 0);
    }));

    await t.test('limite real: 300 leituras sobre monitores cheios cabem em commits de até 450 escritas', async () => as('cheio', async () => {
      const counted = countingStorage(s);
      const infra = createInfraService({ storage: counted.storage, now: () => NOW });
      await infra.ingestArgos(sendReadings('servidor:x', 0, 200), 'argos');
      await infra.ingestArgos(sendReadings('servidor:y', 0, 200), 'argos');
      counted.commits.length = 0;
      const body = {
        generated_at: NOW.toISOString(),
        readings: ['servidor:x', 'servidor:y'].flatMap((key) => Array.from({ length: 150 }, (_, i) => ({ monitor_key: key, status: 'atencao', summary: `nova ${i}`, checked_at: at(i) }))),
      };
      const result = await infra.ingestArgos(body, 'argos');
      assert.deepEqual(result.readings, { created: 300, duplicated: 0, pruned: 300 });
      for (const key of ['servidor:x', 'servidor:y']) {
        const rows = await s.opsReadings.list({ monitor_id: key });
        assert.equal(rows.length, 200);
        assert.equal(rows.filter((r) => r.status === 'atencao').length, 150);
      }
      if (kind === 'firestore') assert.ok(counted.commits.length >= 2 && counted.commits.every((c) => c.writes <= 450), JSON.stringify(counted.commits));
    }));
  });
}
