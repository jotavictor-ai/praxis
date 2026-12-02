/**
 * Estado da infra calculado na leitura (nada disso é gravado), com o relógio de quem chama.
 *
 * - Estado = status da última leitura. Sem leitura nenhuma, ou com a última mais velha que 2 vezes o
 *   intervalo esperado do monitor, o estado é `sem_leitura`: leitura velha nunca aparece como ok.
 *   Na fronteira exata (idade = 2 x intervalo) a leitura ainda vale. `reported_status` guarda o que o
 *   Argos tinha dito; `stale` diz se o sem_leitura veio de leitura velha.
 * - Impacto (só quando o estado não é ok): dependentes diretos e indiretos (quem tem este monitor como
 *   parent_key, em cadeia), negócios ligados a este monitor e aos dependentes, e os clientes desses
 *   negócios, sem repetição. Monitor inativo não entra na lista nem traz negócio, mas a cadeia passa
 *   por ele. Negócios em ordem de título, clientes em ordem de nome.
 * - Pior item: falha, depois atencao, depois sem_leitura; desempate pelo maior impacto (clientes, depois
 *   negócios, depois dependentes) e depois pelo mais antigo (sem leitura nenhuma conta como o mais antigo).
 */
import { MONITOR_KINDS } from './rules.js';

const STATE_RANK = { falha: 0, atencao: 1, sem_leitura: 2, ok: 3 };
const byText = (field) => (a, b) => a[field].localeCompare(b[field], 'pt-BR') || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);

/** Situação atual de um monitor a partir da última leitura (ou nenhuma). */
export function monitorState(monitor, latest, nowMs) {
  if (!latest) return { state: 'sem_leitura', reported_status: null, summary: null, checked_at: null, age_minutes: null, stale: false };
  const ageMs = nowMs - Date.parse(latest.checked_at);
  const stale = ageMs > 2 * monitor.expected_every_minutes * 60000;
  return {
    state: stale ? 'sem_leitura' : latest.status,
    reported_status: latest.status,
    summary: latest.summary,
    checked_at: latest.checked_at,
    age_minutes: Math.max(0, Math.floor(ageMs / 60000)),
    stale,
  };
}

/**
 * Cartões de todos os monitores (`monitors` na ordem do storage: sort_order, nome, key), ordenados por
 * tipo. `readings` em ordem de checked_at decrescente (a primeira de cada monitor é a última leitura).
 */
export function buildCards({ monitors, readings, links, deals, clients, nowMs }) {
  const latest = new Map();
  for (const reading of readings) if (!latest.has(reading.monitor_id)) latest.set(reading.monitor_id, reading);
  const clientById = new Map(clients.map((client) => [client.id, client]));
  const dealById = new Map(deals.map((deal) => [deal.id, deal]));
  const dealIdsOf = new Map();
  for (const link of links) {
    if (!dealById.has(link.deal_id)) continue;
    if (!dealIdsOf.has(link.monitor_id)) dealIdsOf.set(link.monitor_id, []);
    dealIdsOf.get(link.monitor_id).push(link.deal_id);
  }
  const childrenOf = new Map();
  for (const monitor of monitors) {
    if (!monitor.parent_key) continue;
    if (!childrenOf.has(monitor.parent_key)) childrenOf.set(monitor.parent_key, []);
    childrenOf.get(monitor.parent_key).push(monitor);
  }
  for (const list of childrenOf.values()) list.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR') || (a.key < b.key ? -1 : 1));

  const clientSummary = (deal) => {
    const client = deal.client_id ? clientById.get(deal.client_id) : null;
    return client ? { id: client.id, slug: client.slug, name: client.name } : null;
  };
  const dealsOf = (monitor) => (dealIdsOf.get(monitor.id) ?? []).map((id) => dealById.get(id)).sort(byText('title'));

  function impactOf(monitor) {
    const dependents = [], seen = new Set([monitor.key]), queue = [monitor];
    const impacted = new Map(dealsOf(monitor).map((deal) => [deal.id, deal]));
    while (queue.length) {
      for (const child of childrenOf.get(queue.shift().key) ?? []) {
        if (seen.has(child.key)) continue;
        seen.add(child.key);
        queue.push(child);
        if (!child.active) continue;
        dependents.push({ key: child.key, kind: child.kind, name: child.name });
        for (const deal of dealsOf(child)) impacted.set(deal.id, deal);
      }
    }
    const dealList = [...impacted.values()].sort(byText('title'));
    const clientList = [...new Map(dealList.map(clientSummary).filter(Boolean).map((client) => [client.id, client])).values()].sort(byText('name'));
    return { monitors: dependents, deals: dealList.map(({ id, slug, title }) => ({ id, slug, title })), clients: clientList };
  }

  const empty = () => ({ monitors: [], deals: [], clients: [] });
  const cards = monitors.map((monitor) => {
    const current = monitorState(monitor, latest.get(monitor.id), nowMs);
    return {
      key: monitor.key, kind: monitor.kind, name: monitor.name, host_label: monitor.host_label, parent_key: monitor.parent_key,
      state: current.state, reported_status: current.reported_status, summary: current.summary, checked_at: current.checked_at,
      age_minutes: current.age_minutes, expected_every_minutes: monitor.expected_every_minutes, stale: current.stale,
      deals: dealsOf(monitor).map((deal) => ({ id: deal.id, slug: deal.slug, title: deal.title, client: clientSummary(deal) })),
      impact: current.state === 'ok' ? empty() : impactOf(monitor),
    };
  });
  const kindIndex = (card) => MONITOR_KINDS.indexOf(card.kind);
  const ordered = cards.map((card, position) => ({ card, position, monitor: monitors[position] }))
    .sort((a, b) => kindIndex(a.card) - kindIndex(b.card) || a.position - b.position);
  return ordered.map(({ card, monitor }) => ({ card, monitor }));
}

const impactSize = (card) => [card.impact.clients.length, card.impact.deals.length, card.impact.monitors.length];

/** Pior cartão entre os ativos que não estão ok (ver o topo do arquivo); null se todos estão ok. */
export function worstCard(cards) {
  const candidates = cards.filter((card) => card.state !== 'ok');
  if (!candidates.length) return null;
  return candidates.sort((a, b) => {
    const rank = STATE_RANK[a.state] - STATE_RANK[b.state];
    if (rank) return rank;
    const [sa, sb] = [impactSize(a), impactSize(b)];
    for (let i = 0; i < sa.length; i += 1) if (sa[i] !== sb[i]) return sb[i] - sa[i];
    // Mais antigo primeiro: sem leitura nenhuma, depois o checked_at menor (ISO canônico).
    const when = (card) => card.checked_at ?? '';
    if (when(a) !== when(b)) return when(a) < when(b) ? -1 : 1;
    return a.key < b.key ? -1 : 1;
  })[0];
}
