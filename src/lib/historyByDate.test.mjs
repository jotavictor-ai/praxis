import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHistorySeries } from './historyByDate.js';

test('90 dias usam os registros da data certa e preservam ausência, ordem e totais', () => {
  const dateRange = Array.from({ length: 90 }, (_, i) => {
    const day = new Date(Date.UTC(2026, 11, 6 - 89 + i));
    return day.toISOString().slice(0, 10);
  });
  const series = buildHistorySeries({
    dateRange,
    habits: [{ id: 'a' }, { id: 'b' }],
    wellnessChecks: [
      { date: '2026-12-05', mood: 4, sleep_quality: 3, productivity: 0 },
      { date: '2026-12-05', mood: 1, sleep_quality: 1, productivity: 1 },
    ],
    habitLogs: [
      { date: '2026-12-05', habit_id: 'a', completed: 1 },
      { date: '2026-12-05', habit_id: 'b', completed: true },
      { date: '2026-12-06', habit_id: 'a', completed: false },
    ],
    historyDays: [
      { date: '2026-12-05', habits_due: 2, habits_done: 2 },
      { date: '2026-12-06', habits_due: 1, habits_done: 0 },
    ],
    focusDays: [
      { date: '2026-12-05', total_seconds: 125 },
      { date: '2026-12-05', total_seconds: 999 },
      { date: '2026-12-06', total_seconds: 60 },
    ],
  });
  assert.equal(series.wellnessData.length, 90);
  assert.deepEqual(series.wellnessData.slice(-3), [
    { date: '04/12', mood: null, sleep: null, productivity: null },
    { date: '05/12', mood: 4, sleep: 3, productivity: 0 },
    { date: '06/12', mood: null, sleep: null, productivity: null },
  ]);
  assert.deepEqual(series.habitData.slice(-3), [
    { date: '04/12', rate: null },
    { date: '05/12', rate: 100 },
    { date: '06/12', rate: 0 },
  ]);
  assert.deepEqual(series.focusData.slice(-3), [
    { date: '04/12', minutes: 0 },
    { date: '05/12', minutes: 2 },
    { date: '06/12', minutes: 1 },
  ]);
  assert.equal(series.totalCompletedHabits, 2);
});

test('taxa de hábitos usa a previsão de cada dia, sem inventar taxa quando nada era previsto', () => {
  const series = buildHistorySeries({
    dateRange: ['2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'],
    wellnessChecks: [],
    habits: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
    habitLogs: [{ date: '2026-12-04', habit_id: 'a', completed: true }],
    historyDays: [
      { date: '2026-12-03', habits_due: 0, habits_done: 0 },
      { date: '2026-12-04', habits_due: 1, habits_done: 1 },
      { date: '2026-12-05', habits_due: 2, habits_done: 1 },
    ],
    focusDays: [],
  });
  assert.deepEqual(series.habitData, [
    { date: '03/12', rate: null },
    { date: '04/12', rate: 100 },
    { date: '05/12', rate: 50 },
    { date: '06/12', rate: null },
  ]);
});
