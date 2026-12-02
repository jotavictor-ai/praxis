/**
 * Vocabulário e validação do Mission Control (negócios). Tudo que vem do corpo passa por aqui antes
 * de chegar ao storage: tipo à risca, `null` explícito limpa, campo ausente não entra.
 * Erros de validação saem como `{ error: '<codigo>', message: '<frase em português>' }`.
 */
export const CLIENT_KINDS = Object.freeze(['empresa', 'pessoa']);
export const CLIENT_STATUSES = Object.freeze(['prospect', 'ativo', 'encerrado']);
export const DEAL_TYPES = Object.freeze(['projeto', 'servico_recorrente', 'produto_proprio']);
export const DEAL_CATEGORIES = Object.freeze(['agente_ia', 'site', 'software', 'cartao_digital', 'conteudo', 'outro']);
export const STAGES = Object.freeze(['potencial', 'prospeccao', 'negociacao', 'piloto', 'implantacao', 'operacao', 'pausado', 'encerrado', 'perdido']);
export const COMMERCIAL_STAGES = Object.freeze(['potencial', 'prospeccao', 'negociacao']);
export const PORTFOLIO_STAGES = Object.freeze(['piloto', 'implantacao', 'operacao', 'pausado']);
export const ARCHIVE_STAGES = Object.freeze(['encerrado', 'perdido']);
/** Primeira entrada num destes estágios marca `started_on`. */
export const STARTED_STAGES = Object.freeze(['piloto', 'implantacao', 'operacao']);
export const EVENT_ENTITIES = Object.freeze(['client', 'deal']);
export const EVENT_KINDS = Object.freeze(['criado', 'estagio', 'entrega', 'decisao', 'nota', 'dinheiro', 'incidente']);
/** `criado` e `estagio` nascem só da gravação que os causa; os outros também entram à mão. */
export const MANUAL_EVENT_KINDS = Object.freeze(['entrega', 'decisao', 'nota', 'dinheiro', 'incidente']);
export const MONEY_FIELDS = Object.freeze(['est_value_cents', 'setup_total_cents', 'monthly_cents', 'contract_start', 'contract_months', 'terms_note']);
const MONEY_LABELS = {
  est_value_cents: 'valor estimado', setup_total_cents: 'implantação', monthly_cents: 'mensalidade',
  contract_start: 'início do contrato', contract_months: 'meses de contrato', terms_note: 'condições', money_confirmed: 'confirmação',
};

export class BusinessError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.name = 'BusinessError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}
export const invalid = (code, message) => new BusinessError(400, code, message);

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SLUG_MAX = 80;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Slug a partir do nome: sem acento, minúsculas, números e hífen. */
export function slugify(value) {
  return String(value).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, SLUG_MAX).replace(/-+$/, '');
}

/** Slug informado (conferido como veio) ou gerado do nome quando ausente. */
export function pickSlug(body, fallbackText) {
  const given = Object.hasOwn(body, 'slug') && body.slug !== null && body.slug !== undefined;
  const slug = given ? body.slug : slugify(fallbackText);
  if (typeof slug !== 'string' || !SLUG.test(slug) || slug.length > SLUG_MAX) {
    throw invalid('invalid_slug', given
      ? 'Slug inválido: use só letras minúsculas, números e hífen (até 80 caracteres)'
      : 'Não foi possível gerar o slug a partir do nome: informe um slug');
  }
  return slug;
}

export function rejectUnknown(body, allowed) {
  for (const key of Object.keys(body)) {
    if (!allowed.includes(key)) throw invalid('unknown_field', `Campo desconhecido: ${key}`);
  }
}

export function plainBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('invalid_body', 'O corpo precisa ser um objeto JSON');
  return body;
}

/** Texto opcional: `null` ou texto; espaço nas pontas sai e texto vazio vira `null`. */
export function optionalText(value, field) {
  if (value === null) return null;
  if (typeof value !== 'string') throw invalid('invalid_text', `${field} precisa ser texto ou null`);
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

export function requiredText(value, code, message) {
  if (typeof value !== 'string' || !value.trim()) throw invalid(code, message);
  return value.trim();
}

export function oneOf(value, list, code, label) {
  if (typeof value !== 'string' || !list.includes(value)) throw invalid(code, `${label} inválido: use ${list.join(', ')}`);
  return value;
}

/** Centavos e meses: inteiro não negativo ou `null`. Fração, texto ou negativo é recusado. */
export function cents(value, field) {
  if (value === null) return null;
  if (!Number.isSafeInteger(value) || value < 0) throw invalid('invalid_cents', `${field} precisa ser inteiro não negativo (centavos) ou null`);
  return value;
}

/** Horas: número não negativo ou `null`. */
export function hours(value, field) {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw invalid('invalid_hours', `${field} precisa ser número não negativo ou null`);
  return value;
}

export function isDate(value) {
  const match = typeof value === 'string' ? DATE.exec(value) : null;
  if (!match) return false;
  const [y, m, d] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** Data do calendário `AAAA-MM-DD` ou `null`. */
export function optionalDate(value, field) {
  if (value === null) return null;
  if (!isDate(value)) throw invalid('invalid_date', `${field} precisa ser uma data AAAA-MM-DD válida ou null`);
  return value;
}

export function sortOrder(value) {
  if (value === null) return null;
  if (!Number.isSafeInteger(value)) throw invalid('invalid_sort_order', 'sort_order precisa ser inteiro ou null');
  return value;
}

export function expectedRevision(body) {
  const value = body.expected_revision;
  if (!Number.isSafeInteger(value) || value < 0) throw invalid('expected_revision_required', 'Informe expected_revision (a revisão que você leu)');
  return value;
}

export function moneySummary(fields, actor) {
  return `Dinheiro alterado por ${actor}: ${fields.map((field) => MONEY_LABELS[field] ?? field).join(', ')}`;
}

/** Limite da Atividade: inteiro de 1 a 100 (padrão 30). */
export function activityLimit(raw) {
  if (raw === undefined) return 30;
  const value = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(value) || value < 1 || value > 100) throw invalid('invalid_limit', 'limit precisa ser inteiro de 1 a 100');
  return value;
}

const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
/** Cursor da Atividade: o `created_at` do último item da página anterior, no formato gravado (ISO com milissegundos, UTC). */
export function activityCursor(raw) {
  if (raw === undefined) return null;
  const valid = typeof raw === 'string' && STAMP.test(raw) && !Number.isNaN(Date.parse(raw)) && new Date(raw).toISOString() === raw;
  if (!valid) throw invalid('invalid_before', 'before precisa ser o created_at do último item da página anterior (ex.: 2026-12-02T10:00:00.000Z)');
  return raw;
}

/** Limite de leitura de eventos: inteiro de 1 a 200 (padrão 50). */
export function eventLimit(raw) {
  if (raw === undefined) return 50;
  const value = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(value) || value < 1 || value > 200) throw invalid('invalid_limit', 'limit precisa ser inteiro de 1 a 200');
  return value;
}
