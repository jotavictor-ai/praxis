import test from 'node:test';
import assert from 'node:assert/strict';
import { buildYearMap } from './yearMap.js';

test('mapa entrega os seis dias do ano anterior necessários ao resumo de janeiro', async () => {
  const tx = {
    habits: { list: async () => [{ id: 'h1', status: 'active', created_date: '2026-12-20' }] },
    habitLogs: { list: async () => [
      { habit_id: 'h1', date: '2026-12-31', completed: 1 },
      { habit_id: 'h1', date: '2027-01-01', completed: 1 },
    ] },
    insightsRead: {
      focusDays: async () => [],
      wellnessBetween: async () => [],
    },
  };

  const map = await buildYearMap(tx, '2027-01-02');
  assert.deepEqual(map.days.map(day => day.date), [
    '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31',
    '2027-01-01', '2027-01-02',
  ]);
  assert.deepEqual(map.days.filter(day => day.habits_due && day.habits_done).map(day => day.date), [
    '2026-12-31', '2027-01-01',
  ]);
});
