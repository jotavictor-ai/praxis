/**
 * Respostas locais da PraxIA (FROZEN Fase 5, 2.1 e princípio 4): o servidor responde com os dados da própria
 * conta, sem modelo e sem cota. Nada de SQL novo: usa as leituras do MCP (api/lib/mcp/tools/reads.js), as
 * respostas do /ask (insights.ask → praxiaAnswers.js), os serviços de hábitos/agenda e o retrato financeiro.
 * Roda no escopo de dados de quem pediu (a rota já está dentro do tenant.runAs do middleware).
 * Sem dado → mensagem clara dizendo que ainda não há registros e sugerindo o primeiro passo, nunca erro falso.
 */
import { READ_TOOLS_IMPL } from './mcp/tools/reads.js';
import { isHabitLogDone } from './habitStreaks.js';
import { mondayOf } from './week.js';
import { isHabitDueOnDate } from './weeklyInsights.js';

const CLOSED = new Set(['completed', 'done', 'cancelled']);
const missing = (subject) => `Ainda não tenho dado de ${subject}.`;
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const brl = (value) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
const dayMonth = (ymd) => (typeof ymd === 'string' && /^\d{4}-\d{2}-\d{2}/.test(ymd) ? `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}` : null);
const quote = (title) => `“${String(title ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)}”`;

export class LocalReadError extends Error {
  constructor(domain, userMessage, cause = null) {
    super(cause?.message || userMessage);
    this.name = 'LocalReadError';
    this.domain = domain;
    this.userMessage = userMessage;
    if (cause) this.cause = cause;
  }
}

const READ_ERROR_BY_INTENT = Object.freeze({
  hoje: 'Não consegui ler suas tarefas agora. Tente de novo.',
  atrasadas: 'Não consegui ler suas tarefas agora. Tente de novo.',
  adiando: 'Não consegui ler suas tarefas agora. Tente de novo.',
  habitos: 'Não consegui ler seus hábitos agora. Tente de novo.',
  habitos_semana: 'Não consegui ler seus hábitos agora. Tente de novo.',
  agenda: 'Não consegui ler sua agenda agora. Tente de novo.',
  foco: 'Não consegui ler seu foco agora. Tente de novo.',
  metas: 'Não consegui ler suas metas agora. Tente de novo.',
  contas: 'Não consegui ler suas finanças agora. Tente de novo.',
  gastar: 'Não consegui ler suas finanças agora. Tente de novo.',
  semana: 'Não consegui ler seu resumo da semana agora. Tente de novo.',
});

export function localReadErrorMessage(intent) {
  return READ_ERROR_BY_INTENT[intent] || 'Não consegui ler seus dados agora. Tente de novo.';
}

function joinPt(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} e ${items.at(-1)}`;
}

function addDays(ymd, days) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days, 12)).toISOString().slice(0, 10);
}

function datesBetween(startYmd, endYmd) {
  const days = [];
  let cursor = startYmd;
  for (let i = 0; i < 14 && cursor <= endYmd; i += 1) {
    days.push(cursor);
    cursor = addDays(cursor, 1);
  }
  return days;
}

function eventClock(event) {
  if (event?.all_day) return 'dia todo';
  const raw = String(event?.start || '');
  const match = raw.match(/T(\d{2}:\d{2})/);
  return match ? match[1] : null;
}

function formatCalendarEvent(event) {
  const clock = eventClock(event);
  return `${quote(event?.title || 'Compromisso')}${clock ? ` (${clock})` : ''}`;
}

async function readCalendarEvents(ctx) {
  if (typeof ctx?.readCalendarToday !== 'function') return null;
  try {
    const raw = await ctx.readCalendarToday({ today: ctx.today });
    return Array.isArray(raw) ? raw : [];
  } catch (err) {
    throw new LocalReadError('calendar', 'Não consegui ler sua agenda agora. Tente de novo.', err);
  }
}

async function todaySummary({ services, today }) {
  try {
    return await READ_TOOLS_IMPL['praxis.today.summary'].handler({ date: today }, { services, now: () => Date.now() });
  } catch (err) {
    throw new LocalReadError('tasks', 'Não consegui ler suas tarefas agora. Tente de novo.', err);
  }
}

function flattenActiveSimpleHabits(habitTree) {
  const list = [];
  for (const habit of habitTree || []) {
    if (habit.kind === 'compound') {
      for (const step of habit.children || []) {
        if (step.status === 'active' && step.tracking_mode !== 'since') {
          list.push(step);
        }
      }
      continue;
    }
    if (habit.status === 'active' && habit.tracking_mode !== 'since') {
      list.push(habit);
    }
  }
  return list;
}

function unwrapEnvelope(result) {
  if (result && typeof result === 'object' && 'status' in result && 'body' in result) {
    if (result.status >= 400) {
      throw new Error(result.body?.error || 'Falha ao consultar serviço.');
    }
    return result.body;
  }
  return result;
}

async function readWeeklyHabitsSummary({ services, today }) {
  const weekStart = mondayOf(today);
  const weekDays = datesBetween(weekStart, today);
  let habitsEnvelope;
  let logs;
  try {
    [habitsEnvelope, logs] = await Promise.all([
      services.habits.list({ status: 'active', date: today }),
      services.habitLogs.list({ from: weekStart, to: today }),
    ]);
  } catch (err) {
    throw new LocalReadError('habits', 'Não consegui ler seus hábitos agora. Tente de novo.', err);
  }

  const active = flattenActiveSimpleHabits(unwrapEnvelope(habitsEnvelope));
  const doneByHabit = new Map();
  for (const log of Array.isArray(logs) ? logs : []) {
    if (!isHabitLogDone(log)) continue;
    const key = String(log.habit_id);
    if (!doneByHabit.has(key)) doneByHabit.set(key, new Set());
    doneByHabit.get(key).add(String(log.date).slice(0, 10));
  }

  let totalDue = 0;
  let totalDone = 0;
  const items = [];
  for (const habit of active) {
    const createdDay = typeof habit.created_date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(habit.created_date)
      ? habit.created_date.slice(0, 10)
      : weekStart;
    const dueDays = weekDays.filter((day) => day >= createdDay && isHabitDueOnDate(habit, day));
    const dueCount = dueDays.length;
    const doneSet = doneByHabit.get(String(habit.id)) || new Set();
    const doneCount = dueDays.filter((day) => doneSet.has(day)).length;
    totalDue += dueCount;
    totalDone += doneCount;
    items.push({
      title: String(habit.title || '').trim(),
      done: doneCount,
      due: dueCount,
    });
  }

  return {
    week_start: weekStart,
    through: today,
    total_due: totalDue,
    total_done: totalDone,
    items,
  };
}

async function hoje(ctx) {
  const summary = await todaySummary(ctx);
  const rawCalendar = await readCalendarEvents(ctx);
  const todays = summary.tasks.today;
  const open = todays.filter((task) => !CLOSED.has(task.status));
  const overdue = summary.tasks.overdue;
  const habits = summary.pending_habits;
  const todayTaskIds = new Set(todays.map((t) => String(t.id)));
  const events = Array.isArray(rawCalendar)
    ? rawCalendar.filter((ev) => !ev?.task_id || !todayTaskIds.has(String(ev.task_id)))
    : null;

  const facts = {
    date: ctx.today,
    tasks_today: todays.length,
    tasks_open_today: open.length,
    overdue: overdue.length,
    habits_pending: habits.length,
    ...(events !== null ? { calendar_events: events.length } : {}),
  };

  const hasEvents = Array.isArray(events) && events.length > 0;
  if (!todays.length && !overdue.length && !habits.length && !hasEvents) {
    return {
      reply: 'Nada marcado para hoje. Você ainda não tem tarefas, hábitos nem compromissos na agenda para hoje. Peça para eu anotar sua primeira tarefa ou crie um hábito na aba Hábitos.',
      facts,
    };
  }

  const parts = [];
  if (!todays.length) {
    parts.push('Nada marcado para hoje.');
  } else {
    const done = todays.length - open.length;
    const head = `Hoje você tem ${count(todays.length, 'tarefa', 'tarefas')}${done ? ` (${count(done, 'concluída', 'concluídas')})` : ''}`;
    parts.push(open.length ? `${head}: ${joinPt(open.slice(0, 3).map((task) => quote(task.title)))}${open.length > 3 ? ' e outras' : ''}.` : `${head}, todas feitas.`);
  }
  if (overdue.length) parts.push(`Tem ${count(overdue.length, 'atrasada', 'atrasadas')}: ${joinPt(overdue.slice(0, 3).map((task) => quote(task.title)))}.`);
  if (habits.length) parts.push(`${habits.length === 1 ? 'Falta' : 'Faltam'} ${count(habits.length, 'hábito', 'hábitos')}: ${joinPt(habits.slice(0, 3).map((h) => quote(h.title)))}.`);
  if (hasEvents) {
    parts.push(`Na sua agenda de hoje tem ${count(events.length, 'compromisso', 'compromissos')}: ${joinPt(events.slice(0, 4).map(formatCalendarEvent))}${events.length > 4 ? ' e outros' : ''}.`);
  }
  return { reply: parts.join(' '), facts };
}

async function atrasadas(ctx) {
  const summary = await todaySummary(ctx);
  const overdue = summary.tasks.overdue;
  const facts = { date: ctx.today, overdue: overdue.length };
  if (!overdue.length) {
    let hasAnyTask = summary.tasks.today.length > 0;
    if (!hasAnyTask) {
      try {
        const sample = await ctx.services.tasks.list({ limit: 5 });
        hasAnyTask = Array.isArray(sample) && sample.some((t) => t.category !== 'ideias');
      } catch (err) {
        throw new LocalReadError('tasks', 'Não consegui ler suas tarefas agora. Tente de novo.', err);
      }
    }
    const reply = hasAnyTask
      ? 'Nenhuma tarefa atrasada.'
      : 'Nenhuma tarefa atrasada. Você ainda não tem tarefas cadastradas; comece criando uma na aba Tarefas ou peça para eu anotar aqui.';
    return { reply, facts };
  }
  const items = overdue.slice(0, 5).map((task) => `${quote(task.title)}${dayMonth(task.date) ? ` (${dayMonth(task.date)})` : ''}`);
  return { reply: `Você tem ${count(overdue.length, 'tarefa atrasada', 'tarefas atrasadas')}: ${joinPt(items)}${overdue.length > 5 ? ' e outras' : ''}.`, facts };
}

async function habitosSemana(ctx) {
  const weekly = await readWeeklyHabitsSummary(ctx);
  const period = { week_start: weekly.week_start, through: weekly.through };
  if (!weekly.items.length || weekly.total_due === 0) {
    return {
      reply: 'Você ainda não cadastrou hábitos. Crie seu primeiro hábito na aba Hábitos para acompanhar sua semana.',
      facts: { ...period, habits: null },
    };
  }
  const listed = weekly.items.slice(0, 5).map((item) => `${quote(item.title)} (${item.done} de ${item.due})`);
  const reply = `Nesta semana, você completou ${weekly.total_done} de ${count(weekly.total_due, 'marcação prevista', 'marcações previstas')} nos seus hábitos: ${joinPt(listed)}${weekly.items.length > 5 ? ' e outros' : ''}.`;
  return {
    reply,
    facts: { ...period, habits: { due: weekly.total_due, done: weekly.total_done } },
  };
}

async function agenda(ctx) {
  const events = (await readCalendarEvents(ctx)) ?? [];
  const facts = { date: ctx.today, calendar_events: events.length };
  if (!events.length) {
    return {
      reply: 'Você ainda não tem compromissos na agenda de hoje. Conecte sua agenda ou crie uma tarefa com horário para acompanhar por aqui.',
      facts,
    };
  }
  const listed = events.slice(0, 5).map(formatCalendarEvent);
  return {
    reply: `Na sua agenda de hoje você tem ${count(events.length, 'compromisso', 'compromissos')}: ${joinPt(listed)}${events.length > 5 ? ' e outros' : ''}.`,
    facts,
  };
}

async function foco(ctx) {
  let result;
  try {
    result = await ctx.insights.ask('foco', ctx.today);
  } catch (err) {
    throw new LocalReadError('focus', 'Não consegui ler seu foco agora. Tente de novo.', err);
  }
  const { facts, phrasings } = result;
  if (!facts?.focus) {
    return {
      reply: 'Ainda não tenho dado de foco nesta semana. Inicie uma sessão no Modo Foco para acompanhar seu tempo.',
      facts,
    };
  }
  return { reply: phrasings.map(([first]) => first).join(' '), facts };
}

/** Mesmas frases do /ask (a primeira redação de cada grupo). */
function fromAsk(question, domain) {
  return async ({ insights, today }) => {
    try {
      const { facts, phrasings } = await insights.ask(question, today);
      return { reply: phrasings.map(([first]) => first).join(' '), facts };
    } catch (err) {
      throw new LocalReadError(domain, localReadErrorMessage(domain), err);
    }
  };
}

async function metas({ services, today }) {
  let items;
  try {
    ({ items } = await READ_TOOLS_IMPL['praxis.goals.list'].handler({}, { services, now: () => Date.now() }));
  } catch (err) {
    throw new LocalReadError('metas', 'Não consegui ler suas metas agora. Tente de novo.', err);
  }
  const active = items.filter((goal) => goal.status === 'active');
  if (!active.length) return { reply: missing('metas'), facts: { date: today, goals: null } };
  const described = active.slice(0, 3).map((goal) => {
    const details = [`${goal.manual_progress}%`];
    if (goal.deadline) details.push(`prazo ${dayMonth(goal.deadline)}/${goal.deadline.slice(0, 4)}`);
    return `${quote(goal.title)} (${details.join(', ')})`;
  });
  return {
    reply: `Você tem ${count(active.length, 'meta ativa', 'metas ativas')}: ${joinPt(described)}${active.length > 3 ? ' e outras' : ''}.`,
    facts: { date: today, goals: active.length },
  };
}

async function financeOverview({ services, today }) {
  try {
    const raw = await services.financeReads.getOverview({ today });
    return raw && Array.isArray(raw.accounts) && raw.accounts.length ? raw : null;
  } catch (err) {
    throw new LocalReadError('financas', 'Não consegui ler suas finanças agora. Tente de novo.', err);
  }
}

async function gastar(ctx) {
  const raw = await financeOverview(ctx);
  const safe = Number(raw?.safe_to_spend);
  if (!raw || !Number.isFinite(safe)) return { reply: missing('finanças'), facts: { date: ctx.today, finance: null } };
  const until = dayMonth(raw.next_salary_date);
  const asOf = dayMonth(typeof raw.bank_data_as_of === 'string' ? raw.bank_data_as_of.slice(0, 10) : null);
  const reply = `Dá para gastar ${brl(safe)}${until ? ` até o salário (${until})` : ''}.${asOf ? ` Dados do banco de ${asOf}.` : ''}`;
  return { reply, facts: { date: ctx.today, safe_to_spend: safe, next_salary_date: raw.next_salary_date ?? null } };
}

async function contas(ctx) {
  const raw = await financeOverview(ctx);
  if (!raw) return { reply: missing('finanças'), facts: { date: ctx.today, finance: null } };
  const limit = addDays(ctx.today, 7);
  const due = (Array.isArray(raw.commitments_until_salary) ? raw.commitments_until_salary : [])
    .filter((item) => typeof item.due_date === 'string' && item.due_date >= ctx.today && item.due_date <= limit)
    .sort((a, b) => a.due_date.localeCompare(b.due_date));
  const total = due.reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const facts = { date: ctx.today, bills_7d: due.length, total_7d: Math.round(total * 100) / 100 };
  if (!due.length) return { reply: 'Nenhuma conta vence nos próximos 7 dias.', facts };
  const items = due.slice(0, 5).map((item) => `${String(item.name ?? '').trim().slice(0, 60)} (${brl(Number(item.amount || 0))}, ${dayMonth(item.due_date)})`);
  return { reply: `Vencem nos próximos 7 dias: ${joinPt(items)}${due.length > 5 ? ' e outras' : ''}.`, facts };
}

/**
 * Monta um retrato compacto e rotulado dos dados reais da conta para enviar no contexto do modelo.
 * Cada domínio falha de forma independente (nunca derruba a conversa inteira); lista vazia significa
 * leitura OK sem registros.
 */
export async function buildAccountContextSnapshot({ services, insights, readCalendarToday = null, today }) {
  const snapshot = {
    tipo: 'dados_reais_da_conta',
    data: today,
    tarefas_hoje: [],
    tarefas_atrasadas: [],
    habitos_semana: null,
    agenda_hoje: [],
    foco_semana: null,
  };

  try {
    const summary = await READ_TOOLS_IMPL['praxis.today.summary'].handler({ date: today }, { services, now: () => Date.now() });
    snapshot.tarefas_hoje = summary.tasks.today.slice(0, 10).map((t) => ({
      titulo: String(t.title || '').slice(0, 90),
      status: t.status,
      ...(t.time ? { hora: t.time } : {}),
    }));
    snapshot.tarefas_atrasadas = summary.tasks.overdue.slice(0, 10).map((t) => ({
      titulo: String(t.title || '').slice(0, 90),
      data: t.date || null,
    }));
  } catch {
    snapshot.tarefas_hoje = { erro: 'falha_leitura' };
    snapshot.tarefas_atrasadas = { erro: 'falha_leitura' };
  }

  try {
    const weekly = await readWeeklyHabitsSummary({ services, today });
    snapshot.habitos_semana = {
      inicio_semana: weekly.week_start,
      concluidas: weekly.total_done,
      previstas: weekly.total_due,
      habitos: weekly.items.slice(0, 10).map((h) => ({
        titulo: h.title.slice(0, 80),
        feitas: h.done,
        previstas: h.due,
      })),
    };
  } catch {
    snapshot.habitos_semana = { erro: 'falha_leitura' };
  }

  if (typeof readCalendarToday === 'function') {
    try {
      const events = await readCalendarToday({ today });
      snapshot.agenda_hoje = (Array.isArray(events) ? events : []).slice(0, 10).map((ev) => ({
        titulo: String(ev?.title || '').slice(0, 90),
        ...(eventClock(ev) ? { hora: eventClock(ev) } : {}),
      }));
    } catch {
      snapshot.agenda_hoje = { erro: 'falha_leitura' };
    }
  }

  try {
    const focusRes = await insights.ask('foco', today);
    snapshot.foco_semana = focusRes?.facts?.focus || null;
  } catch {
    snapshot.foco_semana = { erro: 'falha_leitura' };
  }

  return snapshot;
}

const ANSWERS = Object.freeze({
  hoje,
  atrasadas,
  habitos_semana: habitosSemana,
  habitos: fromAsk('habito', 'habitos'),
  agenda,
  semana: fromAsk('semana', 'semana'),
  foco,
  adiando: fromAsk('adiamentos', 'adiando'),
  contas,
  gastar,
  metas,
});

/** @returns {Promise<{ reply: string, facts: object }>} */
export async function answerLocal(intent, ctx) {
  const answer = Object.hasOwn(ANSWERS, intent) ? ANSWERS[intent] : null;
  if (!answer) throw new Error(`intenção local desconhecida: ${intent}`);
  return answer(ctx);
}
