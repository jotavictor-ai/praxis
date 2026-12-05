import { routineDays, summarizeStreak } from './dayStreak.js';
import { cappedFocusRows } from './focusLimits.js';
import { isHabitLogDone, isHabitLogSkipped } from './habitStreaks.js';
import { mondayOf } from './week.js';
import { isHabitDueOnDate } from './weeklyInsights.js';

export const PRAXIA_QUESTIONS = Object.freeze(['semana', 'habito', 'adiamentos', 'foco']);
const missing = subject => [`Ainda não tenho dado de ${subject}.`];
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function focusAnswer(rows) {
  if (!rows.length) return { focus: null, lines: [missing('foco nesta semana')] };
  const sessions = count(rows.length, 'sessão', 'sessões');
  if (rows.some(row => !Number.isFinite(row.duration_seconds))) {
    return { focus: { sessions: rows.length, minutes: null }, lines: [
      [`Você registrou ${sessions} de foco nesta semana.`], missing('duração do foco'),
    ] };
  }
  const seconds = cappedFocusRows(rows).reduce((sum, row) => sum + row.duration_seconds, 0);
  const minutes = Math.round(seconds / 60);
  const duration = seconds > 0 && !minutes ? 'menos de 1 minuto' : count(minutes, 'minuto', 'minutos');
  return { focus: { sessions: rows.length, minutes }, lines: [[
    `Você registrou ${duration} de foco em ${sessions} nesta semana.`,
    `Nesta semana, foram ${duration} de foco em ${sessions}.`,
  ]] };
}

function habitAnswer({ habits, habitLogs, today }) {
  const active = habits.filter(h => h.status === 'active' && h.kind !== 'compound' && h.tracking_mode !== 'since');
  if (!active.length) return { facts: { date: today, habits: null }, phrasings: [missing('hábitos para hoje')] };
  const logs = new Map(habitLogs.filter(l => l.date === today).map(l => [l.habit_id, l]));
  const due = active.filter(h => isHabitDueOnDate(h, today));
  const done = due.filter(h => isHabitLogDone(logs.get(h.id))).length;
  const open = due.filter(h => !isHabitLogDone(logs.get(h.id)) && !isHabitLogSkipped(logs.get(h.id)));
  const next = open[0]?.title ?? null;
  const lines = [[`Você fez ${done} de ${count(due.length, 'hábito previsto', 'hábitos previstos')} para hoje.`]];
  if (next) lines.push([`Comece por “${next}”, o primeiro que está em aberto na sua lista.`, `“${next}” é o primeiro hábito em aberto na sua lista.`]);
  else lines.push(['Sua lista de hoje está em dia.']);
  return { facts: { date: today, habits: { due: due.length, done, open: open.length, next_title: next } }, phrasings: lines };
}

function taskAnswer({ tasks, today }) {
  const personal = tasks.filter(t => t.category !== 'ideias');
  if (!personal.length) return { facts: { date: today, tasks: null }, phrasings: [missing('tarefas')] };
  const open = personal.filter(t => !['completed', 'done', 'cancelled'].includes(t.status));
  const postponed = open.filter(t => t.day_outcome === 'not_today');
  const overdue = open.filter(t => t.date && t.date < today);
  const next = (postponed[0] || overdue[0])?.title ?? null;
  const n = count(open.length, 'tarefa', 'tarefas');
  const lines = [[`Você tem ${n} em aberto.`, `Sua lista tem ${n} em aberto.`]];
  if (open.length) {
    const late = overdue.length ? count(overdue.length, 'tarefa passou da data.', 'tarefas passaram da data.') : 'Nenhuma passou da data.';
    const later = postponed.length ? `Você adiou ${count(postponed.length, 'tarefa', 'tarefas')} com “Não hoje”.` : 'Nenhuma foi adiada com “Não hoje”.';
    lines.push([late + ' ' + later]);
  }
  if (next) lines.push([`Você pode retomar “${next}”.`, `Que tal retomar “${next}”?`]);
  return { facts: { date: today, tasks: { open: open.length, postponed: postponed.length, overdue: overdue.length, next_title: next } }, phrasings: lines };
}

/** Cada grupo contém somente redações equivalentes do mesmo fato, na mesma posição. */
export function buildPraxiaAnswer(question, snapshot) {
  if (question === 'habito') return habitAnswer(snapshot);
  if (question === 'adiamentos') return taskAnswer(snapshot);
  const { today, focusRows } = snapshot;
  const week_start = mondayOf(today);
  const { focus, lines } = focusAnswer(focusRows);
  const period = { week_start, through: today };
  if (question === 'foco') return { facts: { ...period, focus }, phrasings: lines };

  const days = routineDays(snapshot);
  const week = days.filter(day => day.date >= week_start);
  const due = week.reduce((sum, day) => sum + day.habits_due, 0);
  const done = week.reduce((sum, day) => sum + day.habits_done, 0);
  const streak = days.some(day => day.total > 0) ? summarizeStreak(days).current : null;
  const habits = due ? { due, done } : null;
  return { facts: { ...period, habits, focus, streak_days: streak }, phrasings: [
    habits ? [`Você fez ${done} de ${count(due, 'hábito previsto', 'hábitos previstos')} desde segunda.`,
      `Desde segunda, você completou ${done} de ${due} marcações de hábito previstas.`] : missing('hábitos nesta semana'),
    ...lines,
    streak === null ? missing('sequência do dia') : [`Sua sequência atual é de ${count(streak, 'dia', 'dias')}.`,
      `Você está com ${count(streak, 'dia', 'dias')} de sequência.`],
  ] };
}
