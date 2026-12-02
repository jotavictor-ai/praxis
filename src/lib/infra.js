// Regras puras da aba Infra (Mission Control, fase 4B). A Praxis não monitora nada: mostra a última
// leitura que o Argos mandou e a idade dela. O estado já vem calculado da API (ok, atencao, falha,
// sem_leitura); aqui ficam os rótulos, o texto de idade com relógio injetado, a frase de impacto e a
// ordem dentro de cada grupo. O vocabulário da API (servidor, automacao, sem_leitura) nunca vai cru
// para a tela: passa por aqui.

export const INFRA_STATES = Object.freeze(['ok', 'atencao', 'falha', 'sem_leitura']);

export const STATE_LABELS = Object.freeze({
  ok: 'Tudo certo',
  atencao: 'Atenção',
  falha: 'Falha',
  sem_leitura: 'Sem leitura',
});

/** O que o Argos tinha dito, no meio da frase ("dizia: tudo certo"). */
const REPORTED_PHRASES = Object.freeze({ ok: 'tudo certo', atencao: 'atenção', falha: 'falha' });

export const KIND_LABELS = Object.freeze({
  servidor: 'Servidores',
  agente: 'Agentes',
  site: 'Sites',
  banco: 'Bancos de dados',
  automacao: 'Automações',
  backup: 'Backups',
});

export const stateLabel = (state) => STATE_LABELS[state] || STATE_LABELS.sem_leitura;
export const kindLabel = (kind) => KIND_LABELS[kind] || 'Outros';

/** Falha primeiro, depois atenção, sem leitura e por fim o que está certo. */
const STATE_RANK = Object.freeze({ falha: 0, atencao: 1, sem_leitura: 2, ok: 3 });
const rankOf = (state) => STATE_RANK[state] ?? STATE_RANK.sem_leitura;

/** Faixa de contagem na ordem da tela; o número só ganha destaque quando passa de zero. */
export function countItems(counts) {
  return INFRA_STATES.map((state) => {
    const raw = counts?.[state];
    const value = Number.isSafeInteger(raw) && raw > 0 ? raw : 0;
    return { state, label: STATE_LABELS[state], value, highlight: value > 0 };
  });
}

// --- Idade da leitura ---

const MINUTE = 60_000;

/**
 * Idade em linguagem comum a partir de checked_at e do relógio injetado:
 * "agora" (menos de 1 min, ou relógio do aparelho atrasado), "há 12 min", "há 3 h", "há 1 dia", "há 2 dias".
 * Data inválida → null.
 */
export function ageText(checkedAt, nowMs) {
  const at = typeof checkedAt === 'string' ? Date.parse(checkedAt) : NaN;
  if (!Number.isFinite(at) || !Number.isFinite(nowMs)) return null;
  const minutes = Math.floor((nowMs - at) / MINUTE);
  if (minutes < 1) return 'agora';
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'há 1 dia' : `há ${days} dias`;
}

/** "lido agora" ou "lido há 12 min"; sem data → null. */
export function readLabel(checkedAt, nowMs) {
  const age = ageText(checkedAt, nowMs);
  return age ? `lido ${age}` : null;
}

/**
 * A linha de frescor do monitor:
 * - sem leitura nenhuma: "Nenhuma leitura ainda";
 * - leitura velha (sem_leitura com stale): "Última leitura há 3 h dizia: tudo certo", em tom neutro;
 * - leitura em dia: "lido há 12 min".
 */
export function freshness(card, nowMs) {
  if (!card?.checked_at) return { kind: 'never', text: 'Nenhuma leitura ainda' };
  const age = ageText(card.checked_at, nowMs) || 'há pouco';
  if (card.state === 'sem_leitura') {
    const said = REPORTED_PHRASES[card.reported_status];
    const text = said ? `Última leitura ${age} dizia: ${said}` : `Última leitura ${age}`;
    return { kind: 'stale', text };
  }
  return { kind: 'fresh', text: `lido ${age}` };
}

/** "02/12, 14:30" no fuso de Fortaleza (a casa do João), para o histórico. */
export function readingStamp(checkedAt) {
  const at = typeof checkedAt === 'string' ? Date.parse(checkedAt) : NaN;
  if (!Number.isFinite(at)) return '';
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Fortaleza',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(at))
      .map((part) => [part.type, part.value]),
  );
  return `${parts.day}/${parts.month}, ${parts.hour}:${parts.minute}`;
}

// --- Frases em português corrido ---

/** "A", "A e B", "A, B e C". */
export function joinPt(items) {
  const list = (items || []).filter((item) => item !== null && item !== undefined && item !== '');
  if (list.length <= 1) return list.join('');
  return `${list.slice(0, -1).join(', ')} e ${list[list.length - 1]}`;
}

const norm = (text) => String(text ?? '').trim().toLocaleLowerCase('pt-BR');

function uniqueBy(list, keyOf) {
  const seen = new Set();
  const out = [];
  for (const item of list || []) {
    const key = keyOf(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/**
 * Partes da linha de impacto, para a tela montar com os negócios tocáveis:
 * [{ type: 'text', text }, { type: 'deal', deal: { id, title } }, ...].
 * "Afeta: Rise · Rede Vidal" · "Afeta: Rise e Site CDL · Rede Vidal" · "Afeta: A, B, C e mais 2 · X e Y".
 * Sem repetir: negócio repetido (mesmo id ou mesmo título) sai uma vez, e cliente com o mesmo nome de
 * um negócio já citado não aparece de novo. Sem negócio nem cliente → [] (a tela não mostra a linha).
 */
export function impactSegments(impact, { maxDeals = 3, maxClients = 3 } = {}) {
  const deals = uniqueBy(uniqueBy(impact?.deals, (deal) => deal?.id), (deal) => norm(deal?.title));
  const dealNames = new Set(deals.map((deal) => norm(deal.title)));
  const clients = uniqueBy(impact?.clients, (client) => norm(client?.name)).filter((client) => !dealNames.has(norm(client.name)));
  if (!deals.length && !clients.length) return [];

  const segments = [{ type: 'text', text: 'Afeta: ' }];
  const pushText = (text) => {
    const last = segments[segments.length - 1];
    if (last.type === 'text') last.text += text;
    else segments.push({ type: 'text', text });
  };

  const shownDeals = deals.slice(0, maxDeals);
  const moreDeals = deals.length - shownDeals.length;
  const dealSlots = [...shownDeals.map((deal) => ({ deal })), ...(moreDeals > 0 ? [{ text: `mais ${moreDeals}` }] : [])];
  dealSlots.forEach((slot, index) => {
    if (index > 0) pushText(index === dealSlots.length - 1 ? ' e ' : ', ');
    if (slot.deal) segments.push({ type: 'deal', deal: { id: slot.deal.id, title: slot.deal.title } });
    else pushText(slot.text);
  });

  if (clients.length) {
    const shown = clients.slice(0, maxClients).map((client) => client.name);
    const more = clients.length - shown.length;
    pushText(`${dealSlots.length ? ' · ' : ''}${joinPt(more > 0 ? [...shown, `mais ${more}`] : shown)}`);
  }
  return segments;
}

/** A mesma linha em texto corrido; null quando não afeta nada. */
export function impactText(impact, options) {
  const segments = impactSegments(impact, options);
  if (!segments.length) return null;
  return segments.map((segment) => (segment.type === 'deal' ? segment.deal.title : segment.text)).join('');
}

/** "Roda aqui: Agente Rise" · "Rodam aqui: Agente Rise e Gateway"; sem dependente → null. */
export function dependentsText(monitors, { max = 3 } = {}) {
  const names = uniqueBy(monitors, (monitor) => norm(monitor?.name)).map((monitor) => monitor.name);
  if (!names.length) return null;
  const shown = names.slice(0, max);
  const more = names.length - shown.length;
  const verb = names.length === 1 ? 'Roda aqui' : 'Rodam aqui';
  return `${verb}: ${joinPt(more > 0 ? [...shown, `mais ${more}`] : shown)}`;
}

// --- Monitores ---

/** Todos os monitores da visão geral da infra por chave (para achar o pai). */
export function indexMonitors(overview) {
  const map = new Map();
  for (const group of overview?.groups || []) for (const card of group.monitors || []) map.set(card.key, card);
  return map;
}

/**
 * Nome do monitor pai a partir de parent_key. Pai fora da lista (desligado, por exemplo) vira um nome
 * lido da própria chave: "servidor:vps-marcio" → "vps marcio". Sem pai → null.
 */
export function parentName(parentKey, monitorsByKey) {
  if (!parentKey || typeof parentKey !== 'string') return null;
  const found = monitorsByKey?.get?.(parentKey);
  if (found?.name) return found.name;
  const tail = parentKey.split(':').slice(1).join(' ').replace(/-/g, ' ').trim();
  return tail || parentKey;
}

/** Onde roda: "roda em VPS Hermes" quando há pai, e o host quando diz algo a mais. */
export function whereText(card, parent) {
  const parts = [];
  if (parent) parts.push(`roda em ${parent}`);
  const host = String(card?.host_label ?? '').trim();
  if (host && norm(host) !== norm(parent)) parts.push(host);
  return parts.length ? parts.join(' · ') : null;
}

/** Dentro do grupo: falha, atenção, sem leitura, tudo certo; empate fica na ordem da API. */
export function sortGroupMonitors(monitors) {
  return (monitors || [])
    .map((card, position) => ({ card, position }))
    .sort((a, b) => rankOf(a.card.state) - rankOf(b.card.state) || a.position - b.position)
    .map(({ card }) => card);
}

/** Pior estado de uma lista (para o detalhe do negócio); lista vazia → null. */
export function worstState(cards) {
  let worst = null;
  for (const card of cards || []) if (worst === null || rankOf(card.state) < rankOf(worst)) worst = card.state;
  return worst;
}

/**
 * Opções do seletor "Ligar a negócios": negócios vivos (fora do arquivo), mais os já ligados mesmo que
 * arquivados, em ordem de cliente e título. Rótulo "Título · Cliente"; produto próprio sem cliente.
 */
export function linkableDeals(deals, clients, linkedIds = []) {
  const linked = new Set(linkedIds);
  const clientName = new Map((clients || []).map((client) => [client.id, client.name]));
  const archived = (stage) => stage === 'encerrado' || stage === 'perdido';
  return (deals || [])
    .filter((deal) => !archived(deal.stage) || linked.has(deal.id))
    .map((deal) => {
      const client = deal.client_id ? clientName.get(deal.client_id) || null : null;
      return { id: deal.id, title: deal.title, client, label: client ? `${deal.title} · ${client}` : deal.title };
    })
    .sort((a, b) => {
      const ca = a.client ?? '￿';
      const cb = b.client ?? '￿';
      return ca.localeCompare(cb, 'pt-BR') || a.title.localeCompare(b.title, 'pt-BR');
    });
}

/** Mesmo conjunto de negócios, sem olhar a ordem? (o botão Salvar só acende quando mudou). */
export function sameDealSet(a, b) {
  const left = new Set(a || []);
  const right = new Set(b || []);
  if (left.size !== right.size) return false;
  for (const id of left) if (!right.has(id)) return false;
  return true;
}

/** Erros da API da infra → frase de tela. */
const ERROR_MESSAGES = Object.freeze({
  deal_not_found: 'Um dos negócios escolhidos não existe mais. Recarregue e escolha de novo.',
  invalid_deals: 'Escolha até 20 negócios, sem repetir.',
  actor_forbidden: 'Você não tem permissão para mudar este monitor.',
  not_found: 'Este monitor não existe mais.',
  empty_patch: 'Nada mudou para salvar.',
});

export function infraErrorMessage(err, fallback = 'Não deu para salvar. Tente de novo.') {
  const code = err?.body?.error;
  if (typeof code === 'string' && ERROR_MESSAGES[code]) return ERROR_MESSAGES[code];
  if (err?.kind === 'offline') return 'Sem conexão. Nada foi salvo; tente quando a rede voltar.';
  if (err?.kind === 'network') return 'A conexão caiu no meio. Confira se a mudança ficou antes de repetir.';
  if (err?.kind === 'session') return 'Sua sessão terminou. Entre de novo para continuar.';
  return fallback;
}
