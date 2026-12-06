import { routineDays, shiftDay } from './dayStreak.js';

function waterByDate(habits, logs) {
  const units = new Map();
  for (const habit of habits) {
    const name = String(habit.title || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (!/\b(agua|hidratacao)\b/.test(name)) continue;
    const unit = String(habit.unit || '').trim().toLowerCase();
    if (['l', 'litro', 'litros'].includes(unit)) units.set(habit.id, 1000);
    if (unit === 'ml') units.set(habit.id, 1);
  }
  const water = new Map();
  for (const log of logs) {
    if (!units.has(log.habit_id) || !Number.isFinite(log.value) || log.value < 0) continue;
    water.set(log.date, (water.get(log.date) || 0) + Math.round(log.value * units.get(log.habit_id)));
  }
  return water;
}

export async function buildYearMap(tx, today) {
  const start = today.slice(0, 4) + '-01-01';
  const last30 = shiftDay(today, -29);
  const last90 = shiftDay(today, -89);
  const from = start < last90 ? start : last90;
  const compactStart = shiftDay(today, -6);
  const [habits, habitLogs, focus, checks] = await Promise.all([
    tx.habits.list(), tx.habitLogs.list({ from, to: today }),
    tx.insightsRead.focusDays(from, today), tx.insightsRead.wellnessBetween(from, today),
  ]);
  const focusByDate = new Map(focus.map(day => [day.date, day.total_seconds]));
  const water = waterByDate(habits, habitLogs);
  const wellness = new Map();
  for (const check of checks) if (!wellness.has(check.date)) wellness.set(check.date, check);
  let sumRates = 0;
  const days = routineDays({ habits, habitLogs, from, today }).map(({ date, habits_due, habits_done }) => {
    if (date >= last30 && habits_due) sumRates += habits_done / habits_due;
    const check = wellness.get(date);
    return { date, habits_due, habits_done, focus_seconds: focusByDate.get(date) ?? 0,
      sleep_hours: check?.sleep_hours ?? null, mood: check?.mood ?? null,
      water_ml: check?.water_ml ?? water.get(date) ?? null };
  });
  return { today, year: Number(today.slice(0, 4)), habit_average_30: Math.round(100 * sumRates / 30),
    days: days.filter(day => day.date >= (start < compactStart ? start : compactStart)),
    history_days: days.filter(day => day.date >= last90).map(({ date, habits_due, habits_done }) => ({ date, habits_due, habits_done })) };
}
