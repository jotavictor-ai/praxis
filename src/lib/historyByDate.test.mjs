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
    focusDays: [
      { date: '2026-12-05', total_seconds: 125 },
      { date: '2026-12-05', total_seconds: 999 },
      { date: '2026-12-06', total_seconds: 60 },
    ],
  });
  assert.equal(series.wellnessData.length, 90);
  assert.deepEqual(series.wellnessData.slice(-3), [
    { date: '04/12', mood: null, sleep: null, productivity: null },
    { date: '05/12', mood: 4, sleep: 3, productivity: null },
    { date: '06/12', mood: null, sleep: null, productivity: null },
  ]);
  assert.deepEqual(series.habitData.slice(-3), [
    { date: '04/12', rate: 0 },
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
