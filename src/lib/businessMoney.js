// Regras puras da aba Dinheiro de Negócios (Mission Control, fase 3B).
// Centavos e pontos-base são inteiros do começo ao fim: nada de ponto flutuante solto.
// Sem dado é null e vira "sem dado" com o motivo; nunca R$ 0.

import { MONEY_MASK, actorLabel, centsToInput, formatDueDate } from './business.js';

export const FULL_SHARE_BPS = 10000;

// --- Mês da URL ---

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const MONTH_NAMES = Object.freeze([
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
]);

/** Mês de hoje (AAAA-MM) a partir de AAAA-MM-DD. */
export const monthOf = (todayYmd) => String(todayYmd || '').slice(0, 7);

/** Mês a partir de ?mes=AAAA-MM. Ausente ou inválido cai no mês de hoje. */
export function resolveMonth(raw, todayYmd) {
  const value = String(raw ?? '').trim();
  return MONTH.test(value) ? value : monthOf(todayYmd);
}

/** Mês deslocado: shiftMonth('2026-12', 1) → '2027-01'. */
export function shiftMonth(month, delta) {
  const match = MONTH.exec(month);
  if (!match) return month;
  const index = Number(match[1]) * 12 + (Number(match[2]) - 1) + delta;
  const year = Math.floor(index / 12);
  const m = index - year * 12 + 1;
  return `${String(year).padStart(4, '0')}-${String(m).padStart(2, '0')}`;
}

/** "dezembro de 2026". */
export function monthLabel(month) {
  const match = MONTH.exec(month);
  if (!match) return '';
  return `${MONTH_NAMES[Number(match[2]) - 1]} de ${match[1]}`;
}

/** "dezembro" (sem o ano). */
export function monthName(month) {
  const match = MONTH.exec(month);
  return match ? MONTH_NAMES[Number(match[2]) - 1] : '';
}

// --- Valores ---

/**
 * Centavos com sinal → "R$ 1.500,00" ou "−R$ 300,00" (resultado e margem podem ser negativos).
 * Com valores ocultos, a máscara. null (sem dado) → null.
 */
export function formatSignedCents(cents, hidden = false) {
  if (cents === null || cents === undefined || !Number.isSafeInteger(cents)) return null;
  if (hidden) return MONEY_MASK;
  const text = `R$ ${centsToInput(Math.abs(cents))}`;
  return cents < 0 ? `−${text}` : text;
}

/** Partes para mostrar o valor com o "R$" menor: { sign, digits } ou null. */
export function moneyParts(cents, hidden = false) {
  if (cents === null || cents === undefined || !Number.isSafeInteger(cents)) return null;
  if (hidden) return { sign: '', digits: MONEY_MASK.replace(/^R\$\s*/, '') };
  return { sign: cents < 0 ? '−' : '', digits: centsToInput(Math.abs(cents)) };
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// --- "Sem dado" a partir dos contadores ---

// A API conta só negócio de cliente: produto próprio sem mensalidade não tem contrato recorrente, não falta.
export const mrrMissingText = (n) =>
  n > 0 ? `${plural(n, 'negócio', 'negócios')} de cliente em operação sem mensalidade` : null;
export const costsMissingText = (n) => (n > 0 ? `${plural(n, 'custo', 'custos')} sem valor` : null);
export const pipelineMissingText = (n) =>
  n > 0 ? `${plural(n, 'oportunidade', 'oportunidades')} sem valor estimado` : null;

/**
 * Os quatro números do topo. Cada um: { key, label, cents (null = sem dado), note }.
 * `note` é o motivo quando falta dado, ou um complemento curto quando há valor.
 * `counts`: { receivables, costs } = quantas parcelas e custos existem no total (qualquer mês).
 */
export function topNumbers(summary, counts = {}) {
  const s = summary || {};
  const receivables = counts.receivables ?? 0;
  const costs = counts.costs ?? 0;

  const received = receivables === 0
    ? { cents: null, note: 'nenhuma parcela registrada' }
    : { cents: s.received_cents ?? null, note: s.received_count ? plural(s.received_count, 'parcela', 'parcelas') : 'nada recebido no mês' };

  const mrr = s.mrr_cents === null || s.mrr_cents === undefined
    ? { cents: null, note: mrrMissingText(s.mrr_missing) || 'falta mensalidade' }
    : { cents: s.mrr_cents, note: s.mrr_cents === 0 ? 'nenhuma mensalidade em operação' : 'por mês, em operação' };

  let costsMonth;
  if (costs === 0) costsMonth = { cents: null, note: 'nenhum custo cadastrado' };
  else if (s.costs_month_cents === null || s.costs_month_cents === undefined) costsMonth = { cents: null, note: costsMissingText(s.costs_missing) || 'falta valor de custo' };
  else costsMonth = { cents: s.costs_month_cents, note: s.costs_count ? plural(s.costs_count, 'custo', 'custos') : 'nenhum custo neste mês' };

  let result;
  if (s.result_cents !== null && s.result_cents !== undefined) result = { cents: s.result_cents, note: 'recebido menos custos' };
  else if (costs === 0) result = { cents: null, note: 'sem custos cadastrados' };
  else result = { cents: null, note: costsMissingText(s.costs_missing) || 'falta valor de custo' };

  return [
    { key: 'recebido', label: 'Recebido no mês', ...received },
    { key: 'recorrente', label: 'Receita recorrente contratada', ...mrr },
    { key: 'custos', label: 'Custos do mês', ...costsMonth },
    { key: 'resultado', label: 'Resultado antes de impostos', ...result },
  ];
}

/** Faixa secundária: a receber (com o atrasado) e o pipeline. Nunca somados ao recebido. */
export function secondaryNumbers(summary) {
  const s = summary || {};
  const pipelineNull = s.pipeline_cents === null || s.pipeline_cents === undefined;
  return {
    receivable: {
      cents: s.receivable_cents ?? 0,
      count: s.receivable_count ?? 0,
      overdueCents: s.overdue_cents ?? 0,
      overdueCount: s.overdue_count ?? 0,
    },
    pipeline: {
      cents: pipelineNull ? null : s.pipeline_cents,
      note: pipelineNull ? pipelineMissingText(s.pipeline_missing) || 'falta valor estimado' : null,
    },
  };
}

/**
 * A receber e o atrasado são a situação de hoje, qualquer que seja o mês escolhido. Fora do mês atual, a
 * faixa leva a data de hoje ("hoje, 02/12"); no mês atual, nada (null).
 */
export function receivablePositionTag(month, todayYmd) {
  const today = String(todayYmd || '');
  if (!today || month === monthOf(today)) return null;
  const day = formatDueDate(today, today);
  return day ? `hoje, ${day}` : null;
}

// --- Tem leitura? ---

const DEAL_CENTS = ['est_value_cents', 'setup_total_cents', 'monthly_cents'];

/** Algum valor em centavos no negócio (estimado, implantação ou mensalidade). */
export const dealHasValue = (deal) => DEAL_CENTS.some((field) => deal?.[field] !== null && deal?.[field] !== undefined);

/** Há o que mostrar em Dinheiro: alguma parcela, algum custo ou algum valor de negócio. */
export function hasMoneyReading({ receivables, costs, deals } = {}) {
  if (Array.isArray(receivables) && receivables.length > 0) return true;
  if (Array.isArray(costs) && costs.length > 0) return true;
  return Array.isArray(deals) && deals.some(dealHasValue);
}

// --- Parcelas ---

const OPEN = ['prevista', 'cobrada'];
const byDue = (a, b) => String(a.due_on).localeCompare(String(b.due_on)) || String(a.id).localeCompare(String(b.id));
const byReceivedDesc = (a, b) => String(b.received_on).localeCompare(String(a.received_on)) || byDue(a, b);

/**
 * Parcelas em três grupos: atrasadas (em aberto e vencidas antes de hoje), a receber (em aberto,
 * vencendo hoje ou depois) e recebidas no mês escolhido. `toCheck` = quantas estão "a conferir".
 */
export function groupReceivables(list, month, todayYmd) {
  const overdue = [];
  const open = [];
  const received = [];
  let toCheck = 0;
  for (const r of list || []) {
    if (OPEN.includes(r.status)) {
      if (r.due_on < todayYmd) overdue.push(r);
      else open.push(r);
    } else if (r.status === 'recebida') {
      if (String(r.received_on || '').slice(0, 7) === month) received.push(r);
    } else if (r.status === 'a_conferir') {
      toCheck += 1;
    }
  }
  overdue.sort(byDue);
  open.sort(byDue);
  received.sort(byReceivedDesc);
  return { overdue, open, received, toCheck };
}

/** Data da linha da parcela: "recebida 06/12", "venceu 05/12", "vence 20/12", "vence hoje". */
export function receivableDateText(r, todayYmd) {
  if (r?.status === 'recebida' && r.received_on) return `recebida ${formatDueDate(r.received_on, todayYmd)}`;
  if (!r?.due_on) return '';
  if (r.due_on === todayYmd) return 'vence hoje';
  return r.due_on < todayYmd ? `venceu ${formatDueDate(r.due_on, todayYmd)}` : `vence ${formatDueDate(r.due_on, todayYmd)}`;
}

export const RECEIVABLE_KIND_LABELS = Object.freeze({ implantacao: 'Implantação', mensalidade: 'Mensalidade', avulso: 'Avulso' });

/** Descrição da parcela; sem descrição, o tipo. */
export function receivableDescription(r) {
  const text = String(r?.description || '').trim();
  return text || RECEIVABLE_KIND_LABELS[r?.kind] || 'Parcela';
}

// --- Percentual ↔ pontos-base ---

const PERCENT = /^(\d{1,3})(?:[,.](\d{1,2}))?$/;

/**
 * Percentual digitado → pontos-base inteiros. "40" → 4000 · "33,33" → 3333 · "12,5" → 1250.
 * Vazio → 0 (sem rateio). Mais de duas casas, negativo, texto ou acima de 100 → { ok: false }.
 * @returns {{ ok: true, bps: number } | { ok: false }}
 */
export function percentToBps(raw) {
  const text = String(raw ?? '').replace(/%\s*$/, '').trim();
  if (text === '') return { ok: true, bps: 0 };
  const match = PERCENT.exec(text);
  if (!match) return { ok: false };
  const bps = Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
  if (!Number.isSafeInteger(bps) || bps > FULL_SHARE_BPS) return { ok: false };
  return { ok: true, bps };
}

/** Pontos-base → texto do percentual, sem casas inúteis. 3333 → "33,33" · 4000 → "40" · 1250 → "12,5". */
export function bpsToPercent(bps) {
  if (!Number.isSafeInteger(bps) || bps < 0) return '';
  const whole = Math.floor(bps / 100);
  const fraction = String(bps % 100).padStart(2, '0').replace(/0+$/, '');
  return fraction ? `${whole},${fraction}` : String(whole);
}

/** "40%" · "33,33%". */
export const shareLabel = (bps) => `${bpsToPercent(bps)}%`;

/** Sobra do rateio (o que fica como estrutura). Nunca negativa. */
export function leftoverBps(shares) {
  const total = (shares || []).reduce((sum, value) => sum + (Number.isSafeInteger(value) ? value : 0), 0);
  return Math.max(0, FULL_SHARE_BPS - total);
}

/**
 * Confere o rateio digitado: { [dealId]: texto }. Devolve a soma, a sobra, o que vai para a API
 * (só frações maiores que zero) e o erro de tela, se houver.
 */
export function validateAllocationDraft(draft) {
  const invalid = [];
  const allocations = [];
  let total = 0;
  for (const [deal, text] of Object.entries(draft || {})) {
    const parsed = percentToBps(text);
    if (!parsed.ok) {
      invalid.push(deal);
      continue;
    }
    if (parsed.bps > 0) {
      allocations.push({ deal, share_bps: parsed.bps });
      total += parsed.bps;
    }
  }
  const over = total > FULL_SHARE_BPS;
  let error = null;
  if (invalid.length) error = 'Use só números, como 40 ou 33,33.';
  else if (over) error = `A soma passa de 100%. Tire ${bpsToPercent(total - FULL_SHARE_BPS)}% de algum negócio.`;
  return {
    ok: !invalid.length && !over,
    totalBps: total,
    leftoverBps: over ? 0 : FULL_SHARE_BPS - total,
    overBps: over ? total - FULL_SHARE_BPS : 0,
    invalid,
    allocations,
    error,
  };
}

/** Parte de um valor do mês que cabe a uma fração, arredondada ao centavo (mesma conta da API). */
export const shareOfCents = (cents, bps) => Math.round((cents * bps) / FULL_SHARE_BPS);

// --- Custos ---

export const COST_CATEGORY_LABELS = Object.freeze({ infra: 'Infra', ia: 'IA', ferramenta: 'Ferramenta', imposto: 'Imposto', outro: 'Outro' });
export const COST_CADENCE_LABELS = Object.freeze({ mensal: 'mensal', anual: 'anual', avulso: 'avulso' });

/** Custos que pesam no mês, na ordem: sem valor primeiro (pede atenção), depois maior valor. */
export function monthCosts(costs) {
  return (costs || [])
    .filter((cost) => cost.applies)
    .sort((a, b) => {
      const an = a.month_cents === null;
      const bn = b.month_cents === null;
      if (an !== bn) return an ? -1 : 1;
      return (b.month_cents ?? 0) - (a.month_cents ?? 0) || String(a.name).localeCompare(String(b.name), 'pt-BR');
    });
}

/** Ids dos negócios com algum rateio (em qualquer custo). */
export function allocatedDealIds(costs) {
  const ids = new Set();
  for (const cost of costs || []) for (const share of cost.allocations || []) if (share.deal?.id) ids.add(share.deal.id);
  return ids;
}

// --- Margem ---

/** Ids dos produtos próprios, a partir da lista de negócios (o resumo do dinheiro não traz o tipo). */
export function ownDealIds(deals) {
  const ids = new Set();
  for (const deal of deals || []) if (deal?.id && deal.type === 'produto_proprio') ids.add(deal.id);
  return ids;
}

const noFee = (margin) => margin?.monthly_cents === null || margin?.monthly_cents === undefined;

/**
 * Mensalidade ausente na linha da margem: produto próprio "sem contrato" (não falta número, a API conta
 * zero); negócio de cliente "sem mensalidade" (falta número). Com mensalidade, null.
 * `own`: Set de ids de produto próprio (ownDealIds).
 */
export function noFeeText(margin, own) {
  if (!noFee(margin)) return null;
  return own?.has(margin?.deal?.id) ? 'sem contrato' : 'sem mensalidade';
}

/**
 * Motivo da margem sem dado: sem mensalidade, sem rateio ou custo sem valor. Com margem, null.
 * `allocated`: Set de ids de negócio com rateio (allocatedDealIds). `own`: Set de ids de produto próprio,
 * que sem mensalidade não tem contrato recorrente (o motivo é o do custo).
 */
export function marginReason(margin, allocated, own) {
  if (margin?.margin_cents !== null && margin?.margin_cents !== undefined) return null;
  if (noFee(margin) && !own?.has(margin?.deal?.id)) return 'sem mensalidade';
  if (!allocated?.has(margin?.deal?.id)) return 'sem rateio';
  return 'custo sem valor';
}

/** "4 h/mês" · null quando não informado. */
export function supportHoursText(hours) {
  if (hours === null || hours === undefined || !Number.isFinite(Number(hours))) return null;
  return `${String(hours).replace('.', ',')} h/mês`;
}

// --- Concentração ---

/** Largura da barra em % (CSS), a partir dos pontos-base; nunca abaixo de um traço visível. */
export const barWidth = (bps) => `${Math.max(1, Math.min(100, (bps || 0) / 100))}%`;

/** Nome de quem pagou: o cliente, ou "Sem cliente" (produto próprio). */
export const payerName = (entry) => entry?.client?.name || 'Sem cliente';

// --- Confirmação e valor proposto ---

const PROPOSED_LABELS = Object.freeze({
  est_value_cents: 'Valor estimado',
  setup_total_cents: 'Implantação',
  monthly_cents: 'Mensalidade',
  contract_start: 'Início',
  contract_months: 'Meses',
  terms_note: 'Condições',
});

function parsePayload(event) {
  const raw = event?.payload_json ?? event?.payload ?? null;
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

const eventOrder = (event) => `${event?.created_at || ''}|${event?.date || ''}`;

/**
 * Valor novo proposto por agente sobre valor confirmado (evento de dinheiro com `held`), ainda diferente
 * do que está gravado. A mais recente vale. Sem proposta pendente → null.
 * @returns {{ actor: string, date: string, items: Array<{ field, label, value }> } | null}
 */
export function pendingProposal(deal, events, hidden = false) {
  if (!deal) return null;
  let latest = null;
  for (const event of events || []) {
    if (event?.kind !== 'dinheiro') continue;
    const payload = parsePayload(event);
    if (payload?.held !== true || !payload.proposed || typeof payload.proposed !== 'object') continue;
    if (!latest || eventOrder(event) > eventOrder(latest.event)) latest = { event, proposed: payload.proposed };
  }
  if (!latest) return null;
  const items = Object.entries(latest.proposed)
    .filter(([field, value]) => PROPOSED_LABELS[field] && deal[field] !== value)
    .map(([field, value]) => ({ field, label: PROPOSED_LABELS[field], value: proposedValueText(field, value, hidden) }));
  if (!items.length) return null;
  return { actor: actorLabel(latest.event.actor) || 'Agente', date: latest.event.date || '', items };
}

function proposedValueText(field, value, hidden) {
  if (value === null || value === undefined || value === '') return 'sem valor';
  if (field.endsWith('_cents')) return formatSignedCents(value, hidden) ?? 'sem valor';
  if (field === 'contract_start') return formatDueDate(value, '0000');
  return String(value);
}

const reaisInteiros = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const reaisComCentavos = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const escalaCurta = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });

/** Valores de gráfico continuam em centavos. A abreviação é só para eixos e legendas curtas. */
export function chartMoney(cents, { compact = false, hidden = false } = {}) {
  if (!Number.isSafeInteger(cents)) return 'sem dado';
  if (hidden) return MONEY_MASK;
  const value = Math.abs(cents) / 100;
  const prefix = cents < 0 ? '−R$ ' : 'R$ ';
  if (compact && value >= 1_000_000) return prefix + escalaCurta.format(value / 1_000_000) + ' mi';
  if (compact && value >= 1000) return prefix + escalaCurta.format(value / 1000) + ' mil';
  const formatter = cents % 100 === 0 ? reaisInteiros : reaisComCentavos;
  return prefix + formatter.format(value);
}
