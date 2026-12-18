// Regras puras da tela Negócios: abas, rótulos, grupos de estágio, retorno vencido,
// dinheiro em centavos inteiros (sem ponto flutuante) e a frase de tela para cada erro da API.
// O vocabulário da API (códigos de estágio, tipo, categoria) nunca aparece na tela: passa por aqui.

export const BUSINESS_TABS = Object.freeze([
  { id: 'resumo', label: 'Resumo' },
  { id: 'visao', label: 'Visão geral' },
  { id: 'portfolio', label: 'Portfólio' },
  { id: 'oportunidades', label: 'Oportunidades' },
  { id: 'dinheiro', label: 'Dinheiro' },
  { id: 'infra', label: 'Infra' },
  { id: 'quadro', label: 'Quadro' },
]);

export const OWNER_ONLY_BUSINESS_TABS = Object.freeze(['infra', 'quadro']);

export const DEFAULT_BUSINESS_TAB = 'visao';

/** Abas visíveis de Negócios conforme o tipo de conta (Infra e Quadro são exclusivos da conta legacy). */
export function visibleBusinessTabs({ isLegacyOwner = true } = {}) {
  if (isLegacyOwner) return BUSINESS_TABS;
  return BUSINESS_TABS.filter((tab) => !OWNER_ONLY_BUSINESS_TABS.includes(tab.id));
}

/** Aba a partir de ?aba=. Valor desconhecido, ausente ou exclusivo do dono cai na visão geral. */
export function resolveBusinessTab(value, { isLegacyOwner = true } = {}) {
  const v = String(value ?? '').trim().toLowerCase();
  const allowed = visibleBusinessTabs({ isLegacyOwner });
  return allowed.some((tab) => tab.id === v) ? v : DEFAULT_BUSINESS_TAB;
}

// --- Estágios ---

export const STAGES = Object.freeze([
  'potencial', 'prospeccao', 'negociacao', 'piloto', 'implantacao', 'operacao', 'pausado', 'encerrado', 'perdido',
]);
export const OPPORTUNITY_STAGES = Object.freeze(['potencial', 'prospeccao', 'negociacao']);
export const PORTFOLIO_STAGES = Object.freeze(['piloto', 'implantacao', 'operacao', 'pausado']);
export const ARCHIVE_STAGES = Object.freeze(['encerrado', 'perdido']);

export const STAGE_LABELS = Object.freeze({
  potencial: 'Potencial',
  prospeccao: 'Prospecção',
  negociacao: 'Negociação',
  piloto: 'Piloto',
  implantacao: 'Implantação',
  operacao: 'Operação',
  pausado: 'Pausado',
  encerrado: 'Encerrado',
  perdido: 'Perdido',
});

export const isOpportunityStage = (stage) => OPPORTUNITY_STAGES.includes(stage);
export const isPortfolioStage = (stage) => PORTFOLIO_STAGES.includes(stage);
export const isArchiveStage = (stage) => ARCHIVE_STAGES.includes(stage);

/** 'oportunidade' | 'portfolio' | 'arquivo' | null (estágio desconhecido). */
export function stageGroup(stage) {
  if (isOpportunityStage(stage)) return 'oportunidade';
  if (isPortfolioStage(stage)) return 'portfolio';
  if (isArchiveStage(stage)) return 'arquivo';
  return null;
}

export function stageLabel(stage) {
  return STAGE_LABELS[stage] || 'Sem estágio';
}

// --- Tipos, categorias e cliente ---

export const DEAL_TYPES = Object.freeze(['projeto', 'servico_recorrente', 'produto_proprio']);
export const OWN_PRODUCT = 'produto_proprio';
export const TYPE_LABELS = Object.freeze({
  projeto: 'Projeto',
  servico_recorrente: 'Serviço recorrente',
  produto_proprio: 'Produto próprio',
});

export const DEAL_CATEGORIES = Object.freeze(['agente_ia', 'site', 'software', 'cartao_digital', 'conteudo', 'outro']);
export const CATEGORY_LABELS = Object.freeze({
  agente_ia: 'Agente de IA',
  site: 'Site',
  software: 'Software',
  cartao_digital: 'Cartão digital',
  conteudo: 'Conteúdo',
  outro: 'Outro',
});

export const CLIENT_KINDS = Object.freeze(['empresa', 'pessoa']);
export const CLIENT_KIND_LABELS = Object.freeze({ empresa: 'Empresa', pessoa: 'Pessoa' });

export const CLIENT_STATUSES = Object.freeze(['prospect', 'ativo', 'encerrado']);
export const CLIENT_STATUS_LABELS = Object.freeze({
  prospect: 'Em conversa',
  ativo: 'Ativo',
  encerrado: 'Encerrado',
});

export const typeLabel = (type) => TYPE_LABELS[type] || 'Outro tipo';
export const categoryLabel = (category) => CATEGORY_LABELS[category] || 'Outro';
export const clientStatusLabel = (status) => CLIENT_STATUS_LABELS[status] || 'Sem situação';
export const clientKindLabel = (kind) => CLIENT_KIND_LABELS[kind] || '';

// --- Histórico ---

export const EVENT_KIND_LABELS = Object.freeze({
  criado: 'Criado',
  estagio: 'Estágio',
  entrega: 'Entrega',
  decisao: 'Decisão',
  nota: 'Nota',
  dinheiro: 'Dinheiro',
  incidente: 'Incidente',
});

// A sessão do navegador grava como `joao`: o dono pediu "Jota" como nome dele em toda a área Negócios.
const ACTOR_LABELS = Object.freeze({
  joao: 'Jota',
  default: 'A.N.A.',
  ana: 'A.N.A.',
  odin: 'Odin',
  duet: 'Odin',
  iris: 'Íris',
  alfred: 'Alfred',
  argos: 'Argos',
  midas: 'Midas',
  seneca: 'Sêneca',
  athena: 'Athena',
  atlas: 'Atlas',
  temis: 'Têmis',
  maia: 'Maia',
  prometeu: 'Prometeu',
  mnemosine: 'Mnemosine',
  quiron: 'Quíron',
  apolo: 'Apolo',
});

/**
 * Nome de quem gravou, o mesmo na linha do tempo, na Atividade e no filtro. Autor desconhecido sai como
 * veio; ausente devolve `fallback` (vazio por padrão).
 */
export function actorLabel(actor, fallback = '') {
  if (!actor) return fallback;
  return ACTOR_LABELS[actor] || String(actor);
}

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

/** O detalhe inclui o payload. A atividade traz apenas o resumo automático ou a nota livre. */
export function stageTransition(event) {
  if (event?.kind !== 'estagio') return null;
  const payload = parsePayload(event);
  if (STAGES.includes(payload?.from) && STAGES.includes(payload?.to)) return payload;
  const match = /^De ([a-z_]+) para ([a-z_]+)$/.exec(String(event.summary || '').trim());
  return match && STAGES.includes(match[1]) && STAGES.includes(match[2]) ? { from: match[1], to: match[2] } : null;
}

/**
 * Linha da linha do tempo. A troca de estágio sem nota vem da API como "De negociacao para
 * implantacao": a tela reescreve com os rótulos. Com nota, a nota fica e a troca vai junto.
 * O resumo de dinheiro cita o autor pelo código ("por joao"): troca pelo nome.
 */
export function describeEvent(event) {
  const kind = event?.kind;
  const label = EVENT_KIND_LABELS[kind] || 'Registro';
  const summary = String(event?.summary ?? '').trim();
  if (kind === 'estagio') {
    const payload = stageTransition(event);
    const from = payload?.from;
    const to = payload?.to;
    if (from && to) {
      const change = `${stageLabel(from)} → ${stageLabel(to)}`;
      const automatic = summary === `De ${from} para ${to}`;
      return { label, text: automatic || !summary ? change : summary, detail: automatic || !summary ? null : change };
    }
  }
  if (kind === 'dinheiro') {
    const text = summary.replace(/ por ([a-z]+)\b/, (_m, who) => ` por ${actorLabel(who)}`);
    return { label, text, detail: null };
  }
  return { label, text: summary, detail: null };
}

// --- Datas e retorno ---

/** "05/12" a partir de AAAA-MM-DD; "05/12/25" quando o ano difere do de referência. */
export function formatDueDate(ymd, todayYmd = '') {
  if (!ymd || typeof ymd !== 'string') return '';
  const [y, m, d] = ymd.split('-');
  if (!y || !m || !d) return '';
  const sameYear = !todayYmd || String(todayYmd).slice(0, 4) === y;
  return sameYear ? `${d}/${m}` : `${d}/${m}/${y.slice(2)}`;
}

/** Retorno vencido: só em estágio comercial, com data marcada e antes de hoje (data injetada). */
export function isFollowupOverdue(deal, todayYmd) {
  if (!deal || !isOpportunityStage(deal.stage)) return false;
  const due = deal.next_step_due;
  if (!due || typeof due !== 'string' || !todayYmd) return false;
  return due < todayYmd;
}

// --- Dinheiro: centavos inteiros, nunca ponto flutuante ---

const PLAIN_REAIS = /^(\d+)(?:,(\d{1,2}))?$/;
const GROUPED_REAIS = /^(\d{1,3}(?:\.\d{3})+)(?:,(\d{1,2}))?$/;

/**
 * Reais digitados → centavos inteiros.
 * "1.500,00" → 150000 · "1500" → 150000 · "1500,5" → 150050 · "" ou " " → null (campo limpo).
 * Inválido ("abc", "-10", "12,345", "12.50") → { ok: false }: nunca vira zero.
 * @returns {{ ok: true, cents: number|null } | { ok: false }}
 */
export function parseReaisToCents(raw) {
  if (raw === null || raw === undefined) return { ok: true, cents: null };
  const text = String(raw).replace(/^\s*R\$\s*/i, '').trim();
  if (text === '') return { ok: true, cents: null };
  const match = PLAIN_REAIS.exec(text) || GROUPED_REAIS.exec(text);
  if (!match) return { ok: false };
  const whole = match[1].replace(/\./g, '').replace(/^0+(?=\d)/, '');
  const fraction = (match[2] || '').padEnd(2, '0');
  const digits = `${whole}${fraction}`.replace(/^0+(?=\d)/, '');
  const cents = Number(digits);
  if (!Number.isSafeInteger(cents)) return { ok: false };
  return { ok: true, cents };
}

function groupThousands(digits) {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** Centavos → "1.500,00" (texto do campo; null vira vazio). */
export function centsToInput(cents) {
  if (!Number.isSafeInteger(cents) || cents < 0) return '';
  const text = String(cents).padStart(3, '0');
  return `${groupThousands(text.slice(0, -2))},${text.slice(-2)}`;
}

export const MONEY_MASK = 'R$ •••••';

/** Centavos → "R$ 1.500,00"; com valores ocultos, a máscara. null (sem dado) → null. */
export function formatCents(cents, hidden = false) {
  if (cents === null || cents === undefined) return null;
  if (!Number.isSafeInteger(cents) || cents < 0) return null;
  if (hidden) return MONEY_MASK;
  return `R$ ${centsToInput(cents)}`;
}

/** Inteiro não negativo digitado (meses). Vazio → null; inválido → { ok: false }. */
export function parseWholeNumber(raw) {
  const text = String(raw ?? '').trim();
  if (text === '') return { ok: true, value: null };
  if (!/^\d+$/.test(text)) return { ok: false };
  const value = Number(text);
  return Number.isSafeInteger(value) ? { ok: true, value } : { ok: false };
}

const MONEY_FIELDS = ['est_value_cents', 'setup_total_cents', 'monthly_cents', 'contract_start', 'contract_months', 'terms_note'];

/** Tem algum valor combinado? (selo "a confirmar" só aparece com valor). */
export function hasMoney(deal) {
  if (!deal) return false;
  return MONEY_FIELDS.some((field) => deal[field] !== null && deal[field] !== undefined && deal[field] !== '');
}

export function needsMoneyConfirmation(deal) {
  return hasMoney(deal) && Number(deal.money_confirmed) === 0;
}

// --- Erros da API → frase de tela ---

export const REVISION_CHANGED = 'REVISION_CHANGED';

const ERROR_MESSAGES = Object.freeze({
  REVISION_CHANGED: 'Este registro mudou em outro lugar. Os dados foram recarregados e o que você digitou ficou aqui: confira e salve de novo.',
  SLUG_TAKEN: 'Já existe um registro com esse nome. Use um nome um pouco diferente.',
  MONEY_CONFIRMED: 'Estes valores já foram confirmados e não mudam por aqui.',
  ACTOR_REQUIRED: 'A gravação foi recusada porque o autor não foi identificado.',
  money_confirm_forbidden: 'Só você, pela sessão, confirma valores.',
  lost_reason_required: 'Diga o motivo antes de marcar como Perdido.',
  lost_reason_only_lost: 'O motivo só vale para negócio perdido.',
  client_not_found: 'Escolha um cliente da lista.',
  client_must_be_null: 'Produto próprio não tem cliente.',
  frente_not_found: 'Essa frente não existe mais. Escolha outra ou deixe sem frente.',
  same_stage: 'O negócio já está nesse estágio.',
  empty_patch: 'Nada mudou para salvar.',
  stage_not_patchable: 'O estágio muda pelo seletor de estágio.',
  stage_managed_field: 'Esse dado muda pelo seletor de estágio.',
  slug_immutable: 'Esse dado não muda depois de criado.',
  name_required: 'Informe o nome do cliente.',
  title_required: 'Informe o título.',
  summary_required: 'Escreva a nota antes de registrar.',
  invalid_kind: 'Escolha se o cliente é empresa ou pessoa.',
  invalid_status: 'Escolha a situação do cliente.',
  invalid_type: 'Escolha o tipo.',
  invalid_category: 'Escolha a categoria.',
  invalid_stage: 'Escolha um estágio da lista.',
  invalid_cents: 'Algum valor está inválido. Use só números, como 1.500,00.',
  invalid_hours: 'Alguma quantidade de horas está inválida.',
  invalid_date: 'Alguma data está inválida.',
  invalid_text: 'Algum campo de texto está inválido.',
  invalid_slug: 'Não deu para criar o registro com esse nome. Tente outro nome.',
  invalid_sort_order: 'A ordem informada é inválida.',
  invalid_event_kind: 'Esse tipo de registro não pode ser criado aqui.',
  entity_not_found: 'Esse registro não existe mais.',
  not_found: 'Esse registro não existe mais.',
  expected_revision_required: 'A tela perdeu a versão do registro. Feche e abra de novo.',
  unknown_field: 'A tela mandou um dado que não é aceito. Recarregue a página e tente de novo.',
  invalid_body: 'A tela mandou dados num formato inválido. Recarregue a página.',
  internal_error: 'O servidor falhou e nada foi gravado. Tente de novo.',
});

const NETWORK_MESSAGES = Object.freeze({
  offline: 'Sem conexão. Nada foi salvo; tente quando a rede voltar.',
  network: 'A conexão caiu no meio. Confira se a mudança ficou antes de repetir.',
  session: 'Sua sessão terminou. Entre de novo para continuar.',
  forbidden: 'Você não tem permissão para alterar isso.',
  server: 'O servidor falhou e nada foi gravado. Tente de novo.',
});

/** Código de erro da resposta da API (corpo `{ error, message }`). */
export function businessErrorCode(err) {
  const code = err?.body?.error;
  return typeof code === 'string' && code ? code : null;
}

export const isRevisionConflict = (err) => businessErrorCode(err) === REVISION_CHANGED;

// Frase da API que cita nome de campo (snake_case) ou caminho de rota não vai para a tela.
const TECHNICAL_TEXT = /[a-z]+_[a-z]+|\/[a-z]+\/|\b(?:slug|id|null|stage|deal|POST|PATCH)\b/;

/** Frase de tela para uma falha da API: tradução do código, senão a mensagem limpa, senão a causa. */
export function businessErrorMessage(err, fallback = 'Não deu para salvar. Tente de novo.') {
  const code = businessErrorCode(err);
  if (code && ERROR_MESSAGES[code]) return ERROR_MESSAGES[code];
  const kind = err?.kind;
  if (kind && NETWORK_MESSAGES[kind] && kind !== 'server') return NETWORK_MESSAGES[kind];
  const message = typeof err?.body?.message === 'string' ? err.body.message.trim() : '';
  if (message && !TECHNICAL_TEXT.test(message)) return message;
  if (kind && NETWORK_MESSAGES[kind]) return NETWORK_MESSAGES[kind];
  return fallback;
}

// --- Montagem das listas ---

const byTitle = (a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'pt-BR');

/** Oportunidades por estágio, na ordem Potencial, Prospecção, Negociação; vencidos primeiro. */
export function opportunityColumns(overview) {
  const source = overview?.opportunities || {};
  return OPPORTUNITY_STAGES.map((stage) => {
    const items = Array.isArray(source[stage]) ? [...source[stage]] : [];
    items.sort((a, b) => {
      if (Boolean(a.followup_overdue) !== Boolean(b.followup_overdue)) return a.followup_overdue ? -1 : 1;
      const da = a.next_step_due || '9999-99-99';
      const db = b.next_step_due || '9999-99-99';
      if (da !== db) return da < db ? -1 : 1;
      return byTitle(a, b);
    });
    return { stage, label: STAGE_LABELS[stage], items };
  });
}

/** Quantos negócios a visão geral conhece (portfólio, produtos próprios, oportunidades, arquivo). */
export function countKnownDeals(overview) {
  if (!overview) return 0;
  const groups = overview.portfolio?.clients || [];
  const inPortfolio = groups.reduce((sum, group) => sum + (group.deals?.length || 0), 0);
  const own = overview.portfolio?.own?.length || 0;
  const opportunities = OPPORTUNITY_STAGES.reduce((sum, stage) => sum + (overview.opportunities?.[stage]?.length || 0), 0);
  return inPortfolio + own + opportunities + (overview.counts?.archived || 0);
}

/** Página inteira vazia: leitura concluída, nenhum cliente e nenhum negócio. */
export function isBusinessEmpty(overview, clients) {
  if (!overview || !Array.isArray(clients)) return false;
  return clients.length === 0 && countKnownDeals(overview) === 0;
}

/**
 * Arquivo (encerrados e perdidos) agrupado como o portfólio: por cliente em ordem de nome,
 * e o grupo de produtos próprios à parte.
 */
export function groupArchive(deals, clients) {
  const clientById = new Map((clients || []).map((client) => [client.id, client]));
  const groups = new Map();
  const own = [];
  for (const deal of deals || []) {
    if (!isArchiveStage(deal.stage)) continue;
    if (deal.type === OWN_PRODUCT || !deal.client_id) {
      own.push(deal);
      continue;
    }
    const client = clientById.get(deal.client_id);
    const key = deal.client_id;
    if (!groups.has(key)) {
      groups.set(key, { client: client ? { id: client.id, name: client.name, status: client.status } : { id: key, name: 'Cliente', status: null }, deals: [] });
    }
    groups.get(key).deals.push(deal);
  }
  const list = [...groups.values()].sort((a, b) => a.client.name.localeCompare(b.client.name, 'pt-BR'));
  list.forEach((group) => group.deals.sort(byTitle));
  own.sort(byTitle);
  return { clients: list, own };
}

/** Clientes sem negócio no portfólio (ainda só conversa, ou já encerrados): continuam alcançáveis. */
export function clientsOutsidePortfolio(clients, overview) {
  const inPortfolio = new Set((overview?.portfolio?.clients || []).map((group) => group.client?.id));
  return (clients || [])
    .filter((client) => !inPortfolio.has(client.id))
    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'pt-BR'));
}

/** Diferença entre o formulário e a foto do registro ao abrir a edição: só o que o João mudou. */
export function changedFields(snapshot, next) {
  const out = {};
  for (const [key, value] of Object.entries(next || {})) {
    const before = snapshot?.[key] ?? null;
    const after = value ?? null;
    if (before !== after) out[key] = after;
  }
  return out;
}
