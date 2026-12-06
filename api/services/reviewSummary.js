import { fortalezaDay, isDateKey, shiftDay } from '../lib/dayStreak.js';
import { cappedFocusRows } from '../lib/focusLimits.js';
import { isHabitLogDone, isHabitLogSkipped } from '../lib/habitStreaks.js';
import { reviewRange } from '../lib/week.js';
import { portfolioRead } from '../lib/crmFreshness.js';
import { OPEN_STATUSES } from './business/money.js';
import { STAGES } from '../lib/contentVocabulary.js';

function inRange(day, range) {
  return day >= range.start && day <= range.end;
}

// Datas civis já pertencem a Fortaleza. datetime('now') do SQLite guarda UTC sem o sufixo.
function civilDay(value) {
  if (!value || isDateKey(value)) return value || null;
  const iso = value.replace(' ', 'T');
  const stamp = Date.parse(/(?:Z|[+-]\d\d:\d\d)$/i.test(iso) ? iso : iso + 'Z');
  return Number.isFinite(stamp) ? fortalezaDay(stamp) : null;
}

async function habits(storage, { previous, current }) {
  const [habits, logs] = await Promise.all([
    storage.reviewFacts.rows('habits'), storage.insightsRead.habitLogs(previous.start, current.end),
  ]);
  const leaves = new Set(habits.filter(h => h.kind !== 'compound' && h.tracking_mode !== 'since').map(h => h.id));
  return range => {
    const recorded = logs.filter(log => leaves.has(log.habit_id) && inRange(log.date, range));
    if (!recorded.length) return null;
    return {
      done: recorded.filter(isHabitLogDone).length, skipped: recorded.filter(isHabitLogSkipped).length,
      tracked: new Set(recorded.map(log => log.habit_id)).size,
    };
  };
}

async function tasks(storage, { today }) {
  const rows = await storage.reviewFacts.rows('tasks');
  return range => {
    let completed = 0, deferred = 0, overdue = 0;
    let hasData = false, hasUnclassifiedDecision = false;
    for (const task of rows) {
      if (task.category === 'ideias') continue;
      const done = task.status === 'completed' || task.status === 'done';
      // A data de conclusão vem primeiro. Registros antigos podem ter só o carimbo ou o dia marcado.
      const finished = done && inRange(task.completed_date || civilDay(task.completed_at) || task.date, range);
      const scheduled = !done && task.status !== 'cancelled' && inRange(task.date, range);
      const postponed = task.day_outcome === 'not_today' && inRange(task.day_outcome_date, range);
      // O histórico conserva datas de “Não hoje” e de “Não rolou” sem guardar o tipo.
      const earlierDecision = task.previous_decision_dates?.split(',').some(day => inRange(day, range));
      if (finished) completed++;
      if (postponed) deferred++;
      else if (earlierDecision) hasUnclassifiedDecision = true;
      if (scheduled && task.date < today) overdue++;
      if (finished || postponed || earlierDecision || scheduled) hasData = true;
    }
    if (!hasData) return null;
    if (hasUnclassifiedDecision) {
      return { completed, deferred: null, overdue, deferred_reason: 'Há decisões antigas que podem ser adiamentos ou registros de “Não rolou”.' };
    }
    return { completed, deferred, overdue };
  };
}

async function focus(storage, { previous, current }) {
  const rows = cappedFocusRows(await storage.insightsRead.focusDurations(previous.start, current.end));
  return range => {
    const records = rows.filter(row => inRange(row.date, range));
    const sessions = records.length;
    if (!sessions) return null;
    if (records.some(row => row.duration_seconds === null)) {
      return { sessions, seconds: null, minutes: null, duration_reason: 'Há sessão sem duração registrada neste período.' };
    }
    const seconds = records.reduce((total, row) => total + row.duration_seconds, 0);
    return { sessions, seconds, minutes: Math.round(seconds / 60) };
  };
}

const sources = {
  habits: { read: habits, empty: 'Nenhum hábito registrado neste período.' },
  focus: { read: focus, empty: 'Nenhuma sessão de foco neste período.' },
  tasks: { read: tasks, empty: 'Nenhuma tarefa registrada neste período.' },
  wellness: { read: wellness, empty: 'Nenhum check-in de bem-estar neste período.' },
  xp: { read: xp, empty: 'Nenhum registro de XP ou conquista neste período.' },
  goals: { read: goals, empty: 'Nenhuma meta criada ou com prazo neste período.' },
  crm: { read: crm, empty: 'Nenhuma atividade de CRM registrada neste período.' },
  business: { read: business, empty: 'Nenhuma atividade ou parcela registrada neste período.' },
  content: { read: content, empty: 'Nenhuma peça de conteúdo registrada até este período.' },
};

async function wellness(storage, { previous, current }) {
  const rows = await storage.insightsRead.wellnessBetween(previous.start, current.end);
  return range => {
    const checks = rows.filter(row => inRange(row.date, range));
    if (!checks.length) return null;
    function average(field) {
      const values = checks.map(check => check[field]).filter(Number.isFinite);
      return values.length ? Number((values.reduce((sum, n) => sum + n, 0) / values.length).toFixed(1)) : null;
    }
    return { days: new Set(checks.map(row => row.date)).size, mood: average('mood'),
      sleep_hours: average('sleep_hours'), productivity: average('productivity') };
  };
}

async function xp(storage, { previous, current }) {
  const [events, achievements] = await Promise.all([
    storage.reviewFacts.rows('xpEvents', previous.start, current.end),
    storage.reviewFacts.rows('achievements', previous.start, current.end),
  ]);
  return range => {
    const awards = events.filter(row => row.source_type !== 'baseline' && inRange(civilDay(row.created_date), range));
    const unlocked = achievements.filter(row => inRange(civilDay(row.unlocked_date), range)).length;
    if (!awards.length && !unlocked) return null;
    return { earned: awards.reduce((sum, row) => sum + (row.reversed_date ? 0 : row.amount), 0), achievements: unlocked };
  };
}

async function goals(storage) {
  const rows = await storage.reviewFacts.rows('goals');
  return range => {
    const created = rows.filter(row => inRange(civilDay(row.created_date), range)).length;
    const due = rows.filter(row => inRange(row.deadline, range)).length;
    return created || due ? { created, due } : null;
  };
}

async function crm(storage, { previous, current, period, today }) {
  const months = [previous.start.slice(0, 7), current.start.slice(0, 7)];
  const [accounts, contacts, events, items, purchases] = await Promise.all([
    storage.reviewFacts.rows('crmAccounts'),
    storage.reviewFacts.rows('crmContacts', previous.start, current.end),
    storage.reviewFacts.rows('crmEvents', previous.start, current.end),
    storage.reviewFacts.rows('crmCampaignItems', previous.start, current.end),
    period === 'month' ? Promise.all(months.map(month => storage.crmPurchases.list({ period: month }))) : [],
  ]);
  const positivity = period === 'month' ? portfolioRead(accounts, purchases.flat(), current.end).positivity : [];
  return range => {
    const monthly = positivity.find(row => row.period === range.start.slice(0, 7));
    const actionsDone = events.filter(row => row.kind === 'acao_feita' && inRange(civilDay(row.created_at), range)).length;
    const overdue = accounts.filter(row => inRange(row.next_action_due, range) && row.next_action_due < today).length;
    const registered = contacts.filter(row => inRange(civilDay(row.created_date), range)).length;
    const simulations = items.filter(row => row.status === 'simulado' && inRange(civilDay(row.sent_at), range));
    if (!actionsDone && !overdue && !registered && !simulations.length && monthly?.purchased == null) return null;
    let reason = null;
    if (period === 'week') reason = 'O CRM registra a positivação por mês.';
    else if (monthly.purchased === null) reason = 'Sem faturamento registrado neste mês.';
    else if (!monthly.total) reason = 'A carteira atual está vazia.';
    return { contacts: registered, actions_done: actionsDone, actions_overdue: overdue,
      simulated_campaigns: new Set(simulations.map(row => row.campaign_id)).size,
      positivity_pct: monthly?.percent ?? null, positivity_reason: reason };
  };
}

async function business(storage, { previous, current }) {
  const [events, bills] = await Promise.all([
    storage.reviewFacts.rows('bizEvents', previous.start, current.end), storage.reviewFacts.rows('bizReceivables'),
  ]);
  const cents = rows => rows.length ? rows.reduce((sum, row) => sum + row.amount_cents, 0) : null;
  return range => {
    const activity = events.filter(row => inRange(row.date, range));
    const received = bills.filter(row => row.status === 'recebida' && inRange(row.received_on, range));
    const open = bills.filter(row => OPEN_STATUSES.includes(row.status) && inRange(row.due_on, range));
    if (!activity.length && !received.length && !open.length) return null;
    return {
      events: activity.length, stage_changes: activity.filter(row => row.kind === 'estagio').length,
      received_cents: cents(received), receivable_cents: cents(open),
    };
  };
}

async function content(storage) {
  const [cards, history] = await Promise.all([storage.reviewFacts.rows('contentCards'), storage.contentEvents.list()]);
  return range => {
    // O repositório desempata carimbos iguais pela ordem de gravação.
    const lastStage = new Map();
    for (const event of history) {
      if (event.to_stage && civilDay(event.created_at) <= range.end) lastStage.set(event.card_id, event.to_stage);
    }
    const byStage = Object.fromEntries(Object.keys(STAGES).map(stage => [stage, 0]));
    let known = 0, published = 0;
    for (const card of cards) {
      if (inRange(civilDay(card.published_at), range)) published++;
      if (civilDay(card.created_at) > range.end) continue;
      const stage = civilDay(card.updated_at) <= range.end ? card.stage : lastStage.get(card.id);
      if (Object.hasOwn(byStage, stage)) {
        byStage[stage]++;
        known++;
      }
    }
    return known || published ? { published, by_stage: byStage } : null;
  };
}

export function isReviewSource(source) {
  return typeof source === 'string' && Object.hasOwn(sources, source);
}

async function readBlock(storage, key, window) {
  const { read, empty } = sources[key];
  try {
    const summarize = await read(storage, window);
    const current = summarize(window.current);
    const previous = summarize(window.previous);
    return { current, previous, reasons: { current: current === null ? empty : null, previous: previous === null ? empty : null } };
  } catch (error) {
    console.warn('[revisão]', key, error.code || error.name);
    return { error: 'Não foi possível carregar esta área.' };
  }
}

export async function reviewSummary(storage, { period, date, source, today }) {
  const current = reviewRange(period, date);
  const previous = reviewRange(period, shiftDay(current.start, -1));
  const window = { current, previous, period, today };
  const keys = source ? [source] : Object.keys(sources);
  const entries = await Promise.all(keys.map(async key => [key, await readBlock(storage, key, window)]));
  return { period, current, previous, blocks: Object.fromEntries(entries) };
}
