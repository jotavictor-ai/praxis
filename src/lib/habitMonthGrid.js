import { isDateKey, shiftDay } from './apiShared/dayStreak.js';
import { isHabitLogDone, isHabitLogSkipped } from './apiShared/habitStreaks.js';
import { isHabitDueOnDate } from './apiShared/weeklyInsights.js';
import { mondayOf } from './apiShared/week.js';

const MONTH_FORMAT = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const WEEKDAY_INITIALS = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];

function capitalize(text) {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

export function monthKeyOf(dateKey) {
  return String(dateKey || '').slice(0, 7);
}

export function monthRange(monthKey) {
  const [y, m] = String(monthKey).split('-').map(Number);
  const daysCount = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const days = [];
  for (let d = 1; d <= daysCount; d += 1) {
    days.push(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  }
  const label = capitalize(MONTH_FORMAT.format(new Date(Date.UTC(y, m - 1, 15))));
  return {
    monthKey: `${y}-${String(m).padStart(2, '0')}`,
    year: y,
    month: m,
    from: days[0],
    to: days[days.length - 1],
    days,
    label,
  };
}

export function shiftMonth(monthKey, delta) {
  const [y, m] = String(monthKey).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function weekdayInitial(dateKey) {
  const day = new Date(`${dateKey}T12:00:00Z`).getUTCDay();
  return WEEKDAY_INITIALS[day] || '';
}

/** Agrupa os dias do mês em semanas civis (segunda a domingo), preservando ordem exata dos dias. */
export function splitMonthIntoWeeks(days) {
  if (!Array.isArray(days) || !days.length) return [];
  const weeks = [];
  let current = [];
  for (const date of days) {
    const dow = new Date(`${date}T12:00:00Z`).getUTCDay(); // 0=Dom, 1=Seg..6=Sáb
    if (dow === 1 && current.length > 0) {
      weeks.push(current);
      current = [];
    }
    current.push(date);
  }
  if (current.length > 0) weeks.push(current);
  return weeks;
}

export function weekIndexContaining(weeks, dateKey) {
  const idx = weeks.findIndex((week) => week.includes(dateKey));
  return idx >= 0 ? idx : 0;
}

/** Extrai todos os hábitos ativos folha (simples e passos de rotinas compostas), sem contadores since. */
export function flattenGridHabits(habits = []) {
  const rows = [];
  const seen = new Set();
  for (const habit of habits) {
    if (!habit) continue;
    if (habit.kind === 'compound') {
      const children = Array.isArray(habit.children) ? habit.children : [];
      for (const child of children) {
        if (!child || seen.has(child.id)) continue;
        if (child.status && child.status !== 'active') continue;
        if (child.tracking_mode === 'since') continue;
        seen.add(child.id);
        rows.push({ ...child, parent_title: habit.title || null });
      }
      continue;
    }
    if (seen.has(habit.id)) continue;
    if (habit.status && habit.status !== 'active') continue;
    if (habit.tracking_mode === 'since') continue;
    seen.add(habit.id);
    rows.push({ ...habit, parent_title: null });
  }
  return rows;
}

export function habitCellState({ habit, log, date, today }) {
  if (date > today) return 'future';
  if (isHabitLogDone(log)) return 'done';
  if (isHabitLogSkipped(log)) return 'skipped';
  const target = Number(habit?.target_value);
  const val = log?.value != null ? Number(log.value) : null;
  if (Number.isFinite(target) && target > 0 && Number.isFinite(val) && val > 0 && val < target) {
    return 'partial';
  }
  if (habit && !isHabitDueOnDate(habit, date)) return 'off';
  return 'open';
}

function createdDayKey(stamp) {
  if (!stamp) return null;
  const key = String(stamp).slice(0, 10);
  return isDateKey(key) ? key : null;
}

function attentionReason(missedDays, skippedDays) {
  if (missedDays > 0 && skippedDays === 0) {
    return missedDays === 1
      ? 'Faltou registro em 1 dia na última semana'
      : `Faltou registro em ${missedDays} dias na última semana`;
  }
  if (skippedDays > 0 && missedDays === 0) {
    return skippedDays === 1
      ? 'Não rolou 1 vez na última semana'
      : `Não rolou ${skippedDays} vezes na última semana`;
  }
  const missedPart = missedDays === 1 ? '1 sem registro' : `${missedDays} sem registro`;
  const skippedPart = skippedDays === 1 ? '1 como "Não rolou"' : `${skippedDays} como "Não rolou"`;
  return `${missedPart} e ${skippedPart} na última semana`;
}

export function buildMonthSummary({ habits = [], habitLogs = [], today, attentionLimit = 3 }) {
  const leaves = flattenGridHabits(habits);
  const logsByHabit = new Map();
  const firstLog = new Map();
  for (const log of habitLogs) {
    if (!isDateKey(log.date) || log.date > today) continue;
    if (!logsByHabit.has(log.habit_id)) logsByHabit.set(log.habit_id, new Map());
    logsByHabit.get(log.habit_id).set(log.date, log);
    if (!firstLog.has(log.habit_id) || log.date < firstLog.get(log.habit_id)) {
      firstLog.set(log.habit_id, log.date);
    }
  }

  let todayDue = 0;
  let todayDone = 0;
  for (const habit of leaves) {
    if (!isHabitDueOnDate(habit, today)) continue;
    todayDue += 1;
    if (isHabitLogDone(logsByHabit.get(habit.id)?.get(today))) todayDone += 1;
  }

  const weekStart = mondayOf(today);
  let weekDue = 0;
  let weekDone = 0;
  for (let date = weekStart; date <= today; date = shiftDay(date, 1)) {
    for (const habit of leaves) {
      const created = createdDayKey(habit.created_date);
      const first = firstLog.get(habit.id);
      const since = first && created ? (first < created ? first : created) : (created || first || weekStart);
      if (date < since) continue;
      if (!isHabitDueOnDate(habit, date)) continue;
      weekDue += 1;
      if (isHabitLogDone(logsByHabit.get(habit.id)?.get(date))) weekDone += 1;
    }
  }

  const windowStart = shiftDay(today, -7);
  const yesterday = shiftDay(today, -1);
  const attention = [];
  for (const habit of leaves) {
    const created = createdDayKey(habit.created_date);
    const first = firstLog.get(habit.id);
    const since = first && created ? (first < created ? first : created) : (created || first || today);
    const byDate = logsByHabit.get(habit.id);
    let dueDays = 0;
    let doneDays = 0;
    let skippedDays = 0;
    let missedDays = 0;
    for (let date = windowStart; date <= yesterday; date = shiftDay(date, 1)) {
      if (date < since) continue;
      if (!isHabitDueOnDate(habit, date)) continue;
      dueDays += 1;
      const log = byDate?.get(date);
      if (isHabitLogDone(log)) doneDays += 1;
      else if (isHabitLogSkipped(log)) skippedDays += 1;
      else missedDays += 1;
    }
    if (today >= since && isHabitDueOnDate(habit, today)) {
      const todayLog = byDate?.get(today);
      if (isHabitLogDone(todayLog)) { dueDays += 1; doneDays += 1; }
      else if (isHabitLogSkipped(todayLog)) { dueDays += 1; skippedDays += 1; }
    }
    const notDoneDays = missedDays + skippedDays;
    if (dueDays === 0 || notDoneDays === 0) continue;
    attention.push({
      id: habit.id,
      title: habit.title,
      due_days: dueDays,
      done_days: doneDays,
      skipped_days: skippedDays,
      missed_days: missedDays,
      not_done_days: notDoneDays,
      completion_pct: Math.round((doneDays / dueDays) * 100),
      reason: attentionReason(missedDays, skippedDays),
    });
  }

  attention.sort((a, b) => (
    b.not_done_days - a.not_done_days
    || b.missed_days - a.missed_days
    || a.completion_pct - b.completion_pct
    || String(a.title || '').localeCompare(String(b.title || ''), 'pt-BR')
  ));

  return {
    todayDone,
    todayDue,
    weekDone,
    weekDue,
    weekPct: weekDue > 0 ? Math.round((weekDone / weekDue) * 100) : null,
    attention: attention.slice(0, attentionLimit),
  };
}
