/**
 * Mission Control, fase 1: clientes, negócios e histórico sobre a camada assíncrona (`storage`).
 *
 * Cada gravação é UMA transação: lê e confere tudo antes (slug livre, revisão, cliente, frente,
 * dinheiro confirmado) e só então grava o registro e o evento automático juntos. Se o evento não
 * grava, o registro também não fica. Nada de last-write-wins: `expected_revision` diferente da
 * revisão gravada devolve 409 `REVISION_CHANGED` sem gravar; cada gravação aceita soma 1.
 *
 * Autor (`actor`): `joao` (sessão) ou um agente; quem decide é a rota (`actor.js`). Quem pode gravar o
 * quê é a matriz (`permissions.js`), conferida na rota; o registro de evento confere aqui, depois de ler
 * o negócio (Athena só registra em negócio de categoria conteudo).
 */
import { randomUUID } from 'node:crypto';
import { recordId } from '../../storage/contract.js';
import { isSessionActor, SESSION_ACTOR, AGENT_ACTORS, MCP_ACTOR } from './actor.js';
import { authorize } from './permissions.js';
import {
  BusinessError, invalid, CLIENT_KINDS, CLIENT_STATUSES, DEAL_TYPES, DEAL_CATEGORIES, STAGES, COMMERCIAL_STAGES,
  PORTFOLIO_STAGES, ARCHIVE_STAGES, STARTED_STAGES, EVENT_ENTITIES, EVENT_KINDS, MANUAL_EVENT_KINDS, MONEY_FIELDS,
  pickSlug, rejectUnknown, plainBody, optionalText, requiredText, oneOf, cents, hours, optionalDate, sortOrder,
  expectedRevision, moneySummary, eventLimit, activityLimit, activityCursor,
} from './rules.js';

const OWN = 'produto_proprio';
const has = (body, key) => Object.hasOwn(body, key);

const CLIENT_TEXT = ['contact_name', 'contact_channel', 'asaas_name', 'origin', 'notes'];
const CLIENT_EDITABLE = ['name', 'kind', 'status', ...CLIENT_TEXT];

const DEAL_TEXT = ['scope_summary', 'next_step', 'terms_note', 'contract_ref', 'stack', 'prod_url', 'repo_path', 'doc_url'];
const DEAL_CENTS = ['est_value_cents', 'setup_total_cents', 'monthly_cents', 'contract_months'];
const DEAL_HOURS = ['hours_setup', 'hours_support_month'];
const DEAL_DATES = ['next_step_due', 'contract_start'];
const DEAL_EDITABLE = ['title', 'type', 'category', 'client_id', 'frente_slug', ...DEAL_TEXT, ...DEAL_CENTS, ...DEAL_HOURS, ...DEAL_DATES, 'money_confirmed', 'sort_order'];
/** Mudam só pela rota de estágio (ou pelo sistema). */
const STAGE_MANAGED = ['stage', 'lost_reason', 'started_on', 'closed_on'];
const DEAL_COLUMNS_NULL = ['client_id', 'frente_slug', ...DEAL_TEXT, ...DEAL_CENTS, ...DEAL_HOURS, ...DEAL_DATES, 'money_source', 'lost_reason', 'started_on', 'closed_on', 'sort_order'];

const notFound = (what) => new BusinessError(404, 'not_found', `${what} não encontrado`);
const slugTaken = (slug) => new BusinessError(409, 'SLUG_TAKEN', `Já existe um registro com o slug ${slug}`);
function revisionChanged(current) {
  return new BusinessError(409, 'REVISION_CHANGED', 'O registro mudou desde a sua leitura: recarregue antes de gravar', { current_revision: current });
}

/** Chave que nenhum registro pode ter (vazia ou longa demais) = inexistente. */
function usableKey(key) {
  try { recordId(key); return true; } catch { return false; }
}
/** `:id` aceita id ou slug; quem tem o id vence. */
async function findByKey(repo, key) {
  if (typeof key !== 'string' || !usableKey(key)) return null;
  return (await repo.get(key)) ?? (await repo.findUnique('slug', key));
}
async function withSlugGuard(promise, slug) {
  try { return await promise; } catch (error) {
    // Corrida: outra gravação ocupou o slug entre a conferência e o commit.
    if (error?.code === 'already_exists') throw slugTaken(slug);
    throw error;
  }
}

function parseClientFields(body) {
  const out = {};
  if (has(body, 'name')) out.name = requiredText(body.name, 'name_required', 'Informe o nome do cliente');
  if (has(body, 'kind')) out.kind = oneOf(body.kind, CLIENT_KINDS, 'invalid_kind', 'Tipo de cliente');
  if (has(body, 'status')) out.status = oneOf(body.status, CLIENT_STATUSES, 'invalid_status', 'Situação do cliente');
  for (const field of CLIENT_TEXT) if (has(body, field)) out[field] = optionalText(body[field], field);
  return out;
}

function parseDealFields(body) {
  const out = {};
  if (has(body, 'title')) out.title = requiredText(body.title, 'title_required', 'Informe o título do negócio');
  if (has(body, 'type')) out.type = oneOf(body.type, DEAL_TYPES, 'invalid_type', 'Tipo de negócio');
  if (has(body, 'category')) out.category = oneOf(body.category, DEAL_CATEGORIES, 'invalid_category', 'Categoria');
  if (has(body, 'client_id')) {
    const value = body.client_id;
    if (value !== null && (typeof value !== 'string' || !value.trim())) throw invalid('client_not_found', 'client_id precisa ser o id ou o slug de um cliente, ou null');
    out.client_id = value === null ? null : value.trim();
  }
  if (has(body, 'frente_slug')) out.frente_slug = optionalText(body.frente_slug, 'frente_slug');
  for (const field of DEAL_TEXT) if (has(body, field)) out[field] = optionalText(body[field], field);
  for (const field of DEAL_CENTS) if (has(body, field)) out[field] = cents(body[field], field);
  for (const field of DEAL_HOURS) if (has(body, field)) out[field] = hours(body[field], field);
  for (const field of DEAL_DATES) if (has(body, field)) out[field] = optionalDate(body[field], field);
  if (has(body, 'sort_order')) out.sort_order = sortOrder(body.sort_order);
  if (has(body, 'money_confirmed')) {
    // Quem confirma (só o João) é da matriz, conferida na rota.
    if (body.money_confirmed !== 0 && body.money_confirmed !== 1) throw invalid('invalid_money_confirmed', 'money_confirmed precisa ser 0 ou 1');
    out.money_confirmed = body.money_confirmed;
  }
  return out;
}

const clientSummary = (client) => (client ? { id: client.id, slug: client.slug, name: client.name, status: client.status } : null);
const frenteSummary = (frente) => (frente ? { slug: frente.slug, name: frente.name, column: frente.column, next_step: frente.next_step || null } : null);

export function createBusinessService({ storage, now = () => new Date(), today, newId = randomUUID }) {
  if (!storage?.bizClients || !storage?.bizDeals || !storage?.bizEvents || !storage?.projects || typeof storage.transaction !== 'function') {
    throw new TypeError('business service requires storage');
  }
  if (typeof today !== 'function') throw new TypeError('business service requires today()');
  const stamp = () => now().toISOString();

  function eventRow({ entityType, entityId, kind, summary, actor, payload = null, date = today() }) {
    return {
      id: newId(), entity_type: entityType, entity_id: entityId, kind, summary, actor,
      payload_json: payload === null ? null : JSON.stringify(payload), date, created_at: stamp(),
    };
  }

  /** Cliente que o negócio pode ter: produto próprio sem cliente, os outros com cliente existente. */
  async function resolveClient(tx, type, clientRef) {
    if (type === OWN) {
      if (clientRef !== null && clientRef !== undefined) throw invalid('client_must_be_null', 'Produto próprio não tem cliente: mande client_id null');
      return null;
    }
    const client = clientRef ? await findByKey(tx.bizClients, clientRef) : null;
    if (!client) throw invalid('client_not_found', 'Cliente não encontrado: informe o id ou o slug de um cliente existente');
    return client.id;
  }

  async function checkFrente(tx, slug) {
    const frente = usableKey(slug) ? await tx.projects.get(slug) : null;
    if (!frente || frente.slug !== slug) throw invalid('frente_not_found', `Frente não encontrada: ${slug}`);
  }

  // --- Clientes ---

  async function listClients({ status } = {}) {
    return storage.bizClients.list(status === undefined ? {} : { status: oneOf(status, CLIENT_STATUSES, 'invalid_status', 'Situação do cliente') });
  }

  async function createClient(body, actor) {
    const input = plainBody(body);
    rejectUnknown(input, ['slug', ...CLIENT_EDITABLE]);
    const fields = parseClientFields(input);
    if (!has(fields, 'name')) throw invalid('name_required', 'Informe o nome do cliente');
    if (!has(fields, 'kind')) throw invalid('invalid_kind', `Tipo de cliente inválido: use ${CLIENT_KINDS.join(', ')}`);
    const slug = pickSlug(input, fields.name);
    const at = stamp();
    const row = {
      id: newId(), slug, name: fields.name, kind: fields.kind, status: fields.status ?? 'prospect',
      ...Object.fromEntries(CLIENT_TEXT.map((field) => [field, fields[field] ?? null])),
      revision: 0, created_date: at, updated_date: at,
    };
    const event = eventRow({ entityType: 'client', entityId: row.id, kind: 'criado', summary: `Cliente criado: ${row.name}`, actor });
    await withSlugGuard(storage.transaction(async (tx) => {
      await tx.bizClients.reserve(1);
      await tx.bizEvents.reserve(1);
      if (await tx.bizClients.findUnique('slug', slug)) throw slugTaken(slug);
      await tx.bizClients.create(row);
      await tx.bizEvents.create(event);
    }), slug);
    return row;
  }

  async function getClient(key) {
    const client = await findByKey(storage.bizClients, key);
    if (!client) return null;
    const [deals, events] = await Promise.all([
      storage.bizDeals.list({ client_id: client.id }),
      storage.bizEvents.list({ entity_type: 'client', entity_id: client.id }),
    ]);
    return { client, deals, events: events.slice(0, 20) };
  }

  async function patchClient(key, body) {
    const input = plainBody(body);
    if (has(input, 'slug')) throw invalid('slug_immutable', 'O slug não muda depois de criado');
    rejectUnknown(input, [...CLIENT_EDITABLE, 'expected_revision']);
    const expected = expectedRevision(input);
    const changes = parseClientFields(input);
    if (!Object.keys(changes).length) throw invalid('empty_patch', 'Nada para alterar');
    return storage.transaction(async (tx) => {
      const current = await findByKey(tx.bizClients, key);
      if (!current) return null;
      if (current.revision !== expected) throw revisionChanged(current.revision);
      const fields = { ...changes, revision: current.revision + 1, updated_date: stamp() };
      await tx.bizClients.patch(current.id, fields);
      return { ...current, ...fields };
    });
  }

  // --- Negócios ---

  async function listDeals({ stage, client_id: clientRef, type } = {}) {
    const query = {};
    if (stage !== undefined) query.stage = oneOf(stage, STAGES, 'invalid_stage', 'Estágio');
    if (type !== undefined) query.type = oneOf(type, DEAL_TYPES, 'invalid_type', 'Tipo de negócio');
    if (clientRef !== undefined) {
      const client = await findByKey(storage.bizClients, clientRef);
      if (!client) return [];
      query.client_id = client.id;
    }
    return storage.bizDeals.list(query);
  }

  async function createDeal(body, actor) {
    const input = plainBody(body);
    rejectUnknown(input, ['slug', 'stage', 'lost_reason', ...DEAL_EDITABLE]);
    const fields = parseDealFields(input);
    if (!has(fields, 'title')) throw invalid('title_required', 'Informe o título do negócio');
    if (!has(fields, 'type')) throw invalid('invalid_type', `Tipo de negócio inválido: use ${DEAL_TYPES.join(', ')}`);
    if (!has(fields, 'category')) throw invalid('invalid_category', `Categoria inválida: use ${DEAL_CATEGORIES.join(', ')}`);
    const stage = has(input, 'stage') ? oneOf(input.stage, STAGES, 'invalid_stage', 'Estágio') : 'potencial';
    const lostReason = has(input, 'lost_reason') ? optionalText(input.lost_reason, 'lost_reason') : null;
    if (stage === 'perdido' && !lostReason) throw invalid('lost_reason_required', 'Negócio perdido precisa do motivo (lost_reason)');
    if (stage !== 'perdido' && lostReason) throw invalid('lost_reason_only_lost', 'lost_reason só vale para negócio perdido');
    if (fields.type === OWN && fields.client_id) throw invalid('client_must_be_null', 'Produto próprio não tem cliente: mande client_id null');
    const slug = pickSlug(input, fields.title);
    const at = stamp(), date = today();
    const hasMoney = MONEY_FIELDS.some((field) => fields[field] !== undefined && fields[field] !== null);
    const row = {
      ...Object.fromEntries(DEAL_COLUMNS_NULL.map((field) => [field, null])),
      ...fields,
      id: newId(), slug, stage,
      money_confirmed: fields.money_confirmed ?? 0,
      money_source: hasMoney ? actor : null,
      lost_reason: lostReason,
      started_on: STARTED_STAGES.includes(stage) ? date : null,
      closed_on: ARCHIVE_STAGES.includes(stage) ? date : null,
      revision: 0, created_date: at, updated_date: at,
    };
    return withSlugGuard(storage.transaction(async (tx) => {
      await tx.bizDeals.reserve(1);
      await tx.bizEvents.reserve(1);
      if (await tx.bizDeals.findUnique('slug', slug)) throw slugTaken(slug);
      row.client_id = await resolveClient(tx, row.type, fields.client_id ?? null);
      if (row.frente_slug) await checkFrente(tx, row.frente_slug);
      const created = await tx.bizDeals.create(row);
      await tx.bizEvents.create(eventRow({ entityType: 'deal', entityId: row.id, kind: 'criado', summary: `Negócio criado: ${row.title}`, actor, payload: { stage }, date }));
      return created;
    }), slug);
  }

  async function getDeal(key) {
    const deal = await findByKey(storage.bizDeals, key);
    if (!deal) return null;
    const [client, frente, events] = await Promise.all([
      deal.client_id ? storage.bizClients.get(deal.client_id) : null,
      deal.frente_slug && usableKey(deal.frente_slug) ? storage.projects.get(deal.frente_slug) : null,
      storage.bizEvents.list({ entity_type: 'deal', entity_id: deal.id }),
    ]);
    return { deal, client: clientSummary(client), frente: frenteSummary(frente?.slug === deal.frente_slug ? frente : null), events: events.slice(0, 20) };
  }

  async function patchDeal(key, body, actor) {
    const input = plainBody(body);
    if (has(input, 'stage')) throw invalid('stage_not_patchable', 'O estágio muda pela rota POST /deals/:id/stage');
    if (has(input, 'slug')) throw invalid('slug_immutable', 'O slug não muda depois de criado');
    for (const field of STAGE_MANAGED) if (has(input, field)) throw invalid('stage_managed_field', `${field} muda pela rota de estágio`);
    rejectUnknown(input, [...DEAL_EDITABLE, 'expected_revision']);
    const expected = expectedRevision(input);
    const fields = parseDealFields(input);
    if (!Object.keys(fields).length) throw invalid('empty_patch', 'Nada para alterar');
    const session = isSessionActor(actor);
    return storage.transaction(async (tx) => {
      const current = await findByKey(tx.bizDeals, key);
      if (!current) return null;
      if (current.revision !== expected) throw revisionChanged(current.revision);
      const changes = { ...fields };
      if (has(fields, 'type') || has(fields, 'client_id')) {
        const type = fields.type ?? current.type;
        changes.client_id = await resolveClient(tx, type, has(fields, 'client_id') ? fields.client_id : current.client_id);
      }
      if (fields.frente_slug) await checkFrente(tx, fields.frente_slug);
      const moneyChanged = MONEY_FIELDS.filter((field) => has(fields, field) && fields[field] !== current[field]);
      if (moneyChanged.length && !session && current.money_confirmed === 1) {
        throw new BusinessError(409, 'MONEY_CONFIRMED', 'O João confirmou estes valores: um agente não troca valor confirmado');
      }
      if (moneyChanged.length) {
        changes.money_source = actor;
        if (!session) changes.money_confirmed = 0;
      }
      const confirmChanged = has(fields, 'money_confirmed') && fields.money_confirmed !== current.money_confirmed;
      const eventFields = [...moneyChanged, ...(confirmChanged ? ['money_confirmed'] : [])];
      if (eventFields.length) await tx.bizEvents.reserve(1);
      Object.assign(changes, { revision: current.revision + 1, updated_date: stamp() });
      await tx.bizDeals.patch(current.id, changes);
      if (eventFields.length) {
        const summary = moneyChanged.length ? moneySummary(eventFields, actor)
          : `Valores ${fields.money_confirmed === 1 ? 'confirmados' : 'marcados como a confirmar'} por ${actor}`;
        await tx.bizEvents.create(eventRow({ entityType: 'deal', entityId: current.id, kind: 'dinheiro', summary, actor, payload: { fields: eventFields } }));
      }
      return { ...current, ...changes };
    });
  }

  async function changeStage(key, body, actor) {
    const input = plainBody(body);
    rejectUnknown(input, ['stage', 'note', 'lost_reason', 'expected_revision']);
    const stage = oneOf(input.stage, STAGES, 'invalid_stage', 'Estágio');
    const expected = expectedRevision(input);
    const note = has(input, 'note') ? optionalText(input.note, 'note') : null;
    const lostReason = has(input, 'lost_reason') ? optionalText(input.lost_reason, 'lost_reason') : null;
    if (stage === 'perdido' && !lostReason) throw invalid('lost_reason_required', 'Negócio perdido precisa do motivo (lost_reason)');
    if (stage !== 'perdido' && lostReason) throw invalid('lost_reason_only_lost', 'lost_reason só vale para negócio perdido');
    return storage.transaction(async (tx) => {
      const current = await findByKey(tx.bizDeals, key);
      if (!current) return null;
      if (current.revision !== expected) throw revisionChanged(current.revision);
      if (current.stage === stage) throw invalid('same_stage', `O negócio já está em ${stage}`);
      await tx.bizEvents.reserve(1);
      const date = today();
      const changes = {
        stage,
        // Entrar no arquivo fecha (se ainda não fechado); sair dele limpa o fechamento.
        closed_on: ARCHIVE_STAGES.includes(stage) ? (current.closed_on ?? date) : null,
        lost_reason: stage === 'perdido' ? lostReason : null,
        revision: current.revision + 1,
        updated_date: stamp(),
      };
      if (STARTED_STAGES.includes(stage) && !current.started_on) changes.started_on = date;
      await tx.bizDeals.patch(current.id, changes);
      const event = eventRow({
        entityType: 'deal', entityId: current.id, kind: 'estagio', actor, date,
        summary: note ?? `De ${current.stage} para ${stage}`, payload: { from: current.stage, to: stage },
      });
      await tx.bizEvents.create(event);
      return { deal: { ...current, ...changes }, event };
    });
  }

  // --- Histórico ---

  async function resolveEntity(repoOf, entityType, entityRef) {
    if (typeof entityRef !== 'string' || !entityRef.trim()) return null;
    return findByKey(repoOf(entityType), entityRef.trim());
  }

  async function listEvents({ entity_type: entityType, entity_id: entityRef, limit } = {}) {
    const max = eventLimit(limit);
    const query = {};
    if (entityType !== undefined) query.entity_type = oneOf(entityType, EVENT_ENTITIES, 'invalid_entity_type', 'entity_type');
    if (entityRef !== undefined) {
      if (entityType === undefined) throw invalid('invalid_entity_type', 'Informe entity_type junto com entity_id');
      const entity = await resolveEntity((type) => (type === 'client' ? storage.bizClients : storage.bizDeals), entityType, entityRef);
      if (!entity) return null;
      query.entity_id = entity.id;
    }
    return (await storage.bizEvents.list(query)).slice(0, max);
  }

  async function createEvent(body, actor) {
    const input = plainBody(body);
    rejectUnknown(input, ['entity_type', 'entity_id', 'kind', 'summary', 'date']);
    const entityType = oneOf(input.entity_type, EVENT_ENTITIES, 'invalid_entity_type', 'entity_type');
    if (!EVENT_KINDS.includes(input.kind) || !MANUAL_EVENT_KINDS.includes(input.kind)) {
      throw invalid('invalid_event_kind', `Tipo de evento inválido: use ${MANUAL_EVENT_KINDS.join(', ')} (criado e estagio são automáticos)`);
    }
    const summary = requiredText(input.summary, 'summary_required', 'Informe o resumo do evento');
    const date = has(input, 'date') ? optionalDate(input.date, 'date') : today();
    if (date === null) throw invalid('invalid_date', 'date precisa ser uma data AAAA-MM-DD válida');
    return storage.transaction(async (tx) => {
      await tx.bizEvents.reserve(1);
      const entity = await resolveEntity((type) => (type === 'client' ? tx.bizClients : tx.bizDeals), entityType, input.entity_id);
      if (!entity) throw invalid('entity_not_found', `Registro não encontrado para ${entityType}: ${input.entity_id}`);
      authorize(actor, 'event.create', { kind: input.kind, entity_type: entityType, category: entityType === 'deal' ? entity.category : null });
      return tx.bizEvents.create(eventRow({ entityType, entityId: entity.id, kind: input.kind, summary, actor, date }));
    });
  }

  // --- Atividade ---

  /**
   * GET /activity: eventos de todos os clientes e negócios, o mais recente primeiro (`created_at`), com o
   * registro resumido. `before` = `created_at` do último item da página anterior; a página nunca corta um
   * grupo de mesmo instante (veja `bizEvents.activity`). Registro que não existe mais: `entity` null.
   * ceiling: lê clientes e negócios inteiros para montar o resumo de cada item.
   */
  async function activity({ actor, entity_type: entityType, kind, limit, before } = {}) {
    const query = { limit: activityLimit(limit) };
    if (actor !== undefined) query.actor = oneOf(actor, [SESSION_ACTOR, ...AGENT_ACTORS, MCP_ACTOR], 'invalid_actor', 'Autor (actor)');
    if (entityType !== undefined) query.entity_type = oneOf(entityType, EVENT_ENTITIES, 'invalid_entity_type', 'entity_type');
    if (kind !== undefined) query.kind = oneOf(kind, EVENT_KINDS, 'invalid_event_kind', 'Tipo de evento (kind)');
    const cursor = activityCursor(before);
    if (cursor !== null) query.before = cursor;
    const [events, clients, deals] = await Promise.all([storage.bizEvents.activity(query), storage.bizClients.list(), storage.bizDeals.list()]);
    const clientById = new Map(clients.map((client) => [client.id, client]));
    const dealById = new Map(deals.map((deal) => [deal.id, deal]));
    const brief = (client) => (client ? { id: client.id, slug: client.slug, name: client.name } : null);
    const entityOf = (event) => {
      if (event.entity_type === 'client') {
        const client = clientById.get(event.entity_id);
        return client ? { type: 'client', id: client.id, slug: client.slug, title: client.name, client: brief(client) } : null;
      }
      const deal = event.entity_type === 'deal' ? dealById.get(event.entity_id) : null;
      if (!deal) return null;
      return { type: 'deal', id: deal.id, slug: deal.slug, title: deal.title, client: brief(deal.client_id ? clientById.get(deal.client_id) : null) };
    };
    return events.map((event) => ({
      id: event.id, kind: event.kind, summary: event.summary, actor: event.actor, date: event.date, created_at: event.created_at,
      entity: entityOf(event),
    }));
  }

  // --- Visão geral ---

  async function overview() {
    const [clients, deals, frentes] = await Promise.all([storage.bizClients.list(), storage.bizDeals.list(), storage.projects.list()]);
    const day = today();
    const clientById = new Map(clients.map((client) => [client.id, client]));
    const frenteBySlug = new Map(frentes.map((frente) => [frente.slug, frente]));
    const card = (deal) => {
      const client = deal.client_id ? clientById.get(deal.client_id) : null;
      return {
        id: deal.id, slug: deal.slug, title: deal.title, type: deal.type, category: deal.category, stage: deal.stage,
        client: client ? { id: client.id, slug: client.slug, name: client.name } : null,
        next_step: deal.next_step, next_step_due: deal.next_step_due,
        followup_overdue: COMMERCIAL_STAGES.includes(deal.stage) && Boolean(deal.next_step_due) && deal.next_step_due < day,
        est_value_cents: deal.est_value_cents, setup_total_cents: deal.setup_total_cents, monthly_cents: deal.monthly_cents,
        money_confirmed: deal.money_confirmed,
        frente: frenteSummary(deal.frente_slug ? frenteBySlug.get(deal.frente_slug) : null),
        updated_date: deal.updated_date,
      };
    };
    const cards = deals.map((deal) => ({ deal, card: card(deal) }));
    const groups = new Map();
    for (const { deal, card: dealCard } of cards) {
      if (deal.type === OWN || !PORTFOLIO_STAGES.includes(deal.stage) || !clientById.has(deal.client_id)) continue;
      if (!groups.has(deal.client_id)) groups.set(deal.client_id, { client: clientSummary(clientById.get(deal.client_id)), deals: [] });
      groups.get(deal.client_id).deals.push(dealCard);
    }
    const portfolioClients = [...groups.values()].sort((a, b) => a.client.name.localeCompare(b.client.name, 'pt-BR') || a.client.slug.localeCompare(b.client.slug));
    const own = cards.filter(({ deal }) => deal.type === OWN && !ARCHIVE_STAGES.includes(deal.stage)).map(({ card: c }) => c);
    const opportunities = Object.fromEntries(COMMERCIAL_STAGES.map((stage) => [stage,
      cards.filter(({ deal }) => deal.type !== OWN && deal.stage === stage).map(({ card: c }) => c)]));
    return {
      generated_at: stamp(),
      portfolio: { clients: portfolioClients, own },
      opportunities,
      counts: {
        clients_active: clients.filter((client) => client.status === 'ativo').length,
        deals_portfolio: deals.filter((deal) => PORTFOLIO_STAGES.includes(deal.stage)).length,
        deals_opportunities: COMMERCIAL_STAGES.reduce((sum, stage) => sum + opportunities[stage].length, 0),
        followups_overdue: cards.filter(({ card: c }) => c.followup_overdue).length,
        archived: deals.filter((deal) => ARCHIVE_STAGES.includes(deal.stage)).length,
      },
      money: { available: false },
      infra: { available: false },
    };
  }

  return Object.freeze({
    listClients, createClient, getClient, patchClient,
    listDeals, createDeal, getDeal, patchDeal, changeStage,
    listEvents, createEvent, activity, overview,
  });
}
