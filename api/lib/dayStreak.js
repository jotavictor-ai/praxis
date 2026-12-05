import { isHabitLogDone, isHabitLogSkipped } from './habitStreaks.js';
import { isHabitDueOnDate } from './weeklyInsights.js';

export const DAY_MILESTONES = Object.freeze([3, 7, 14, 30, 60, 100, 180, 365]);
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
export function routineDays({ tasks = [], habits = [], habitLogs = [], today, from }) {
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
    let due = 0, done = 0, open = 0;
    for (const { habit, since, logsByDay } of leaves) {
      if (date < since) continue;
      const log = logsByDay?.get(date);
      if (habit.status === 'active' ? !isHabitDueOnDate(habit, date) : !log || date === today) continue;
      due++;
      if (isHabitLogDone(log)) done++;
      else if (!isHabitLogSkipped(log)) open++;
    }
    const total = (tasksToday?.due || 0) + due;
    const left = (tasksToday?.open || 0) + open;
    days.push({ date, state: total === 0 ? 'empty' : left ? 'open' : 'closed', total, left,
      openTasks: tasksToday?.open || 0, openHabits: open, habits_due: due, habits_done: done });
  }
  return days;
}

export function summarizeStreak(days) {
  const today = days.at(-1);
  let current = 0, best = 0;
  for (const day of days) {
    if (day.state === 'closed') {
      current++;
      best = Math.max(best, current);
    } else if (day.state === 'open' && day !== today) {
      current = 0;
    }
  }
  return {
    current, best, date: today.date, today_closed: today.state === 'closed', today_left: today.left, today_total: today.total,
    next_milestone: DAY_MILESTONES.find(days => days > current) ?? null, milestones: DAY_MILESTONES,
    recent_days: days.slice(-14).map(({ date, state }) => ({ date, state })),
  };
}
