/**
 * Mission Control, fase 3A: dinheiro do negócio (parcelas, custos, rateio, envio do Midas e resumo do mês)
 * sobre a camada assíncrona (`storage`). Dinheiro em centavos inteiros; sem dado é `null`, nunca zero.
 *
 * Envio do Midas (`ingestMidas`), no padrão do envio bancário (`services/finance/ingest.js`):
 * - Tudo ou nada: o lote inteiro é conferido (formato, negócios existentes, rateio, chave repetida) antes
 *   da primeira escrita; um problema recusa tudo com 400 e a lista (lista, índice, motivo).
 * - Dentro da transação, toda a leitura vem primeiro, a decisão sai num plano em memória e só então as
 *   escritas, já validadas pelas mesmas regras do storage (Firestore não lê depois de escrever).
 * - Idempotente: parcela casa por `external_ref` (e, sem parcela com esse id, pela parcela sem id do mesmo
 *   negócio, tipo e vencimento); sem `external_ref`, por negócio, tipo e vencimento. Custo casa por `key`,
 *   negócio por `slug`. Nada mudou = nada gravado (nem `updated_at`).
 * - Concorrência: o plano é refeito dentro de cada transação. No SQLite as transações da conta são
 *   enfileiradas; no Firestore, dois envios iguais disputam os mesmos documentos (sequência de inserção,
 *   negócio) e um deles é refeito pelo `runTransaction` já enxergando o que o outro gravou.
 * - Tamanho do commit: no SQLite tudo vai numa transação. No Firestore, até `chunkWeight` escritas (padrão
 *   450, abaixo do limite de 500 por commit) vai num commit só; acima disso as escritas saem em commits
 *   seguintes, cada um replanejando sobre o que já foi gravado, com parcelas e custos primeiro e os
 *   negócios (valores e eventos) por último. Reenviar o mesmo lote completa o que faltar.
 *
 * Valor confirmado pelo João (`money_confirmed = 1`): campo de dinheiro com valor DIFERENTE do gravado não
 * muda; o negócio entra em `held` e ganha um evento `dinheiro` com os campos e os valores propostos (o
 * mesmo valor proposto de novo não repete o evento). Sem confirmação, vale a regra da fase 1.
 */
import { randomUUID } from 'node:crypto';
import { allocationId } from '../../storage/sqlite/businessMoneyTables.js';
import { DOMAINS as MONEY_DOMAINS } from '../../storage/domains/businessMoney.js';
import { DOMAINS as BUSINESS_DOMAINS } from '../../storage/domains/business.js';
import {
  BusinessError, invalid, MONEY_FIELDS, plainBody, rejectUnknown, optionalText, requiredText, oneOf, cents, hours,
  optionalDate, isDate, moneySummary,
} from './rules.js';

export const RECEIVABLE_KINDS = Object.freeze(['implantacao', 'mensalidade', 'avulso']);
export const RECEIVABLE_STATUSES = Object.freeze(['prevista', 'cobrada', 'recebida', 'cancelada', 'a_conferir']);
/** Em aberto: entram em "a receber"; vencidas antes de hoje são "atrasadas" (calculado na leitura). */
export const OPEN_STATUSES = Object.freeze(['prevista', 'cobrada']);
export const COST_CADENCES = Object.freeze(['mensal', 'anual', 'avulso']);
export const COST_CATEGORIES = Object.freeze(['infra', 'ia', 'ferramenta', 'imposto', 'outro']);
export const BATCH_LIMITS = Object.freeze({ deals: 200, receivables: 500, costs: 200, allocations: 1000 });
export const FULL_SHARE_BPS = 10000;

const LISTS = ['deals', 'receivables', 'costs'];
const DEAL_ITEM_FIELDS = ['est_value_cents', 'setup_total_cents', 'monthly_cents', 'contract_start', 'contract_months', 'terms_note', 'hours_setup', 'hours_support_month'];
const RECEIVABLE_OPTIONAL = ['description', 'received_on', 'method', 'external_ref'];
const COST_KEY = /^[a-z0-9]+(?:[-_.][a-z0-9]+)*$/;
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const TEXT_MAX = 500;
const DEFAULT_CHUNK_WEIGHT = 450;
/** Documentos de sequência (um por tabela criada) gravados num commit do Firestore. */
const SEQUENCE_WRITES = 4;
const MAX_COMMITS = 200;

const has = (body, key) => Object.hasOwn(body, key);
const naturalKey = (dealId, kind, dueOn) => JSON.stringify([dealId, kind, dueOn]);

function invalidBatch(problems) {
  const order = (list) => (LISTS.includes(list) ? LISTS.indexOf(list) + 1 : 0);
  const sorted = [...problems].sort((a, b) => order(a.list) - order(b.list) || (a.index ?? -1) - (b.index ?? -1));
  return new BusinessError(400, 'invalid_batch', `Lote recusado (${sorted.length} problema${sorted.length > 1 ? 's' : ''}): nada foi gravado`, { problems: sorted });
}

function boundedText(value, field) {
  const text = optionalText(value, field);
  if (text !== null && text.length > TEXT_MAX) throw invalid('text_too_long', `${field} passa de ${TEXT_MAX} caracteres`);
  return text;
}

function plainItem(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) throw invalid('invalid_item', 'O item precisa ser um objeto JSON');
  return item;
}

function requiredDate(value, field) {
  if (!isDate(value)) throw invalid('invalid_date', `${field} precisa ser uma data AAAA-MM-DD válida`);
  return value;
}

function requiredCents(body, field) {
  if (!has(body, field) || body[field] === null) throw invalid('invalid_cents', `Informe ${field} (inteiro em centavos)`);
  return cents(body[field], field);
}

// --- Itens do lote (sem banco) ---

function parseDealItem(item) {
  const input = plainItem(item);
  rejectUnknown(input, ['slug', ...DEAL_ITEM_FIELDS]);
  const slug = requiredText(input.slug, 'slug_required', 'Informe o slug do negócio');
  const fields = {};
  for (const field of DEAL_ITEM_FIELDS) {
    if (!has(input, field)) continue;
    const value = input[field];
    if (field === 'contract_start') fields[field] = optionalDate(value, field);
    else if (field === 'terms_note') fields[field] = boundedText(value, field);
    else if (field.startsWith('hours_')) fields[field] = hours(value, field);
    else fields[field] = cents(value, field);
  }
  return { slug, fields };
}

function parseReceivableItem(item) {
  const input = plainItem(item);
  rejectUnknown(input, ['deal_slug', 'kind', 'amount_cents', 'due_on', 'status', ...RECEIVABLE_OPTIONAL]);
  const dealSlug = requiredText(input.deal_slug, 'deal_required', 'Informe deal_slug');
  const fields = {
    kind: oneOf(input.kind, RECEIVABLE_KINDS, 'invalid_kind', 'Tipo da parcela (kind)'),
    amount_cents: requiredCents(input, 'amount_cents'),
    due_on: requiredDate(input.due_on, 'due_on'),
    status: oneOf(input.status, RECEIVABLE_STATUSES, 'invalid_status', 'Situação da parcela (status)'),
  };
  if (has(input, 'description')) fields.description = boundedText(input.description, 'description');
  if (has(input, 'received_on')) fields.received_on = optionalDate(input.received_on, 'received_on');
  if (has(input, 'method')) fields.method = boundedText(input.method, 'method');
  if (has(input, 'external_ref')) {
    fields.external_ref = optionalText(input.external_ref, 'external_ref');
    if (fields.external_ref !== null && fields.external_ref.length > 200) throw invalid('text_too_long', 'external_ref passa de 200 caracteres');
  }
  return { dealSlug, fields };
}

function parseShare(value) {
  if (!Number.isSafeInteger(value) || value < 1 || value > FULL_SHARE_BPS) {
    throw invalid('invalid_share', `share_bps precisa ser inteiro de 1 a ${FULL_SHARE_BPS} (pontos-base: 10000 = 100%)`);
  }
  return value;
}

/** Rateio de um custo: lista de { ref, share_bps }, sem negócio repetido e somando até 100%. */
function parseAllocations(value, refField) {
  if (!Array.isArray(value)) throw invalid('invalid_allocations', 'allocations precisa ser uma lista');
  if (value.length > BATCH_LIMITS.deals) throw invalid('invalid_allocations', `Rateio com mais de ${BATCH_LIMITS.deals} negócios`);
  const seen = new Set();
  let total = 0;
  const list = value.map((entry) => {
    const input = plainItem(entry);
    rejectUnknown(input, [refField, 'share_bps']);
    const ref = requiredText(input[refField], 'deal_required', `Informe ${refField} em cada rateio`);
    if (seen.has(ref)) throw invalid('allocation_repeated', `Negócio repetido no rateio: ${ref}`);
    seen.add(ref);
    const share = parseShare(input.share_bps);
    total += share;
    return { ref, share_bps: share };
  });
  if (total > FULL_SHARE_BPS) {
    throw invalid('allocation_over_full', `Rateio soma ${total} pontos-base: passa de 100% (${FULL_SHARE_BPS})`);
  }
  return list;
}

function parseCostItem(item) {
  const input = plainItem(item);
  rejectUnknown(input, ['key', 'name', 'amount_cents', 'cadence', 'incurred_on', 'category', 'paid_by', 'active', 'note', 'allocations']);
  const key = requiredText(input.key, 'key_required', 'Informe a key do custo');
  if (!COST_KEY.test(key) || key.length > 80) throw invalid('invalid_key', 'key inválida: use letras minúsculas, números, ponto, hífen ou sublinhado (até 80)');
  if (!has(input, 'amount_cents')) throw invalid('invalid_cents', 'Informe amount_cents (inteiro em centavos ou null quando sem dado)');
  const fields = {
    name: requiredText(input.name, 'name_required', 'Informe o nome do custo'),
    amount_cents: cents(input.amount_cents, 'amount_cents'),
    cadence: oneOf(input.cadence, COST_CADENCES, 'invalid_cadence', 'Cadência (cadence)'),
    category: oneOf(input.category, COST_CATEGORIES, 'invalid_category', 'Categoria do custo (category)'),
  };
  if (fields.name.length > TEXT_MAX) throw invalid('text_too_long', `name passa de ${TEXT_MAX} caracteres`);
  if (has(input, 'incurred_on')) fields.incurred_on = optionalDate(input.incurred_on, 'incurred_on');
  if (has(input, 'paid_by')) fields.paid_by = boundedText(input.paid_by, 'paid_by');
  if (has(input, 'note')) fields.note = boundedText(input.note, 'note');
  if (has(input, 'active')) {
    const value = input.active;
    if (![0, 1, true, false].includes(value)) throw invalid('invalid_active', 'active precisa ser 0 ou 1');
    fields.active = value === true || value === 1 ? 1 : 0;
  }
  const allocations = has(input, 'allocations') ? parseAllocations(input.allocations, 'deal_slug') : undefined;
  return { key, fields, allocations };
}

/** Formato do lote inteiro, sem banco. Limites estourados saem na hora; o resto vira lista de problemas. */
function parseBatch(body) {
  const input = plainBody(body);
  for (const list of LISTS) {
    if (Array.isArray(input[list]) && input[list].length > BATCH_LIMITS[list]) {
      throw new BusinessError(400, 'batch_too_large', `Lote grande demais: até ${BATCH_LIMITS[list]} itens em ${list} (veio ${input[list].length})`);
    }
  }
  const allocationCount = (Array.isArray(input.costs) ? input.costs : [])
    .reduce((sum, cost) => sum + (Array.isArray(cost?.allocations) ? cost.allocations.length : 0), 0);
  if (allocationCount > BATCH_LIMITS.allocations) {
    throw new BusinessError(400, 'batch_too_large', `Lote grande demais: até ${BATCH_LIMITS.allocations} rateios no total (veio ${allocationCount})`);
  }
  const problems = [];
  const problem = (list, index, reason) => problems.push({ list, index, reason });
  for (const key of Object.keys(input)) if (!['generated_at', ...LISTS].includes(key)) problem('lote', null, `Campo desconhecido: ${key}`);
  if (typeof input.generated_at !== 'string' || !ISO_DATETIME.test(input.generated_at) || Number.isNaN(Date.parse(input.generated_at))) {
    problem('lote', null, 'generated_at precisa ser data e hora ISO (ex.: 2026-12-10T12:00:00Z)');
  }
  const items = {};
  for (const list of LISTS) {
    if (has(input, list) && !Array.isArray(input[list])) problem('lote', null, `${list} precisa ser uma lista`);
    items[list] = Array.isArray(input[list]) ? input[list] : [];
  }
  const parse = (list, parser) => items[list].map((item, index) => {
    try { return parser(item); } catch (error) {
      if (!(error instanceof BusinessError)) throw error;
      problem(list, index, error.message);
      return null;
    }
  });
  const deals = parse('deals', parseDealItem);
  const receivables = parse('receivables', parseReceivableItem);
  const costs = parse('costs', parseCostItem);

  // Chave repetida dentro do lote: o item que repete é o recusado.
  const seenSlugs = new Set();
  deals.forEach((item, index) => {
    if (!item) return;
    if (seenSlugs.has(item.slug)) problem('deals', index, `Negócio repetido no lote: ${item.slug}`);
    seenSlugs.add(item.slug);
  });
  const seenRefs = new Set(), seenNatural = new Map();
  receivables.forEach((item, index) => {
    if (!item) return;
    const ref = item.fields.external_ref ?? null;
    const natural = naturalKey(item.dealSlug, item.fields.kind, item.fields.due_on);
    const earlier = seenNatural.get(natural);
    if (ref !== null && seenRefs.has(ref)) problem('receivables', index, `external_ref repetido no lote: ${ref}`);
    // Sem external_ref a parcela é achada pelo negócio, tipo e vencimento: esse trio não pode repetir.
    else if (earlier && (ref === null || earlier.some((other) => other === null))) {
      problem('receivables', index, 'Parcela repetida no lote: mesmo negócio, tipo e vencimento de outro item (mande external_ref para diferenciar)');
    }
    if (ref !== null) seenRefs.add(ref);
    seenNatural.set(natural, [...(earlier ?? []), ref]);
  });
  const seenKeys = new Set();
  costs.forEach((item, index) => {
    if (!item) return;
    if (seenKeys.has(item.key)) problem('costs', index, `Custo repetido no lote: ${item.key}`);
    seenKeys.add(item.key);
  });
  return { problems, deals, receivables, costs };
}

/** Valor do custo no mês (`AAAA-MM`): `null` = sem dado; 0 = não entra no mês. */
export function costMonthCents(cost, month) {
  if (cost.active !== 1) return 0;
  if (cost.cadence === 'avulso' && (cost.incurred_on ?? '').slice(0, 7) !== month) return 0;
  if (cost.amount_cents === null) return null;
  if (cost.cadence === 'anual') return Math.round(cost.amount_cents / 12);
  return cost.amount_cents;
}

/** O custo pesa no mês (ativo e, se avulso, do mês). */
export const costApplies = (cost, month) => cost.active === 1 && (cost.cadence !== 'avulso' || (cost.incurred_on ?? '').slice(0, 7) === month);

/** Parte do custo do mês que cabe a um rateio, arredondada ao centavo por rateio. */
export const allocatedCents = (monthCents, shareBps) => Math.round((monthCents * shareBps) / FULL_SHARE_BPS);

export function createBusinessMoneyService({ storage, today, now = () => new Date(), newId = randomUUID, chunkWeight = DEFAULT_CHUNK_WEIGHT }) {
  for (const name of ['bizDeals', 'bizClients', 'bizEvents', 'bizReceivables', 'bizCosts', 'bizCostAllocations', 'bizMoneyEvents']) {
    if (!storage?.[name]) throw new TypeError('business money service requires storage');
  }
  if (typeof storage.transaction !== 'function') throw new TypeError('business money service requires storage');
  if (typeof today !== 'function') throw new TypeError('business money service requires today()');
  if (!Number.isSafeInteger(chunkWeight) || chunkWeight < 10) throw new TypeError('chunkWeight inválido');
  const specs = Object.fromEntries([...MONEY_DOMAINS, ...BUSINESS_DOMAINS].map((domain) => [domain.name, domain.spec()]));

  function eventRow({ dealId, summary, actor, payload, day, stamp }) {
    return {
      id: newId(), entity_type: 'deal', entity_id: dealId, kind: 'dinheiro', summary, actor,
      payload_json: JSON.stringify(payload), date: day, created_at: stamp,
    };
  }

  /** Diferenças entre o que o item manda e a linha gravada (só os campos presentes no item). */
  function diff(row, desired) {
    return Object.fromEntries(Object.entries(desired).filter(([field, value]) => row[field] !== value));
  }

  /** Lê tudo e decide. Devolve a resposta e as operações de escrita, na ordem do commit. Não grava. */
  async function plan(tx, parsed, actor, stamp, day) {
    const [deals, receivables, costs, allocations] = [
      await tx.bizDeals.list(), await tx.bizReceivables.list(), await tx.bizCosts.list(), await tx.bizCostAllocations.list(),
    ];
    const problems = [...parsed.problems];
    const problem = (list, index, reason) => problems.push({ list, index, reason });
    const dealBySlug = new Map(deals.map((deal) => [deal.slug, deal]));
    const dealOf = (slug, list, index, where = '') => {
      const deal = dealBySlug.get(slug);
      if (!deal) problem(list, index, `Negócio não encontrado${where}: ${slug}`);
      return deal ?? null;
    };

    const ops = { receivables: [], costs: [], allocations: [], deals: [], events: [] };
    const result = {
      deals: { updated: 0, unchanged: 0, held: 0 },
      receivables: { created: 0, updated: 0, unchanged: 0 },
      costs: { created: 0, updated: 0, unchanged: 0 },
      held: [],
    };

    // ── parcelas ──
    const byRef = new Map(receivables.filter((row) => row.external_ref !== null).map((row) => [row.external_ref, row]));
    const byNatural = new Map();
    for (const row of receivables) {
      const key = naturalKey(row.deal_id, row.kind, row.due_on);
      byNatural.set(key, [...(byNatural.get(key) ?? []), row]);
    }
    const claimed = new Map();
    parsed.receivables.forEach((item, index) => {
      if (!item) return;
      const deal = dealOf(item.dealSlug, 'receivables', index);
      if (!deal) return;
      const ref = item.fields.external_ref;
      const natural = byNatural.get(naturalKey(deal.id, item.fields.kind, item.fields.due_on)) ?? [];
      let row = null;
      if (typeof ref === 'string') {
        row = byRef.get(ref) ?? null;
        if (!row) {
          const free = natural.filter((candidate) => candidate.external_ref === null);
          if (free.length > 1) return problem('receivables', index, 'Mais de uma parcela gravada sem external_ref com o mesmo negócio, tipo e vencimento');
          row = free[0] ?? null;
        }
      } else if (natural.length > 1) {
        return problem('receivables', index, 'Mais de uma parcela gravada com o mesmo negócio, tipo e vencimento: mande external_ref');
      } else row = natural[0] ?? null;
      if (row) {
        if (claimed.has(row.id)) return problem('receivables', index, `Parcela repetida no lote: é a mesma do item ${claimed.get(row.id)}`);
        claimed.set(row.id, index);
        const changes = diff(row, { deal_id: deal.id, ...item.fields });
        if (!Object.keys(changes).length) { result.receivables.unchanged += 1; return; }
        const refChange = has(changes, 'external_ref');
        ops.receivables.push({
          t: 'receivablePatch', id: row.id, fields: { ...changes, source: actor, updated_at: stamp },
          previous: refChange ? row.external_ref : undefined,
          weight: 1 + (refChange ? (row.external_ref !== null ? 1 : 0) + (changes.external_ref !== null ? 1 : 0) : 0),
        });
        result.receivables.updated += 1;
        return;
      }
      const created = {
        id: newId(), deal_id: deal.id, kind: item.fields.kind, description: item.fields.description ?? null,
        amount_cents: item.fields.amount_cents, due_on: item.fields.due_on, status: item.fields.status,
        received_on: item.fields.received_on ?? null, method: item.fields.method ?? null, external_ref: item.fields.external_ref ?? null,
        source: actor, created_at: stamp, updated_at: stamp,
      };
      ops.receivables.push({ t: 'receivableCreate', row: created, weight: created.external_ref === null ? 1 : 2 });
      result.receivables.created += 1;
    });

    // ── custos e rateios ──
    const costByKey = new Map(costs.map((cost) => [cost.key, cost]));
    parsed.costs.forEach((item, index) => {
      if (!item) return;
      const row = costByKey.get(item.key) ?? null;
      const final = { incurred_on: null, ...(row ?? {}), ...item.fields };
      if (final.cadence === 'avulso' && final.incurred_on === null) problem('costs', index, 'Custo avulso precisa de incurred_on (a data do gasto)');
      if (final.cadence !== 'avulso' && final.incurred_on !== null) problem('costs', index, 'incurred_on só vale para custo avulso: mande incurred_on null');
      const desired = item.allocations?.map((entry) => ({ deal: dealOf(entry.ref, 'costs', index, ' no rateio'), share_bps: entry.share_bps }));
      if (desired?.some((entry) => !entry.deal)) return;
      const costId = row?.id ?? newId();
      let allocationChanged = false;
      if (desired) {
        const current = new Map(allocations.filter((a) => a.cost_id === costId).map((a) => [a.deal_id, a]));
        const wanted = new Map(desired.map((entry) => [entry.deal.id, entry.share_bps]));
        for (const [dealId, share] of wanted) {
          const existing = current.get(dealId);
          if (!existing) ops.allocations.push({ t: 'allocationCreate', row: { id: allocationId(costId, dealId), cost_id: costId, deal_id: dealId, share_bps: share, created_at: stamp }, weight: 1 });
          else if (existing.share_bps !== share) ops.allocations.push({ t: 'allocationPatch', id: existing.id, fields: { share_bps: share }, weight: 1 });
          else continue;
          allocationChanged = true;
        }
        for (const existing of current.values()) {
          if (wanted.has(existing.deal_id)) continue;
          ops.allocations.push({ t: 'allocationRemove', id: existing.id, weight: 1 });
          allocationChanged = true;
        }
      }
      if (!row) {
        const created = {
          id: costId, key: item.key, name: item.fields.name, amount_cents: item.fields.amount_cents, cadence: item.fields.cadence,
          incurred_on: item.fields.incurred_on ?? null, category: item.fields.category, paid_by: item.fields.paid_by ?? null,
          active: item.fields.active ?? 1, note: item.fields.note ?? null, source: actor, created_at: stamp, updated_at: stamp,
        };
        ops.costs.push({ t: 'costCreate', row: created, weight: 2 });
        result.costs.created += 1;
        return;
      }
      const changes = diff(row, item.fields);
      if (!Object.keys(changes).length && !allocationChanged) { result.costs.unchanged += 1; return; }
      ops.costs.push({ t: 'costPatch', id: row.id, fields: { ...changes, ...(Object.keys(changes).length ? { source: actor } : {}), updated_at: stamp }, weight: 1 });
      result.costs.updated += 1;
    });

    // ── negócios ──
    const heldNow = [];
    parsed.deals.forEach((item, index) => {
      if (!item) return;
      const deal = dealOf(item.slug, 'deals', index);
      if (!deal) return;
      const changes = {}, moneyChanged = [], held = {};
      for (const [field, value] of Object.entries(item.fields)) {
        if (deal[field] === value) continue;
        if (!MONEY_FIELDS.includes(field)) changes[field] = value;
        else if (deal.money_confirmed === 1) held[field] = value;
        else { changes[field] = value; moneyChanged.push(field); }
      }
      if (moneyChanged.length) changes.money_source = actor;
      if (Object.keys(changes).length) {
        ops.deals.push({ t: 'dealPatch', id: deal.id, fields: { ...changes, revision: deal.revision + 1, updated_date: stamp }, weight: 1 });
        result.deals.updated += 1;
      }
      if (moneyChanged.length) {
        ops.events.push({ t: 'event', row: eventRow({ dealId: deal.id, summary: moneySummary(moneyChanged, actor), actor, payload: { fields: moneyChanged }, day, stamp }), weight: 1 });
      }
      if (Object.keys(held).length) {
        result.deals.held += 1;
        result.held.push({ slug: deal.slug, fields: Object.keys(held) });
        heldNow.push({ deal, held });
      }
      if (!Object.keys(changes).length && !Object.keys(held).length) result.deals.unchanged += 1;
    });

    if (problems.length) throw invalidBatch(problems);

    // Proposta retida: evento só quando a proposta difere da última retida do mesmo negócio.
    for (const { deal, held } of heldNow) {
      const last = (await tx.bizEvents.list({ entity_type: 'deal', entity_id: deal.id }))
        .map((event) => { try { return JSON.parse(event.payload_json ?? 'null'); } catch { return null; } })
        .find((payload) => payload?.held === true);
      if (last && JSON.stringify(last.proposed) === JSON.stringify(held)) continue;
      const who = actor === 'midas' ? 'Midas' : actor;
      ops.events.push({
        t: 'event', weight: 1,
        row: eventRow({ dealId: deal.id, summary: `${who} enviou valor diferente do confirmado`, actor, payload: { held: true, fields: Object.keys(held), proposed: held }, day, stamp }),
      });
    }
    return { result, ops: [...ops.receivables, ...ops.costs, ...ops.allocations, ...ops.deals, ...ops.events] };
  }

  const CHECK = {
    receivableCreate: (op) => specs.bizReceivables.create[1](op.row),
    receivablePatch: (op) => specs.bizReceivables.patch[1](op.id, op.fields, op.previous),
    costCreate: (op) => specs.bizCosts.create[1](op.row),
    costPatch: (op) => specs.bizCosts.patch[1](op.id, op.fields),
    allocationCreate: (op) => specs.bizCostAllocations.create[1](op.row),
    allocationPatch: (op) => specs.bizCostAllocations.patch[1](op.id, op.fields),
    allocationRemove: (op) => specs.bizCostAllocations.remove[1](op.id),
    dealPatch: (op) => specs.bizDeals.patch[1](op.id, op.fields),
    event: (op) => specs.bizMoneyEvents.create[1](op.row),
  };

  /** Reservas (leituras) primeiro, depois as escritas, numa transação já aberta. */
  async function execute(tx, list) {
    const count = (type) => list.filter((op) => op.t === type).length;
    if (count('receivableCreate')) await tx.bizReceivables.reserve(count('receivableCreate'));
    if (count('costCreate')) await tx.bizCosts.reserve(count('costCreate'));
    if (count('allocationCreate')) await tx.bizCostAllocations.reserve(count('allocationCreate'));
    if (count('event')) await tx.bizMoneyEvents.reserve(count('event'));
    for (const op of list) {
      switch (op.t) {
        case 'receivableCreate': await tx.bizReceivables.create(op.row); break;
        case 'receivablePatch': await tx.bizReceivables.patch(op.id, op.fields, op.previous); break;
        case 'costCreate': await tx.bizCosts.create(op.row); break;
        case 'costPatch': await tx.bizCosts.patch(op.id, op.fields); break;
        case 'allocationCreate': await tx.bizCostAllocations.create(op.row); break;
        case 'allocationPatch': await tx.bizCostAllocations.patch(op.id, op.fields); break;
        case 'allocationRemove': await tx.bizCostAllocations.remove(op.id); break;
        case 'dealPatch': await tx.bizDeals.patch(op.id, op.fields); break;
        case 'event': await tx.bizMoneyEvents.create(op.row); break;
        default: throw new Error(`operação desconhecida: ${op.t}`);
      }
    }
  }

  /** POST /api/business/money/ingest/midas. Autor já conferido pela rota (midas ou sessão). */
  async function ingestMidas(body, actor) {
    const parsed = parseBatch(body);
    const stamp = now().toISOString(), day = today();
    let outcome = null;
    for (let commit = 0; commit < MAX_COMMITS; commit += 1) {
      // Replanejar DENTRO de cada transação: outro envio pode ter gravado parte do lote.
      const step = await storage.transaction(async (tx) => {
        const current = await plan(tx, parsed, actor, stamp, day);
        // O plano inteiro passa pelas regras do storage antes da primeira escrita.
        for (const op of current.ops) CHECK[op.t](op);
        const total = current.ops.reduce((sum, op) => sum + op.weight, 0) + SEQUENCE_WRITES;
        if (storage.kind === 'sqlite' || total <= chunkWeight) {
          await execute(tx, current.ops);
          return { current, done: true };
        }
        const chunk = [];
        let weight = SEQUENCE_WRITES;
        for (const op of current.ops) {
          if (weight + op.weight > chunkWeight) break;
          chunk.push(op);
          weight += op.weight;
        }
        if (!chunk.length) throw new Error('business_money_batch_cannot_progress');
        await execute(tx, chunk);
        return { current, done: false };
      });
      outcome ??= step.current;
      if (step.done) return outcome.result;
    }
    throw new Error('business_money_batch_too_many_commits');
  }

  return Object.freeze({ ingestMidas });
}
