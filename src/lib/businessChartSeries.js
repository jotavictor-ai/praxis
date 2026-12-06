import { OPPORTUNITY_STAGES, PORTFOLIO_STAGES, STAGES, stageLabel } from './business.js';
import { fortalezaDateKey } from './dates.js';

const DAY_MS = 86_400_000;
const dayNumber = (day) => Date.parse(day) / DAY_MS;

function localDay(stamp) {
  return Number.isFinite(Date.parse(stamp)) ? fortalezaDateKey(new Date(stamp)) : null;
}

/** A soma é parcial quando só parte dos negócios tem valor. Zero cadastrado é valor. */
export function stageSeries(deals, stages = STAGES) {
  return stages.map((stage) => {
    const items = (deals || []).filter((deal) => deal.stage === stage);
    const known = items.filter((deal) => Number.isSafeInteger(deal.est_value_cents));
    return {
      stage, label: stageLabel(stage), count: items.length, missing: items.length - known.length,
      cents: known.length ? known.reduce((sum, deal) => sum + deal.est_value_cents, 0) : null,
    };
  });
}

export function clientRevenueSeries(clients, groups) {
  const byClient = new Map((groups || []).map(({ client, deals }) => [client.id, deals]));
  return (clients || []).map((client) => {
    const active = (byClient.get(client.id) || []).filter((deal) => PORTFOLIO_STAGES.includes(deal.stage) && deal.stage !== 'pausado');
    const segments = active.filter((deal) => Number.isSafeInteger(deal.monthly_cents));
    return {
      client, segments, missing: active.length - segments.length,
      cents: segments.length ? segments.reduce((sum, deal) => sum + deal.monthly_cents, 0) : null,
    };
  }).sort((a, b) => (b.cents ?? -1) - (a.cents ?? -1) || a.client.name.localeCompare(b.client.name, 'pt-BR'));
}

export function activityStart(today) {
  return new Date((dayNumber(today) - 29) * DAY_MS).toISOString().slice(0, 10);
}

/** Dias civis em Fortaleza. A atividade é a gravação (created_at), inclusive de evento retroativo. */
export function dailyActivity(events, today) {
  const first = dayNumber(activityStart(today));
  const days = Array.from({ length: 30 }, (_, i) => ({
    day: new Date((first + i) * DAY_MS).toISOString().slice(0, 10), count: 0,
  }));
  for (const event of events || []) {
    const index = dayNumber(localDay(event.created_at)) - first;
    if (days[index]) days[index].count += 1;
  }
  return days;
}

/** A atividade filtrada por estagio contém só trocas efetivadas. A última é a entrada atual. */
export function opportunityAges(deals, events, today) {
  const latest = new Map();
  for (const event of events || []) {
    if (event.kind !== 'estagio' || event.entity?.type !== 'deal') continue;
    const id = event.entity.id;
    const stamp = event.created_at;
    if (Number.isFinite(Date.parse(stamp)) && (!latest.has(id) || stamp > latest.get(id))) latest.set(id, stamp);
  }
  return (deals || []).filter((deal) => OPPORTUNITY_STAGES.includes(deal.stage) && deal.type !== 'produto_proprio')
    .map((deal) => {
      const enteredAt = latest.get(deal.id) ?? deal.created_date;
      const since = localDay(enteredAt);
      return { deal, since, enteredAt, days: since ? Math.max(0, dayNumber(today) - dayNumber(since)) : null };
    })
    .sort((a, b) => (b.days ?? -1) - (a.days ?? -1) || Date.parse(a.enteredAt) - Date.parse(b.enteredAt) || a.deal.title.localeCompare(b.deal.title, 'pt-BR'));
}
