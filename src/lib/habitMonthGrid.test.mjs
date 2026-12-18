import test from 'node:test';
import assert from 'node:assert/strict';
import {
  monthRange,
  shiftMonth,
  splitMonthIntoWeeks,
  weekIndexContaining,
  flattenGridHabits,
  habitCellState,
  buildMonthSummary,
} from './habitMonthGrid.js';

test('monthRange e shiftMonth cobrem todos os dias civis do mês e virada de ano', () => {
  const dec = monthRange('2026-12');
  assert.equal(dec.from, '2026-12-01');
  assert.equal(dec.to, '2026-12-31');
  assert.equal(dec.days.length, 31);
  assert.equal(dec.days[0], '2026-12-01');
  assert.equal(dec.days[30], '2026-12-31');

  const febLeap = monthRange('2028-02');
  assert.equal(febLeap.days.length, 29);

  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  assert.equal(shiftMonth('2026-01', -1), '2025-12');
});

test('splitMonthIntoWeeks agrupa por semanas e weekIndexContaining localiza hoje', () => {
  const dec = monthRange('2026-12');
  const weeks = splitMonthIntoWeeks(dec.days);
  assert.ok(weeks.length >= 4 && weeks.length <= 6);
  const flattened = weeks.flat();
  assert.deepEqual(flattened, dec.days);
  // 2026-12-17 é quinta-feira, está na semana 3 (índice 2)
  const idx = weekIndexContaining(weeks, '2026-12-17');
  assert.ok(idx >= 0);
  assert.ok(weeks[idx].includes('2026-12-17'));
  // Data fora do mês volta 0
  assert.equal(weekIndexContaining(weeks, '2026-11-10'), 0);
});

test('flattenGridHabits extrai folhas de rotinas compostas e simples, ignorando contadores since', () => {
  const habits = [
    {
      id: 'rot-1',
      title: 'Manhã',
      kind: 'compound',
      status: 'active',
      children: [
        { id: 'c1', title: 'Água', kind: 'simple', status: 'active', tracking_mode: 'check' },
        { id: 'c2', title: 'Sem açúcar', kind: 'simple', status: 'active', tracking_mode: 'since' },
      ],
    },
    { id: 'h1', title: 'Leitura', kind: 'simple', status: 'active', tracking_mode: 'check' },
    { id: 'h2', title: 'Pausado', kind: 'simple', status: 'paused', tracking_mode: 'check' },
  ];
  const rows = flattenGridHabits(habits);
  assert.deepEqual(rows.map((h) => h.id), ['c1', 'h1']);
  assert.equal(rows[0].parent_title, 'Manhã');
  assert.equal(rows[1].parent_title, null);
});

test('habitCellState diferencia futuro travado, feito, não rolou, parcial e em aberto', () => {
  const today = '2026-12-17';
  const binary = { id: 'h1', status: 'active', frequency: 'daily' };
  const quant = { id: 'h2', status: 'active', frequency: 'daily', target_value: 2000, unit: 'ml' };

  assert.equal(habitCellState({ habit: binary, log: null, date: '2026-12-18', today }), 'future');
  assert.equal(habitCellState({ habit: binary, log: { outcome: 'done', completed: 1 }, date: today, today }), 'done');
  assert.equal(habitCellState({ habit: binary, log: { outcome: 'skipped', completed: 0 }, date: today, today }), 'skipped');
  assert.equal(habitCellState({ habit: binary, log: null, date: today, today }), 'open');
  assert.equal(habitCellState({ habit: quant, log: { value: 500, completed: 0 }, date: today, today }), 'partial');
  assert.equal(habitCellState({ habit: quant, log: { value: 2000, completed: 1, outcome: 'done' }, date: today, today }), 'done');
});

test('buildMonthSummary calcula hoje (x/y), semana (%) e até 3 hábitos em atenção com motivo em português simples', () => {
  const today = '2026-12-17'; // quinta-feira (semana seg 14..qui 17)
  const habits = [
    { id: 'h1', title: 'Água', status: 'active', frequency: 'daily', created_date: '2026-12-01' },
    { id: 'h2', title: 'Meditar', status: 'active', frequency: 'daily', created_date: '2026-12-01' },
    { id: 'h3', title: 'Ler', status: 'active', frequency: 'daily', created_date: '2026-12-01' },
    { id: 'h4', title: 'Alongar', status: 'active', frequency: 'daily', created_date: '2026-12-01' },
    { id: 'h5', title: 'Caminhar', status: 'active', frequency: 'daily', created_date: '2026-12-01' },
  ];
  const habitLogs = [];
  // h1 feito nos últimos 7 dias + hoje (não entra em atenção)
  for (const d of ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17']) {
    habitLogs.push({ habit_id: 'h1', date: d, outcome: 'done', completed: 1 });
  }
  // h2 marcado "Não rolou" em 4 dias e feito em 3
  for (const d of ['2026-12-10', '2026-12-11', '2026-12-12']) {
    habitLogs.push({ habit_id: 'h2', date: d, outcome: 'done', completed: 1 });
  }
  for (const d of ['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16']) {
    habitLogs.push({ habit_id: 'h2', date: d, outcome: 'skipped', completed: 0 });
  }
  // h3, h4, h5 sem nenhum registro -> 7 dias sem registro cada um (cap em 3 no resumo!)
  const summary = buildMonthSummary({ habits, habitLogs, today });
  assert.equal(summary.todayDone, 1);
  assert.equal(summary.todayDue, 5);
  // Semana seg 14..qui 17 = 4 dias * 5 hábitos = 20 previstos; 4 feitos (h1 nos 4 dias) = 20%
  assert.equal(summary.weekPct, 20);
  assert.equal(summary.attention.length, 3);
  assert.ok(summary.attention.every((item) => item.reason.includes('última semana')));
  assert.ok(!summary.attention.some((item) => item.id === 'h1'));
});
