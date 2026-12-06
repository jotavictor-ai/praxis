import test from 'node:test';
import assert from 'node:assert/strict';
import { createWellnessService } from './services/routine/focusWellness.js';
import { buildYearMap } from './lib/yearMap.js';

test('bem-estar consulta os 90 dias pedidos, inclusive registros além das 30 linhas recentes', async () => {
  const rows = Array.from({ length: 90 }, (_, i) => ({ date: new Date(Date.UTC(2025, 8, 7 + i)).toISOString().slice(0, 10), mood: 3 }));
  const storage = {
    wellnessChecks: { list: async () => rows.slice(-30) },
    insightsRead: { wellnessBetween: async (from, to) => rows.filter(row => row.date >= from && row.date <= to) },
    transaction: async fn => fn(storage),
  };
  const wellness = createWellnessService({ storage });
  const found = await wellness.list({ from: '2025-09-07', to: '2025-12-05' });
  assert.equal(found.length, 90);
  assert.equal(found[0].date, '2025-09-07');
});

test('mapa fornece 90 dias de hábitos previstos mesmo quando o período cruza janeiro', async () => {
  const habit = { id: 'leitura', status: 'active', kind: 'single', frequency: 'weekdays', created_date: '2025-11-01' };
  const tx = {
    habits: { list: async () => [habit] },
    habitLogs: { list: async () => [{ habit_id: 'leitura', date: '2025-12-01', outcome: 'done', completed: 1 }] },
    insightsRead: { focusDays: async () => [], wellnessBetween: async () => [] },
  };
  const map = await buildYearMap(tx, '2026-01-15');
  assert.equal(map.history_days.length, 90);
  assert.deepEqual(map.history_days.filter(day => ['2025-12-01', '2025-12-02'].includes(day.date)).map(day => [day.date, day.habits_due, day.habits_done]), [
    ['2025-12-01', 1, 1], ['2025-12-02', 1, 0],
  ]);
  assert.equal(map.days[0].date, '2026-01-01');
});
