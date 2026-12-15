/**
 * Respostas locais da praxIA (FROZEN Fase 5, 2.1 e princípio 4): o servidor responde com os dados da própria
 * conta, sem modelo e sem cota. Nada de SQL novo: usa as leituras do MCP (api/lib/mcp/tools/reads.js), as
 * respostas do /ask (insights.ask → praxiaAnswers.js) e o retrato financeiro (financeReads).
 * Roda no escopo de dados de quem pediu (a rota já está dentro do tenant.runAs do middleware).
 * Sem dado → "Ainda não tenho dado de ...", nunca zero inventado. O texto é puro (a tela não desenha markdown).
 */
import { READ_TOOLS_IMPL } from './mcp/tools/reads.js';

const CLOSED = new Set(['completed', 'done', 'cancelled']);
const missing = (subject) => `Ainda não tenho dado de ${subject}.`;
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const brl = (value) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
const dayMonth = (ymd) => (typeof ymd === 'string' && /^\d{4}-\d{2}-\d{2}/.test(ymd) ? `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}` : null);
const quote = (title) => `“${String(title ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)}”`;

function joinPt(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} e ${items.at(-1)}`;
}

function addDays(ymd, days) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days, 12)).toISOString().slice(0, 10);
}

async function todaySummary({ services, today }) {
  return READ_TOOLS_IMPL['praxis.today.summary'].handler({ date: today }, { services, now: () => Date.now() });
}

async function hoje(ctx) {
  const summary = await todaySummary(ctx);
  const todays = summary.tasks.today;
  const open = todays.filter((task) => !CLOSED.has(task.status));
  const overdue = summary.tasks.overdue;
  const habits = summary.pending_habits;
  const facts = { date: ctx.today, tasks_today: todays.length, tasks_open_today: open.length, overdue: overdue.length, habits_pending: habits.length };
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
  else if (!todays.length && !overdue.length) parts.push('Nenhum hábito em aberto.');
  return { reply: parts.join(' '), facts };
}

async function atrasadas(ctx) {
  const overdue = (await todaySummary(ctx)).tasks.overdue;
  const facts = { date: ctx.today, overdue: overdue.length };
  if (!overdue.length) return { reply: 'Nenhuma tarefa atrasada.', facts };
  const items = overdue.slice(0, 5).map((task) => `${quote(task.title)}${dayMonth(task.date) ? ` (${dayMonth(task.date)})` : ''}`);
  return { reply: `Você tem ${count(overdue.length, 'tarefa atrasada', 'tarefas atrasadas')}: ${joinPt(items)}${overdue.length > 5 ? ' e outras' : ''}.`, facts };
}

/** Mesmas frases do /ask (a primeira redação de cada grupo). */
function fromAsk(question) {
  return async ({ insights, today }) => {
    const { facts, phrasings } = await insights.ask(question, today);
    return { reply: phrasings.map(([first]) => first).join(' '), facts };
  };
}

async function metas({ services, today }) {
  const { items } = await READ_TOOLS_IMPL['praxis.goals.list'].handler({}, { services, now: () => Date.now() });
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
  const raw = await services.financeReads.getOverview({ today });
  return raw && Array.isArray(raw.accounts) && raw.accounts.length ? raw : null;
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

const ANSWERS = Object.freeze({
  hoje,
  atrasadas,
  habitos: fromAsk('habito'),
  semana: fromAsk('semana'),
  foco: fromAsk('foco'),
  adiando: fromAsk('adiamentos'),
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
