import { FULL_SHARE_BPS, hasMoneyReading, marginReason, monthCosts, payerName, shiftMonth, topNumbers } from './businessMoney.js';
import { isReadable } from './readState.js';

export function moneyBlockState(read, { summary, receivables, costs, deals }) {
  if (read.status === 'error') return 'error';
  if (!isReadable(read) || !summary || ![receivables, costs, deals].every(Array.isArray)) return 'loading';
  return hasMoneyReading({ receivables, costs, deals }) ? 'ready' : 'empty';
}

export function sixMonthsEnding(month) {
  return Array.from({ length: 6 }, (_, i) => shiftMonth(month, i - 5));
}

/** Mesmos conceitos do resumo do mês. Um mês inteiro sem parcela recebida nem custo aplicável
 * fica como lacuna na série. Um lançamento com valor zero continua medido. */
export function monthlyMoneySeries(endMonth, summaries, counts) {
  const byMonth = new Map((summaries || []).filter(Boolean).map((s) => [s.month, s]));
  return sixMonthsEnding(endMonth).map((month) => {
    const summary = byMonth.get(month);
    const hasEntries = summary && (summary.received_count > 0 || summary.costs_count > 0);
    const items = hasEntries ? topNumbers(summary, counts) : [];
    const value = (key) => items.find((item) => item.key === key)?.cents ?? null;
    return { month, received: value('recebido'), costs: value('custos'), result: value('resultado') };
  });
}

export function revenueShares(entries) {
  return (entries || []).filter((entry) => Number.isSafeInteger(entry.share_bps) && entry.share_bps >= 0)
    .map((entry) => ({ id: entry.client?.id || 'sem-cliente', label: payerName(entry), bps: entry.share_bps, cents: entry.received_cents }));
}

export function marginSeries(margins, allocated, own) {
  return (margins || []).map((margin) => {
    const { deal, margin_cents: cents } = margin;
    let reason = marginReason(margin, allocated, own);
    if (cents == null && !allocated.has(deal.id)) {
      reason = reason === 'sem mensalidade' ? 'sem custo alocado e sem mensalidade' : 'sem custo alocado';
    }
    return { id: deal.id, label: deal.title, cents: cents ?? null, reason };
  });
}

/** A proporção é a parte deste custo que ainda está sem rateio. Também vale com preço desconhecido. */
export function unallocatedSeries(costs) {
  return monthCosts(costs || []).filter((cost) => cost.allocated_bps < FULL_SHARE_BPS)
    .map((cost) => ({ id: cost.id, label: cost.name, bps: FULL_SHARE_BPS - cost.allocated_bps, cents: cost.unallocated_cents ?? null }));
}
