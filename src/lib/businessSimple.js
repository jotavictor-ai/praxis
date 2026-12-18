// Regras puras da tela visual única de Negócios (clientes, propostas, recebimentos e meta do mês).
// Dinheiro sempre em centavos inteiros; sem dado é null com motivo, nunca R$ 0 inventado.
import { isOpportunityStage } from './business.js';

export const PROPOSAL_GROUP_LABELS = Object.freeze({
  abertas: 'Abertas',
  ganhas: 'Ganhas',
  perdidas: 'Perdidas',
});

const OPEN_RECEIVABLE = new Set(['prevista', 'cobrada']);

/** Mapeia qualquer um dos 9 estágios para abertas, ganhas ou perdidas sem perder dado. */
export function proposalGroupOf(stage) {
  if (stage === 'perdido') return 'perdidas';
  if (isOpportunityStage(stage)) return 'abertas';
  return 'ganhas';
}

function dealValueCents(deal) {
  if (Number.isSafeInteger(deal?.est_value_cents)) return deal.est_value_cents;
  if (Number.isSafeInteger(deal?.setup_total_cents)) return deal.setup_total_cents;
  if (Number.isSafeInteger(deal?.monthly_cents)) return deal.monthly_cents;
  return null;
}

function buildGroup(items) {
  let missingValueCount = 0;
  let sum = 0;
  for (const deal of items) {
    const value = dealValueCents(deal);
    if (value === null) missingValueCount += 1;
    else sum += value;
  }
  const totalCents = items.length === 0
    ? null
    : missingValueCount > 0
      ? null
      : sum;
  return { items, count: items.length, totalCents, missingValueCount };
}

export function summarizeProposals(deals = []) {
  const buckets = { abertas: [], ganhas: [], perdidas: [] };
  for (const deal of deals || []) {
    buckets[proposalGroupOf(deal.stage)].push(deal);
  }
  return {
    total: (deals || []).length,
    abertas: buildGroup(buckets.abertas),
    ganhas: buildGroup(buckets.ganhas),
    perdidas: buildGroup(buckets.perdidas),
  };
}

const byDue = (a, b) => String(a.due_on || '').localeCompare(String(b.due_on || '')) || String(a.id || '').localeCompare(String(b.id || ''));
const byReceivedDesc = (a, b) => String(b.received_on || '').localeCompare(String(a.received_on || '')) || byDue(a, b);

/**
 * Resume recebimentos em centavos inteiros.
 * Sem recebimentos cadastrados: cents = null + motivo honesto (nunca R$ 0 inventado).
 * Atrasado (vencido antes de hoje) nunca é somado duas vezes com "a receber neste mês".
 */
export function summarizeReceivables(receivables = [], month, todayYmd) {
  const list = Array.isArray(receivables) ? receivables : [];
  const hasData = list.length > 0;
  if (!hasData) {
    const reason = 'Nenhum recebimento cadastrado';
    return {
      hasData: false,
      toReceiveMonth: { cents: null, count: 0, reason },
      receivedMonth: { cents: null, count: 0, reason },
      overdue: { cents: null, count: 0, reason },
      items: { overdue: [], monthOpen: [], otherOpen: [], receivedMonth: [] },
    };
  }

  const overdue = [];
  const monthOpen = [];
  const otherOpen = [];
  const receivedMonth = [];

  for (const r of list) {
    if (OPEN_RECEIVABLE.has(r.status)) {
      if (r.due_on < todayYmd) overdue.push(r);
      else if (String(r.due_on || '').slice(0, 7) === month) monthOpen.push(r);
      else otherOpen.push(r);
    } else if (r.status === 'recebida' && String(r.received_on || '').slice(0, 7) === month) {
      receivedMonth.push(r);
    }
  }

  overdue.sort(byDue);
  monthOpen.sort(byDue);
  otherOpen.sort(byDue);
  receivedMonth.sort(byReceivedDesc);

  const sum = (arr) => arr.reduce((acc, item) => acc + (Number.isSafeInteger(item.amount_cents) ? item.amount_cents : 0), 0);
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  return {
    hasData: true,
    toReceiveMonth: {
      cents: sum(monthOpen),
      count: monthOpen.length,
      reason: monthOpen.length ? plural(monthOpen.length, 'recebimento previsto', 'recebimentos previstos') : 'Nada previsto neste mês',
    },
    receivedMonth: {
      cents: sum(receivedMonth),
      count: receivedMonth.length,
      reason: receivedMonth.length ? plural(receivedMonth.length, 'recebimento baixado', 'recebimentos baixados') : 'Nada recebido neste mês',
    },
    overdue: {
      cents: sum(overdue),
      count: overdue.length,
      reason: overdue.length ? plural(overdue.length, 'recebimento atrasado', 'recebimentos atrasados') : 'Nenhum atraso',
    },
    items: { overdue, monthOpen, otherOpen, receivedMonth },
  };
}

/** Progresso da meta do mês pelo recebido em centavos inteiros. */
export function monthlyGoalProgress({ goalCents, receivedCents, hasReceivables }) {
  const validGoal = Number.isSafeInteger(goalCents) && goalCents > 0 ? goalCents : null;
  if (validGoal === null) {
    return {
      status: 'unset',
      goalCents: null,
      receivedCents: hasReceivables && Number.isSafeInteger(receivedCents) ? receivedCents : null,
      percent: null,
      remainingCents: null,
      reason: 'Defina sua meta do mês para acompanhar o progresso.',
    };
  }
  if (!hasReceivables || !Number.isSafeInteger(receivedCents)) {
    return {
      status: 'no_receivables',
      goalCents: validGoal,
      receivedCents: null,
      percent: 0,
      remainingCents: validGoal,
      reason: 'Nenhum recebimento registrado para medir o avanço da meta.',
    };
  }
  const safeReceived = Math.max(0, receivedCents);
  const rawPercent = Math.round((safeReceived * 100) / validGoal);
  const percent = Math.min(100, Math.max(0, rawPercent));
  const remainingCents = Math.max(0, validGoal - safeReceived);
  return {
    status: safeReceived >= validGoal ? 'reached' : 'active',
    goalCents: validGoal,
    receivedCents: safeReceived,
    percent,
    remainingCents,
    reason: null,
  };
}
