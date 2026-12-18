/**
 * Resumo unificado do painel Hoje (GET /api/today/summary).
 *
 * Só leitura: junta progresso do dia (hábitos e tarefas), sequência com próximo marco,
 * hábitos em atenção nos últimos 7 dias, resumo da semana, foco do dia (com teto de 24 h),
 * finanças do mês (só quando a conta tem o módulo; null com motivo sem dado, nunca R$ 0 inventado)
 * e bem-estar de hoje.
 */
import { fortalezaDay, isDateKey, routineDays, shiftDay, summarizeStreak } from '../../lib/dayStreak.js';
import { isHabitLogDone, isHabitLogSkipped } from '../../lib/habitStreaks.js';
import { isHabitDueOnDate } from '../../lib/weeklyInsights.js';
import { MAX_DAY_SECONDS } from '../../lib/focusLimits.js';
import { mondayOf } from '../../lib/week.js';

function createdDay(stamp) {
  if (!stamp || isDateKey(stamp)) return stamp || null;
  const iso = String(stamp).replace(' ', 'T');
  const date = new Date(/Z$|[+-]\d\d:\d\d$/i.test(iso) ? iso : `${iso}Z`);
  return Number.isFinite(date.getTime()) ? fortalezaDay(date) : null;
}

function isTaskDone(task) {
  return task.status === 'completed' || task.status === 'done';
}

function isTaskOpen(task) {
  return !['completed', 'done', 'cancelled'].includes(task.status);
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

export function buildHabitsAttention({ habits = [], habitLogs = [], today, limit = 5 }) {
  const windowStart = shiftDay(today, -7);
  const yesterday = shiftDay(today, -1);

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

  const leaves = habits.filter((h) => h.status === 'active' && h.kind !== 'compound' && h.tracking_mode !== 'since');
  const items = [];

  for (const habit of leaves) {
    const first = firstLog.get(habit.id);
    const created = createdDay(habit.created_date) || first || today;
    const since = first && first < created ? first : created;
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

    // Hoje entra se já teve decisão (feito ou "Não rolou"), nunca como falha enquanto o dia segue aberto.
    if (today >= since && isHabitDueOnDate(habit, today)) {
      const todayLog = byDate?.get(today);
      if (isHabitLogDone(todayLog)) {
        dueDays += 1;
        doneDays += 1;
      } else if (isHabitLogSkipped(todayLog)) {
        dueDays += 1;
        skippedDays += 1;
      }
    }

    const notDoneDays = missedDays + skippedDays;
    if (dueDays === 0 || notDoneDays === 0) continue;

    items.push({
      id: habit.id,
      title: habit.title,
      category: habit.category || 'pessoal',
      due_days: dueDays,
      done_days: doneDays,
      skipped_days: skippedDays,
      missed_days: missedDays,
      not_done_days: notDoneDays,
      completion_pct: Math.round((doneDays / dueDays) * 100),
      reason: attentionReason(missedDays, skippedDays),
    });
  }

  return items
    .sort((a, b) => (
      b.not_done_days - a.not_done_days
      || b.missed_days - a.missed_days
      || a.completion_pct - b.completion_pct
      || String(a.title || '').localeCompare(String(b.title || ''), 'pt-BR')
    ))
    .slice(0, limit);
}

async function readFinanceMonth({ financeReads, hasFinanceModule, today }) {
  if (!hasFinanceModule) {
    return {
      finance_module_enabled: false,
      finance_month: null,
      finance_month_reason: 'Módulo de finanças não está ativo nesta conta.',
    };
  }
  if (!financeReads) {
    return {
      finance_module_enabled: true,
      finance_month: null,
      finance_month_reason: 'Sem leitura de finanças disponível agora.',
    };
  }

  try {
    const overview = await financeReads.getOverview({ today });
    const month = overview?.month;
    const accounts = Array.isArray(overview?.accounts) ? overview.accounts : [];
    const hasBalanceData = accounts.some((a) => a.is_operational && Boolean(a.available_as_of));
    const hasMonthTransactions = Boolean(
      month?.categories?.some((c) => Number(c.tx_count) > 0)
      || Number(month?.manual_tx_count) > 0
      || Number(month?.total_out) > 0
      || Number(month?.total_in) > 0,
    );
    const zeroIsReal = Boolean(month?.coverage?.zero_is_real);
    const hasOutflowData = hasMonthTransactions || zeroIsReal;

    if (!hasBalanceData && !hasOutflowData) {
      return {
        finance_module_enabled: true,
        finance_month: null,
        finance_month_reason: 'Sem movimentações ou saldo registrado neste mês.',
      };
    }

    return {
      finance_module_enabled: true,
      finance_month_reason: null,
      finance_month: {
        month: month?.month ?? today.slice(0, 7),
        total_out: hasOutflowData ? month.total_out : null,
        total_in: hasOutflowData ? month.total_in : null,
        safe_to_spend: hasBalanceData ? overview.safe_to_spend : null,
        livre: hasBalanceData ? overview.livre : null,
        caixa: hasBalanceData ? overview.caixa : null,
        budget_total: Number(month?.budget_total) > 0 ? month.budget_total : null,
        zero_is_real: zeroIsReal,
        outflow_reason: hasOutflowData ? null : 'Sem extrato ou lançamentos registrados neste mês.',
        balance_reason: hasBalanceData ? null : 'Sem saldo bancário registrado.',
      },
    };
  } catch (error) {
    if (error?.code === 'SQLITE_ERROR') {
      return {
        finance_module_enabled: true,
        finance_month: null,
        finance_month_reason: 'Sem dados financeiros registrados nesta conta.',
      };
    }
    throw error;
  }
}

export function createTodaySummaryService({ storage, financeReads = null, now = () => new Date() }) {
  if (!storage?.tasks || !storage?.habits || !storage?.habitLogs || !storage?.insightsRead || typeof storage.transaction !== 'function') {
    throw new TypeError('todaySummary service requires storage');
  }

  async function summary({ hasFinanceModule = true, threshold } = {}) {
    const today = fortalezaDay(now());
    const weekStart = mondayOf(today);
    const weekEnd = shiftDay(weekStart, 6);

    const snapshot = await storage.transaction(async (tx) => {
      const [tasks, habits, habitLogs, focusDays, wellnessCheck] = await Promise.all([
        tx.tasks.all(),
        tx.habits.list(),
        tx.habitLogs.list({ to: today }),
        tx.insightsRead.focusDays(weekStart, today),
        tx.wellnessChecks ? tx.wellnessChecks.findByDate(today) : tx.insightsRead.wellnessBetween(today, today).then((rows) => rows[0] || null),
      ]);
      return { tasks, habits, habitLogs, focusDays, wellnessCheck };
    });

    const { tasks, habits, habitLogs, focusDays, wellnessCheck } = snapshot;
    const allDays = routineDays({ tasks, habits, habitLogs, today, threshold });
    const streak = summarizeStreak(allDays, threshold === undefined ? undefined : { threshold });
    const todayDay = allDays.at(-1) || {
      date: today, state: 'empty', total: 0, left: 0, decided: 0, openTasks: 0, openHabits: 0, habits_due: 0, habits_done: 0, habits_skipped: 0,
    };

    const doneTasksByDay = new Map();
    let overdueOpen = 0;
    for (const task of tasks) {
      if (task.category === 'ideias') continue;
      const day = typeof task.date === 'string' ? task.date.slice(0, 10) : null;
      if (isTaskDone(task) && day && isDateKey(day)) {
        doneTasksByDay.set(day, (doneTasksByDay.get(day) || 0) + 1);
      } else if (isTaskOpen(task) && day && isDateKey(day) && day < today) {
        overdueOpen += 1;
      }
    }

    const habitsTotal = todayDay.habits_due || 0;
    const habitsDone = todayDay.habits_done || 0;
    const habitsSkipped = todayDay.habits_skipped || 0;
    const habitsDecided = habitsDone + habitsSkipped;

    const tasksTotal = Math.max(0, (todayDay.total || 0) - habitsTotal);
    const tasksDone = Math.min(tasksTotal, doneTasksByDay.get(today) || 0);
    const tasksDecided = Math.max(0, tasksTotal - (todayDay.openTasks || 0));

    const dayTotal = todayDay.total || 0;
    const dayDone = habitsDone + tasksDone;
    const dayDecided = todayDay.decided ?? Math.max(0, dayTotal - (todayDay.left || 0));

    const focusByDate = new Map();
    for (const row of focusDays) {
      const capped = Math.min(MAX_DAY_SECONDS, Math.max(0, Number(row.total_seconds) || 0));
      focusByDate.set(row.date, { seconds: capped, sessions: Number(row.sessions) || 0 });
    }
    const todayFocus = focusByDate.get(today) || { seconds: 0, sessions: 0 };

    const dayByDate = new Map(allDays.map((d) => [d.date, d]));
    const weekDays = [];
    let weekHabitsDue = 0;
    let weekHabitsDone = 0;
    let weekTasksTotal = 0;
    let weekTasksDone = 0;
    let weekFocusMinutes = 0;
    let weekDaysClosed = 0;

    for (let date = weekStart; date <= weekEnd; date = shiftDay(date, 1)) {
      const future = date > today;
      const d = dayByDate.get(date);
      const hDue = future ? 0 : (d?.habits_due || 0);
      const hDone = future ? 0 : (d?.habits_done || 0);
      const hSkip = future ? 0 : (d?.habits_skipped || 0);
      const tTotal = future ? 0 : Math.max(0, (d?.total || 0) - hDue);
      const tDone = future ? 0 : Math.min(tTotal, doneTasksByDay.get(date) || 0);
      const fSec = future ? 0 : (focusByDate.get(date)?.seconds || 0);
      const fMin = Math.round(fSec / 60);
      const state = future ? 'future' : (d?.state || 'empty');

      if (!future) {
        weekHabitsDue += hDue;
        weekHabitsDone += hDone;
        weekTasksTotal += tTotal;
        weekTasksDone += tDone;
        weekFocusMinutes += fMin;
        if (state === 'closed') weekDaysClosed += 1;
      }

      weekDays.push({
        date,
        habits_due: hDue,
        habits_done: hDone,
        habits_skipped: hSkip,
        tasks_total: tTotal,
        tasks_done: tDone,
        focus_minutes: fMin,
        state,
      });
    }

    const check = wellnessCheck || null;
    const wellnessToday = check
      ? {
        date: check.date,
        sleep_hours: check.sleep_hours ?? null,
        sleep_quality: check.sleep_quality ?? null,
        mood: check.mood ?? null,
        productivity: check.productivity ?? null,
        water_ml: check.water_ml ?? null,
        note: check.note ?? '',
      }
      : null;

    const finance = await readFinanceMonth({ financeReads, hasFinanceModule, today });

    return {
      date: today,
      progress: {
        habits: {
          done: habitsDone,
          skipped: habitsSkipped,
          decided: habitsDecided,
          total: habitsTotal,
          pct: habitsTotal > 0 ? Math.round((habitsDone / habitsTotal) * 100) : null,
        },
        tasks: {
          done: tasksDone,
          decided: tasksDecided,
          total: tasksTotal,
          overdue_open: overdueOpen,
          pct: tasksTotal > 0 ? Math.round((tasksDone / tasksTotal) * 100) : null,
        },
        day: {
          done: dayDone,
          decided: dayDecided,
          total: dayTotal,
          left: todayDay.left || 0,
          pct: dayTotal > 0 ? Math.round((dayDone / dayTotal) * 100) : null,
        },
      },
      streak,
      habits_attention: buildHabitsAttention({ habits, habitLogs, today }),
      week: {
        start: weekStart,
        end: weekEnd,
        days: weekDays,
        habits_due: weekHabitsDue,
        habits_done: weekHabitsDone,
        habits_pct: weekHabitsDue > 0 ? Math.round((weekHabitsDone / weekHabitsDue) * 100) : null,
        tasks_total: weekTasksTotal,
        tasks_done: weekTasksDone,
        tasks_pct: weekTasksTotal > 0 ? Math.round((weekTasksDone / weekTasksTotal) * 100) : null,
        focus_minutes: weekFocusMinutes,
        days_closed: weekDaysClosed,
      },
      focus_today: {
        seconds: todayFocus.seconds,
        minutes: Math.round(todayFocus.seconds / 60),
        sessions: todayFocus.sessions,
      },
      ...finance,
      wellness_today: wellnessToday,
    };
  }

  return Object.freeze({ summary });
}
