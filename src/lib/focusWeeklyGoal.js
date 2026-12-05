import { weekRange } from './taskLenses.js';
import { MAX_SESSION_SECONDS } from '../../api/lib/focusLimits.js';

/** Projeção só a partir de quarta (índice 2, semana começando na segunda). */
const PROJECTION_FROM_DAY_INDEX = 2;

/**
 * Meta semanal de foco (opcional). Devolve null com a meta desligada: nada aparece na UI.
 * @param {{ goalMinutes: number|null|undefined, doneMinutes: number|null|undefined, todayMinutes?: number, weekStart: string, today: string, now?: number }} input
 */
export function focusWeeklyGoalView({ goalMinutes, doneMinutes, todayMinutes = 0, weekStart, today, now }) {
  const goal = Number(goalMinutes);
  if (goalMinutes == null || !Number.isFinite(goal) || goal <= 0) return null;

  const done = Math.max(0, Math.round(Number(doneMinutes) || 0));
  const ratio = Math.min(1, done / goal);
  const week = weekRange(today);
  const isCurrentWeek = week.start === weekStart;
  const dayIndex = week.days.indexOf(today);
  const dailyLimit = MAX_SESSION_SECONDS / 60;
  const midnight = Date.parse(today + 'T00:00:00-03:00') + 86_400_000;
  const minutesLeftToday = now == null ? dailyLimit : Math.max(0, Math.floor((midnight - now) / 60_000));
  const roomToday = Math.min(minutesLeftToday, Math.max(0, dailyLimit - todayMinutes));
  const capacity = isCurrentWeek ? (6 - dayIndex) * dailyLimit + roomToday : 0;
  const gap = Math.max(0, goal - done);
  const canReach = gap <= capacity;

  let projection = null;
  if (isCurrentWeek && canReach && done > 0) {
    if (dayIndex >= PROJECTION_FROM_DAY_INDEX) {
      // Ritmo dos dias já vividos (hoje incluso), arredondado de 5 em 5.
      const trend = Math.round(((done / (dayIndex + 1)) * 7) / 5) * 5;
      projection = Math.min(done + capacity, Math.max(done, trend));
    }
  }

  return { goal, done, ratio, isCurrentWeek, projection, canReach, remainingMinutes: canReach ? gap : null };
}
