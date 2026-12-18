import { isHabitLogDone, isHabitLogSkipped } from './habitStreaks.js';
import { isHabitDueOnDate } from './weeklyInsights.js';

export const DAY_MILESTONES = Object.freeze([1, 3, 7, 14, 30, 100, 180, 365]);
export const DEFAULT_DAY_THRESHOLD = 1;

export function normalizeDayThreshold(threshold) {
  if (threshold === undefined || threshold === null) return DEFAULT_DAY_THRESHOLD;
  const num = Number(threshold);
  if (!Number.isFinite(num) || num <= 0) return DEFAULT_DAY_THRESHOLD;
  return Math.min(1, num);
}

export function requiredDecisionsForDay(total, threshold = DEFAULT_DAY_THRESHOLD) {
  if (!Number.isFinite(total) || total <= 0) return 0;
  return Math.max(1, Math.ceil(total * normalizeDayThreshold(threshold)));
}

export function dayStateForCounts(total, decided, threshold = DEFAULT_DAY_THRESHOLD) {
  if (!total) return 'empty';
  const resolved = Math.max(0, Number(decided) || 0);
  if (resolved === 0) return 'open';
  return resolved >= requiredDecisionsForDay(total, threshold) ? 'closed' : 'open';
}
const localDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza', year: 'numeric', month: '2-digit', day: '2-digit' });
const DAY_MS = 86_400_000;

export function fortalezaDay(instant) {
  return localDay.format(instant);
}

export function shiftDay(day, offset) {
  return new Date(Date.parse(day + 'T12:00:00Z') + offset * DAY_MS).toISOString().slice(0, 10);
}

export function isDateKey(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const time = Date.parse(day + 'T12:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(day);
}

function createdDay(stamp) {
  if (!stamp || isDateKey(stamp)) return stamp || null;
  // datetime('now') do SQLite é UTC; registros importados também podem trazer o fuso.
  const iso = String(stamp).replace(' ', 'T');
  const date = new Date(/Z$|[+-]\d\d:\d\d$/i.test(iso) ? iso : iso + 'Z');
  return Number.isFinite(date.getTime()) ? fortalezaDay(date) : null;
}

function previousDecisions(task) {
  // Cada elemento é uma data civil ISO. A vírgula não faz parte desse formato.
  return (task.previous_decision_dates || '').split(',').filter(isDateKey);
}

/** A tarefa guarda a última decisão em day_outcome_date. Antes de trocá-la, conserva as anteriores. */
export function preserveDecisionDates(task, nextDay) {
  const previous = task.day_outcome_date;
  if (!['not_today', 'missed', 'nao_rolou'].includes(task.day_outcome) || !isDateKey(previous) || previous === nextDay) {
    return task.previous_decision_dates ?? null;
  }
  return [...new Set([...previousDecisions(task), previous])].join(',');
}

function datedTasks(tasks) {
  const byDay = new Map();
  function add(day, decided) {
    if (!isDateKey(day)) return;
    const counts = byDay.get(day) || { due: 0, open: 0 };
    counts.due++;
    if (!decided) counts.open++;
    byDay.set(day, counts);
  }
  for (const task of tasks) {
    if (task.category === 'ideias') continue;
    const due = typeof task.date === 'string' ? task.date.slice(0, 10) : null;
    const outcome = task.day_outcome;
    const decision = task.day_outcome_date || due;
    for (const previous of previousDecisions(task)) {
      if (previous !== decision && previous !== due) add(previous, true);
    }
    if (outcome === 'not_today') {
      add(decision, true);
      if (decision === due) continue;
    }
    if (outcome === 'missed' || outcome === 'nao_rolou') {
      add(decision, true);
    } else if (task.status !== 'cancelled') {
      add(due, task.status === 'done' || task.status === 'completed');
    }
  }
  return byDay;
}

/** Reconstrói os dias civis com as linhas da conta. Pausas antigas só têm data quando existe um registro. */
export function routineDays({ tasks = [], habits = [], habitLogs = [], today, from, threshold = DEFAULT_DAY_THRESHOLD }) {
  const effectiveThreshold = normalizeDayThreshold(threshold);
  const tasksByDay = datedTasks(tasks);
  let start = shiftDay(today, -13);
  for (const day of tasksByDay.keys()) if (day < start) start = day;

  const logs = new Map();
  const firstLog = new Map();
  for (const log of habitLogs) {
    if (!isDateKey(log.date) || log.date > today) continue;
    if (!logs.has(log.habit_id)) logs.set(log.habit_id, new Map());
    logs.get(log.habit_id).set(log.date, log);
    if (!firstLog.has(log.habit_id) || log.date < firstLog.get(log.habit_id)) firstLog.set(log.habit_id, log.date);
  }
  const leaves = habits.filter(h => h.kind !== 'compound' && h.tracking_mode !== 'since').map(habit => {
    const first = firstLog.get(habit.id);
    const created = createdDay(habit.created_date) || first || today;
    const since = first && first < created ? first : created;
    if (since < start) start = since;
    return { habit, since, logsByDay: logs.get(habit.id) };
  });

  const days = [];
  for (let date = from || start; date <= today; date = shiftDay(date, 1)) {
    const tasksToday = tasksByDay.get(date);
    let due = 0, done = 0, skipped = 0, open = 0;
    for (const { habit, since, logsByDay } of leaves) {
      if (date < since) continue;
      const log = logsByDay?.get(date);
      if (habit.status === 'active' ? !isHabitDueOnDate(habit, date) : !log || date === today) continue;
      due++;
      if (isHabitLogDone(log)) done++;
      else if (isHabitLogSkipped(log)) skipped++;
      else open++;
    }
    const total = (tasksToday?.due || 0) + due;
    const left = (tasksToday?.open || 0) + open;
    const decided = Math.max(0, total - left);
    const required = requiredDecisionsForDay(total, effectiveThreshold);
    const state = dayStateForCounts(total, decided, effectiveThreshold);
    days.push({ date, state, total, left, decided, required,
      openTasks: tasksToday?.open || 0, openHabits: open, habits_due: due, habits_done: done, habits_skipped: skipped });
  }
  return days;
}

export function summarizeStreak(days, { threshold } = {}) {
  const effectiveThreshold = threshold === undefined ? DEFAULT_DAY_THRESHOLD : normalizeDayThreshold(threshold);
  const evaluated = threshold === undefined
    ? days
    : days.map(day => {
      const total = day.total ?? 0;
      const decided = day.decided ?? Math.max(0, total - (day.left ?? 0));
      return { ...day, decided, state: dayStateForCounts(total, decided, effectiveThreshold) };
    });
  const today = evaluated.at(-1);
  let current = 0, best = 0;
  for (const day of evaluated) {
    if (day.state === 'closed') {
      current++;
      best = Math.max(best, current);
    } else if (day.state === 'open' && day !== today) {
      current = 0;
    }
  }
  const nextMilestone = DAY_MILESTONES.find(n => n > current) ?? null;
  const currentMilestone = DAY_MILESTONES.filter(n => n <= current).at(-1) ?? null;
  return {
    current, best, date: today.date, today_closed: today.state === 'closed', today_left: today.left, today_total: today.total,
    today_decided: today.decided ?? Math.max(0, (today.total ?? 0) - (today.left ?? 0)),
    threshold: effectiveThreshold,
    current_milestone: currentMilestone,
    next_milestone: nextMilestone,
    days_to_next_milestone: nextMilestone === null ? null : nextMilestone - current,
    milestones: DAY_MILESTONES,
    recent_days: evaluated.slice(-14).map(({ date, state }) => ({ date, state })),
  };
}
