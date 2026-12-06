import { fortalezaDay } from './dayStreak.js';

export const localDay = fortalezaDay;
const collator = new Intl.Collator('pt-BR', { sensitivity: 'base' });

/** Meses do mais antigo ao corrente, com a data de Fortaleza já resolvida pelo chamador. */
export function monthWindow(today) {
  const [year, month] = today.split('-').map(Number);
  return Array.from({ length: 13 }, (_, i) => new Date(Date.UTC(year, month - 13 + i, 1)).toISOString().slice(0, 7));
}

function accountState(distance, closedPurchases, pending) {
  if (distance !== null && distance <= 1) return 'em_dia';
  if (pending) return 'aguardando_dado';
  if (distance === null) return 'sem_historico';
  return closedPurchases >= 2 ? 'esfriou' : 'poucas_compras';
}

function accountHistory(months, id, pending) {
  const history = months.map(month => {
    const source = month.source;
    const values = month[source];
    return { period: month.period, source: values.has(id) ? source : null, amount_cents: values.get(id) ?? null };
  });
  const closed = history.slice(0, -1).filter(row => row.amount_cents > 0);
  const lastIndex = history.findLastIndex(row => row.amount_cents > 0);
  const distance = lastIndex < 0 ? null : history.length - 1 - lastIndex;
  const closedTotal = closed.reduce((sum, row) => sum + row.amount_cents, 0);

  return { history, freshness: {
    state: accountState(distance, closed.length, pending),
    last_purchase: history[lastIndex]?.period ?? null,
    months_since: distance,
    buying_months: closed.length + Number(history.at(-1).amount_cents > 0),
    at_stake_cents: closed.length ? Math.round(closedTotal / closed.length) : null,
  } };
}

export function portfolioRead(accounts, purchases, today) {
  const periods = monthWindow(today);
  const months = periods.map(period => ({
    period, source: period === periods.at(-1) ? 'faturado' : 'demanda',
    demanda: new Map(), faturado: new Map(),
  }));
  const byPeriod = new Map(months.map(month => [month.period, month]));
  for (const row of purchases) {
    const month = byPeriod.get(row.period);
    if (month) month[row.source].set(row.account_id, row.amount_cents);
  }

  const missing_months = months.slice(-2).filter(month => month[month.source].size === 0).map(month => month.period);
  const byAccount = new Map(accounts.map(a => [a.id, accountHistory(months, a.id, missing_months.length > 0)]));
  const portfolio = accounts.filter(a => a.in_portfolio);
  const radar = portfolio.filter(a => byAccount.get(a.id).freshness.state === 'esfriou')
    .map(a => ({ ...a, freshness: byAccount.get(a.id).freshness }))
    .sort((a, b) => b.freshness.at_stake_cents - a.freshness.at_stake_cents
      || b.freshness.months_since - a.freshness.months_since || collator.compare(a.name, b.name) || a.id.localeCompare(b.id));
  const positivity = months.map(({ period, faturado }) => {
    const total = portfolio.length;
    const purchased = faturado.size ? portfolio.filter(a => faturado.get(a.id) > 0).length : null;
    return { period, purchased, total, percent: purchased === null || total === 0 ? null : 100 * purchased / total };
  });
  return { byAccount, radar, missing_months, positivity };
}
