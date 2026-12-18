/**
 * Regras puras dos cards do painel Hoje (Unidade 5):
 * bolinhas da semana por rotina, visibilidade/honestidade de finanças,
 * spans da grade sem card órfão e resumos de bem-estar e foco.
 * Sem React e sem alias "@" para rodar direto em node --test.
 */
import { getHabitDayOutcome, isHabitDueOnDate } from './habits.js';
import { weekRange } from './taskLenses.js';
import { shiftDay } from './apiShared/dayStreak.js';
import { MAX_DAY_SECONDS } from './apiShared/focusLimits.js';
import { formatMinutesShort } from './todayGlance.js';

const WEEKDAY_INITIAL = ['S', 'T', 'Q', 'Q', 'S', 'S', 'D'];
const WEEKDAY_FULL = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];
const MOOD_LABELS = ['Pesado', 'Baixo', 'Estável', 'Bem', 'Ótimo'];
const MAX_DAY_MINUTES = Math.floor(MAX_DAY_SECONDS / 60);
const DECIMAL_PT = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });

/**
 * Monta as 7 bolinhas da semana (segunda a domingo) para uma rotina ou grupo de hábitos.
 */
export function buildRoutineWeekDots({ habits = [], habitLogs = [], today }) {
  const { start } = weekRange(today);
  const leaves = (Array.isArray(habits) ? habits : []).filter(
    (h) => h && h.kind !== 'compound' && h.tracking_mode !== 'since',
  );

  const byHabitAndDate = new Map();
  for (const log of Array.isArray(habitLogs) ? habitLogs : []) {
    if (!log?.habit_id || !log?.date) continue;
    byHabitAndDate.set(`${log.habit_id}:${String(log.date).slice(0, 10)}`, log);
  }

  return Array.from({ length: 7 }, (_, index) => {
    const date = shiftDay(start, index);
    const isToday = date === today;
    const isFuture = date > today;

    if (isFuture) {
      return {
        date,
        weekdayInitial: WEEKDAY_INITIAL[index],
        weekdayName: WEEKDAY_FULL[index],
        state: 'future',
        done: 0,
        skipped: 0,
        due: 0,
        isToday: false,
        isFuture: true,
      };
    }

    const dueHabits = leaves.filter((h) => isHabitDueOnDate(h, date));
    const due = dueHabits.length;
    if (due === 0) {
      return {
        date,
        weekdayInitial: WEEKDAY_INITIAL[index],
        weekdayName: WEEKDAY_FULL[index],
        state: 'rest',
        done: 0,
        skipped: 0,
        due: 0,
        isToday,
        isFuture: false,
      };
    }

    let done = 0;
    let skipped = 0;
    for (const habit of dueHabits) {
      const outcome = getHabitDayOutcome(byHabitAndDate.get(`${habit.id}:${date}`) || null);
      if (outcome === 'done') done += 1;
      else if (outcome === 'skipped') skipped += 1;
    }

    let state = 'open';
    if (done >= due) state = 'done';
    else if (done + skipped >= due) state = 'decided';
    else if (done > 0 || skipped > 0) state = 'partial';
    else state = isToday ? 'open' : 'missed';

    return {
      date,
      weekdayInitial: WEEKDAY_INITIAL[index],
      weekdayName: WEEKDAY_FULL[index],
      state,
      done,
      skipped,
      due,
      isToday,
      isFuture: false,
    };
  });
}

/**
 * Resolve o estado do card Finanças do mês sem nunca inventar R$ 0.
 * Se a conta não tem o módulo ativo (local ou servidor), devolve visible=false.
 */
export function resolveFinanceCardModel({
  financeEnabled = true,
  summary = null,
  overview = null,
  loading = false,
  error = false,
} = {}) {
  if (!financeEnabled || summary?.finance_module_enabled === false) {
    return { visible: false };
  }
  if (loading && !summary && !overview) {
    return { visible: true, status: 'loading', label: 'Finanças do mês', amount: null, valueText: null, reason: null, actionKind: 'open' };
  }
  if (error && !summary?.finance_month && !overview) {
    return { visible: true, status: 'error', label: 'Finanças do mês', amount: null, valueText: null, reason: 'Não deu para carregar finanças agora.', actionKind: 'retry' };
  }

  const month = summary?.finance_month || null;
  if (month) {
    if (month.safe_to_spend != null && Number.isFinite(Number(month.safe_to_spend))) {
      const hasOut = month.total_out != null && Number.isFinite(Number(month.total_out));
      const hasCaixa = month.caixa != null && Number.isFinite(Number(month.caixa));
      return {
        visible: true,
        status: 'ready',
        label: 'Pode gastar',
        amount: Number(month.safe_to_spend),
        secondaryAmount: hasOut ? Number(month.total_out) : hasCaixa ? Number(month.caixa) : null,
        secondaryPrefix: hasOut ? 'Gasto no mês' : hasCaixa ? 'Em caixa' : null,
        reason: null,
        actionKind: 'spend',
      };
    }
    if (month.total_out != null && Number.isFinite(Number(month.total_out))) {
      return {
        visible: true,
        status: 'ready',
        label: 'Gasto no mês',
        amount: Number(month.total_out),
        secondaryAmount: null,
        secondaryPrefix: null,
        reason: month.balance_reason || null,
        actionKind: 'spend',
      };
    }
    if (month.caixa != null && Number.isFinite(Number(month.caixa))) {
      return {
        visible: true,
        status: 'ready',
        label: 'Caixa do mês',
        amount: Number(month.caixa),
        secondaryAmount: null,
        secondaryPrefix: null,
        reason: null,
        actionKind: 'spend',
      };
    }
  }

  // Fallback honesto só quando overview já tem saldo real registrado.
  const hasOperationalBalance = Array.isArray(overview?.accounts)
    && overview.accounts.some((a) => a.is_operational && Boolean(a.available_as_of));
  if (hasOperationalBalance && overview?.safe_to_spend != null && Number.isFinite(Number(overview.safe_to_spend))) {
    return {
      visible: true,
      status: 'ready',
      label: 'Pode gastar',
      amount: Number(overview.safe_to_spend),
      secondaryAmount: null,
      secondaryPrefix: null,
      reason: null,
      actionKind: 'spend',
    };
  }

  return {
    visible: true,
    status: 'empty',
    label: 'Finanças do mês',
    amount: null,
    valueText: 'Sem dado',
    reason: summary?.finance_month_reason || 'Sem movimentações ou saldo registrado neste mês.',
    actionKind: overview ? 'spend' : 'open',
  };
}

/**
 * Classes de span para a grade de pulso (lg:grid-cols-4 / sm:grid-cols-2),
 * garantindo que nenhuma linha fique com card órfão.
 */
export function resolvePulseGridSpans({ showFinance = true } = {}) {
  if (showFinance) {
    return {
      finance: 'sm:col-span-2 lg:col-span-2',
      wellness: 'sm:col-span-1 lg:col-span-1',
      focus: 'sm:col-span-1 lg:col-span-1',
    };
  }
  return {
    finance: null,
    wellness: 'sm:col-span-1 lg:col-span-2',
    focus: 'sm:col-span-1 lg:col-span-2',
  };
}

/** Resumo curto de bem-estar para o card do painel Hoje. */
export function formatWellnessCardSummary(check) {
  if (!check) {
    return {
      done: false,
      headline: 'Check-in em aberto',
      detail: 'Registre humor, sono e energia de hoje.',
    };
  }
  const moodIndex = Math.max(1, Math.min(5, Math.round(Number(check.mood) || 3))) - 1;
  const headline = check.mood != null ? MOOD_LABELS[moodIndex] : 'Registrado';
  const parts = [];
  if (check.productivity != null) parts.push(`energia ${check.productivity}/5`);
  if (check.sleep_hours != null) parts.push(`${DECIMAL_PT.format(Number(check.sleep_hours))} h de sono`);
  if (check.water_ml != null) parts.push(`${DECIMAL_PT.format(Number(check.water_ml) / 1000)} L de água`);
  return {
    done: true,
    headline,
    detail: parts.length ? parts.join(' · ') : 'Check-in de hoje registrado.',
  };
}

/** Resumo curto de foco do dia (sempre limitado ao teto de 24 h). */
export function formatFocusCardSummary({ minutes = 0, sessions = 0, weekMinutes = null } = {}) {
  const capped = Math.max(0, Math.min(MAX_DAY_MINUTES, Math.round(Number(minutes) || 0)));
  const count = Math.max(0, Math.round(Number(sessions) || 0));
  const week = weekMinutes != null && Number.isFinite(Number(weekMinutes))
    ? Math.max(0, Math.round(Number(weekMinutes)))
    : null;

  const valueText = formatMinutesShort(capped);
  if (capped === 0 && count === 0) {
    return {
      minutes: 0,
      valueText,
      detail: week && week > 0
        ? `${formatMinutesShort(week)} na semana`
        : 'Nenhuma sessão iniciada hoje.',
    };
  }
  const parts = [];
  if (count > 0) parts.push(count === 1 ? '1 sessão hoje' : `${count} sessões hoje`);
  if (week && week > 0) parts.push(`${formatMinutesShort(week)} na semana`);
  return {
    minutes: capped,
    valueText,
    detail: parts.join(' · ') || 'Tempo focado hoje.',
  };
}
