import test from 'node:test';
import assert from 'node:assert/strict';
import { stageSeries, clientRevenueSeries, dailyActivity, opportunityAges } from './businessChartSeries.js';
import { moneyBlockState, monthlyMoneySeries, marginSeries, revenueShares, unallocatedSeries } from './businessMoneySeries.js';
import { currentInfra, infraBlockState, infraGroupSeries, monitorSeries } from './businessInfraSeries.js';

test('funil preserva contagem, zero informado, estimativa parcial e ausência total', () => {
  const rows = stageSeries([
    { stage: 'piloto', est_value_cents: 0 }, { stage: 'piloto', est_value_cents: null },
    { stage: 'perdido', est_value_cents: 12345 },
  ]);
  assert.deepEqual(rows.find((r) => r.stage === 'piloto'), { stage: 'piloto', label: 'Piloto', count: 2, missing: 1, cents: 0 });
  assert.equal(rows.find((r) => r.stage === 'perdido').cents, 12345);
  assert.ok(stageSeries([]).every((r) => r.count === 0 && r.cents === null));
});

test('mensalidades empilham negócios ativos, preservam cliente sem valor e indicam a parte faltante', () => {
  const clients = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }];
  const groups = [{ client: clients[0], deals: [
    { id: 1, stage: 'operacao', monthly_cents: 310 }, { id: 2, stage: 'piloto', monthly_cents: 100 },
    { id: 3, stage: 'implantacao', monthly_cents: null }, { id: 4, stage: 'pausado', monthly_cents: 800 },
  ] }];
  const [a, b] = clientRevenueSeries(clients, groups);
  assert.deepEqual(a.segments.map((row) => row.id), [1, 2]);
  assert.deepEqual([a.cents, a.missing, b.cents], [410, 1, null]);
  assert.deepEqual(clientRevenueSeries([], []), []);
});

test('atividade cobre 30 dias de Fortaleza e não inclui eventos futuros ou antes da janela', () => {
  const days = dailyActivity([
    { created_at: '2026-01-01T02:59:59Z' }, { created_at: '2026-01-01T03:00:00Z' },
    { created_at: '2026-01-02T02:40:00Z' }, { created_at: '2025-12-02T14:00:00Z' },
    { created_at: '2026-01-02T12:00:00Z' },
  ], '2026-01-01');
  assert.equal(days.length, 30);
  assert.equal(days[0].day, '2025-12-03');
  assert.deepEqual(days.slice(-2).map((d) => d.count), [1, 2]);
  assert.equal(days.reduce((sum, d) => sum + d.count, 0), 3);
  assert.ok(dailyActivity([], '2026-01-01').every((d) => d.count === 0));
});

test('idade usa a última troca, ignora notas e ordena a mais parada, com criação como alternativa', () => {
  const deals = ['A', 'B', 'C'].map((title) => ({ id: title, title, stage: 'potencial', created_date: title === 'C' ? null : '2026-01-01T12:00:00Z' }));
  const event = (kind, day) => ({ kind, entity: { type: 'deal', id: 'A' }, created_at: `2026-01-${day}T02:00:00Z` });
  const rows = opportunityAges(deals, [event('estagio','06'), event('nota','09'), event('estagio','03')], '2026-01-10');
  assert.deepEqual(rows.map((r) => [r.deal.id, r.days]), [['B', 9], ['A', 5], ['C', null]]);
  assert.deepEqual(opportunityAges([], [], '2026-01-01'), []);
});

test('dinheiro só fica vazio depois das quatro leituras e um zero cadastrado conta como dado', () => {
  const payload = { summary: {}, costs: [], receivables: [], deals: [] };
  for (const status of ['error', 'loading']) assert.equal(moneyBlockState({ status }, payload), status);
  assert.equal(moneyBlockState({ status: 'ready' }, { ...payload, receivables: null }), 'loading');
  assert.equal(moneyBlockState({ status: 'ready' }, payload), 'empty');
  assert.equal(moneyBlockState({ status: 'ready' }, { ...payload, deals: [{ monthly_cents: 0 }] }), 'ready');
});

test('seis meses em ordem mesmo na virada do ano, com lacuna, zero lançado e resultado negativo', () => {
  const rows = monthlyMoneySeries('2026-02', [
    { month: '2026-02', received_count: 1, received_cents: 0, costs_count: 1, costs_month_cents: 200, result_cents: -200 },
    { month: '2025-12', received_count: 1, received_cents: 500, costs_count: 1, costs_missing: 1, costs_month_cents: null, result_cents: null },
    { month: '2026-01', received_count: 0, costs_count: 0, received_cents: 0, costs_month_cents: 0, result_cents: 0 },
  ], { receivables: 2, costs: 1 });
  assert.deepEqual(rows.map((r) => r.month), ['2025-09','2025-10','2025-11','2025-12','2026-01','2026-02']);
  assert.deepEqual(rows.map((r) => r.result), [null,null,null,null,null,-200]);
  assert.deepEqual(rows.map((r) => r.received), [null,null,null,500,null,0]);
  assert.equal(rows[3].costs, null);
  assert.ok(monthlyMoneySeries('2026-01', [], {}).every((r) => r.received === null));
});

test('margem mantém sinal, identifica ausência de rateio e distingue custo desconhecido', () => {
  const margins = [null, -100, 0, null].map((cents, id) => ({ deal: { id, title: String(id) }, monthly_cents: 100, margin_cents: cents }));
  const rows = marginSeries(margins, new Set([1, 2, 3]), new Set());
  assert.deepEqual(rows.map((r) => [r.cents, r.reason]), [[null,'sem custo alocado'],[-100,null],[0,null],[null,'custo sem valor']]);
});

test('concentração usa pontos-base da API e rateio parcial usa a fração restante mesmo sem preço', () => {
  assert.deepEqual(revenueShares([{ client: null, share_bps: 4312, received_cents: 70 }]), [{ id:'sem-cliente', label:'Sem cliente', bps:4312, cents:70 }]);
  const cost = { id: 1, name: 'Infra', applies: true, allocated_bps: 2500, month_cents: null, unallocated_cents: null };
  assert.deepEqual(unallocatedSeries([cost, { ...cost, applies: false }, { ...cost, allocated_bps: 10000 }]), [{ id:1, label:'Infra', bps:7500, cents:null }]);
  assert.deepEqual(revenueShares([]), []);
});

test('infra distingue falha de consulta, ausência de monitor, leitura atual e vencida', () => {
  const time = Date.parse('2026-01-01T12:00:00Z');
  const card = { key: 'a', state: 'ok', checked_at: new Date(time).toISOString(), expected_every_minutes: 10 };
  const data = { available: true, groups: [{ kind: 'site', monitors: [card] }] };
  for (const status of ['loading','error']) assert.equal(infraBlockState({ status }, null), status);
  assert.equal(infraBlockState({ status: 'ready' }, { available: false, groups: [] }), 'empty');
  const fresh = currentInfra(data, time + 20 * 60_000);
  const old = currentInfra(data, time + 20 * 60_000 + 1);
  assert.equal(infraBlockState({ status: 'ready' }, fresh), 'ready');
  assert.equal(infraBlockState({ status: 'ready' }, old), 'noReading');
  assert.deepEqual(old.counts, { ok: 0, atencao: 0, falha: 0, sem_leitura: 1 });
  assert.equal(old.worst.stale, true);
  assert.deepEqual(infraGroupSeries(old.groups)[0], { kind:'site', label:'Sites', count:1, ...old.counts });
  assert.equal(data.groups[0].monitors[0].state, 'ok');
});

test('histórico de monitor ordena por instante, preserva latência zero e deixa lacuna quando falta', () => {
  const rows = monitorSeries([
    { checked_at:'2026-01-02T00:00:00Z', status:'falha', metrics:null },
    { checked_at:'2026-01-01T00:00:00Z', status:'ok', metrics:{ latency_ms:0 } },
  ]);
  assert.deepEqual(rows.map((r) => [r.status,r.latency]), [['ok',0],['falha',null]]);
  assert.deepEqual(monitorSeries(null), []);
});
