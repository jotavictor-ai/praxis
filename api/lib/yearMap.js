/**
 * Mapa do ano único (GET /api/insights/year-map).
 *
 * Formato unificado de cada entrada em `days[]`:
 * {
 *   date: 'YYYY-MM-DD',           // dia civil em America/Fortaleza
 *   habits_due: number,           // hábitos folha previstos para o dia
 *   habits_done: number,          // hábitos folha concluídos
 *   habits_skipped: number,       // hábitos folha marcados como "Não rolou"
 *   habits_ratio: number | null,  // fração concluída (0..1), null quando habits_due === 0
 *   focus_seconds: number,        // segundos de foco no dia, limitado a MAX_DAY_SECONDS (86.400 s / 24 h)
 *   focus_minutes: number,        // minutos de foco no dia, já com teto de 24 h (0..1440)
 *   wellness: {                   // check-in de bem-estar do dia, ou null quando não houve check-in
 *     mood: number | null,
 *     sleep_hours: number | null,
 *     sleep_quality: number | null,
 *     productivity: number | null,
 *     water_ml: number | null,
 *   } | null,
 *   // Campos de compatibilidade mantidos no topo para consumidores existentes:
 *   sleep_hours: number | null,
 *   mood: number | null,
 *   water_ml: number | null,
 * }
 */
import { routineDays, shiftDay } from './dayStreak.js';
import { MAX_DAY_SECONDS } from './focusLimits.js';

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
  const days = routineDays({ habits, habitLogs, from, today }).map(({ date, habits_due, habits_done, habits_skipped = 0 }) => {
    if (date >= last30 && habits_due) sumRates += habits_done / habits_due;
    const check = wellness.get(date);
    const focusSeconds = Math.min(MAX_DAY_SECONDS, Math.max(0, Number(focusByDate.get(date)) || 0));
    const waterMl = check?.water_ml ?? water.get(date) ?? null;
    return {
      date,
      habits_due,
      habits_done,
      habits_skipped,
      habits_ratio: habits_due > 0 ? Number((habits_done / habits_due).toFixed(4)) : null,
      focus_seconds: focusSeconds,
      focus_minutes: Math.round(focusSeconds / 60),
      wellness: check
        ? {
          mood: check.mood ?? null,
          sleep_hours: check.sleep_hours ?? null,
          sleep_quality: check.sleep_quality ?? null,
          productivity: check.productivity ?? null,
          water_ml: waterMl,
        }
        : null,
      sleep_hours: check?.sleep_hours ?? null,
      mood: check?.mood ?? null,
      water_ml: waterMl,
    };
  });
  return { today, year: Number(today.slice(0, 4)), habit_average_30: Math.round(100 * sumRates / 30),
    days: days.filter(day => day.date >= (start < compactStart ? start : compactStart)),
    history_days: days.filter(day => day.date >= last90).map(({ date, habits_due, habits_done }) => ({ date, habits_due, habits_done })) };
}
