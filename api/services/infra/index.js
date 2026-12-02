/**
 * Mission Control, fase 4A: infra (monitores e leituras enviadas pelo Argos) sobre a camada assíncrona.
 * A Praxis não monitora nada nem manda alerta: guarda o que o Argos envia e mostra a última leitura com
 * a idade dela. Estado, impacto e pior item são calculados na leitura com o relógio injetado (`now`):
 * veja `state.js`.
 *
 * Autor (`actor`, decidido pela rota em `business/actor.js`):
 * - envio do lote: o Argos ou a sessão do João;
 * - PATCH do monitor (active, sort_order e negócios): a sessão, a A.N.A. ou o Alfred. Os outros campos
 *   do monitor são do Argos e só mudam pelo envio.
 */
import { recordId } from '../../storage/contract.js';
import { opsMonitorId, opsLinkId } from '../../storage/sqlite/infraTables.js';
import { BusinessError, invalid, plainBody, rejectUnknown, sortOrder } from '../business/rules.js';
import { createInfraIngest, dealIndex } from './ingest.js';
import { buildCards, worstCard } from './state.js';
import { isMonitorKey, readingsLimit, MAX_DEALS_PER_MONITOR } from './rules.js';

const INGEST_ACTORS = Object.freeze(['argos', 'joao']);
const PATCH_ACTORS = Object.freeze(['joao', 'ana', 'alfred']);
const ARGOS_FIELDS = Object.freeze(['key', 'kind', 'name', 'host_label', 'parent_key', 'expected_every_minutes']);
const PATCH_FIELDS = Object.freeze(['active', 'sort_order', 'deals']);
const STATES = ['ok', 'atencao', 'falha', 'sem_leitura'];

const forbidden = (message) => new BusinessError(403, 'actor_forbidden', message);

function parseMonitorPatch(body) {
  const input = plainBody(body);
  for (const key of Object.keys(input)) {
    if (ARGOS_FIELDS.includes(key)) throw invalid('argos_field', `${key} é do Argos e só muda pelo envio dele`);
  }
  rejectUnknown(input, PATCH_FIELDS);
  if (!Object.keys(input).length) throw invalid('empty_patch', 'Nada para alterar');
  const out = {};
  if (Object.hasOwn(input, 'active')) {
    if (input.active !== 0 && input.active !== 1) throw invalid('invalid_active', 'active precisa ser 0 ou 1');
    out.active = input.active;
  }
  if (Object.hasOwn(input, 'sort_order')) out.sort_order = sortOrder(input.sort_order);
  if (Object.hasOwn(input, 'deals')) {
    const list = input.deals;
    if (!Array.isArray(list) || list.some((ref) => typeof ref !== 'string' || !ref.trim()) || list.length > MAX_DEALS_PER_MONITOR
        || new Set(list.map((ref) => ref.trim())).size !== list.length) {
      throw invalid('invalid_deals', `deals precisa ser uma lista de até ${MAX_DEALS_PER_MONITOR} negócios (id ou slug), sem repetir`);
    }
    out.deals = list.map((ref) => ref.trim());
  }
  return out;
}

export function createInfraService({ storage, now = () => new Date(), writeBudget } = {}) {
  if (!storage?.opsMonitors || !storage?.opsMonitorLinks || !storage?.opsReadings || !storage?.bizDeals || !storage?.bizClients
      || typeof storage.transaction !== 'function') {
    throw new TypeError('infra service requires storage');
  }
  const ingest = createInfraIngest({ storage, now, writeBudget });

  async function ingestArgos(body, actor) {
    if (!INGEST_ACTORS.includes(actor)) throw forbidden('Só o Argos ou a sessão do João enviam leituras de infra');
    return ingest.ingestArgos(body, actor);
  }

  /**
   * Cartões de todos os monitores (ativos e inativos), já na ordem de exibição.
   * ceiling: lê todas as leituras (até 200 por monitor) para achar a última de cada um.
   */
  async function readCards() {
    const [monitors, readings, links, deals, clients] = await Promise.all([
      storage.opsMonitors.list(), storage.opsReadings.list(), storage.opsMonitorLinks.list(), storage.bizDeals.list(), storage.bizClients.list(),
    ]);
    return { entries: buildCards({ monitors, readings, links, deals, clients, nowMs: now().getTime() }), links, deals };
  }
  const withAdmin = ({ card, monitor }) => ({ ...card, active: monitor.active, sort_order: monitor.sort_order });

  async function overview() {
    const generatedAt = now().toISOString();
    const { entries } = await readCards();
    const cards = entries.filter(({ monitor }) => monitor.active === 1).map(({ card }) => card);
    const groups = [];
    for (const card of cards) {
      if (groups.at(-1)?.kind !== card.kind) groups.push({ kind: card.kind, monitors: [] });
      groups.at(-1).monitors.push(card);
    }
    return {
      generated_at: generatedAt,
      available: cards.length > 0,
      counts: Object.fromEntries(STATES.map((state) => [state, cards.filter((card) => card.state === state).length])),
      worst: worstCard(cards),
      groups,
    };
  }

  /** GET /monitors?deal=: todos com o estado atual; `deal` (id ou slug) filtra pelos ligados a ele. */
  async function listMonitors({ deal } = {}) {
    const { entries, links, deals } = await readCards();
    if (deal === undefined) return entries.map(withAdmin);
    const dealId = typeof deal === 'string' ? dealIndex(deals)(deal.trim()) : null;
    if (!dealId) return [];
    const linked = new Set(links.filter((link) => link.deal_id === dealId).map((link) => link.monitor_id));
    return entries.filter(({ monitor }) => linked.has(monitor.id)).map(withAdmin);
  }

  async function findMonitor(repo, key) {
    if (!isMonitorKey(key)) return null;
    return repo.get(recordId(opsMonitorId(key)));
  }

  /** Histórico curto de um monitor, mais recentes primeiro; null se o monitor não existe. */
  async function listReadings(key, { limit } = {}) {
    const max = readingsLimit(limit);
    const monitor = await findMonitor(storage.opsMonitors, key);
    if (!monitor) return null;
    const rows = (await storage.opsReadings.list({ monitor_id: monitor.id })).slice(0, max);
    return rows.map((row) => ({
      status: row.status, summary: row.summary, metrics: row.metrics_json === null ? null : JSON.parse(row.metrics_json),
      checked_at: row.checked_at, received_at: row.received_at, source: row.source,
    }));
  }

  /** PATCH /monitors/:key: active, sort_order e o conjunto de negócios (troca inteira). */
  async function patchMonitor(key, body, actor) {
    if (!PATCH_ACTORS.includes(actor)) throw forbidden('Só a sessão do João, a A.N.A. ou o Alfred ajustam um monitor');
    const changes = parseMonitorPatch(body);
    const found = await storage.transaction(async (tx) => {
      const current = await findMonitor(tx.opsMonitors, key);
      if (!current) return false;
      const fields = {};
      if (Object.hasOwn(changes, 'active') && changes.active !== current.active) fields.active = changes.active;
      if (Object.hasOwn(changes, 'sort_order') && changes.sort_order !== current.sort_order) fields.sort_order = changes.sort_order;
      let remove = [], create = [];
      if (changes.deals) {
        const dealIdOf = dealIndex(await tx.bizDeals.list());
        const wanted = changes.deals.map((ref) => {
          const id = dealIdOf(ref);
          if (!id) throw invalid('deal_not_found', `Negócio não encontrado: ${ref}`);
          return id;
        });
        const links = await tx.opsMonitorLinks.list({ monitor_id: current.id });
        const have = new Set(links.map((link) => link.deal_id));
        remove = links.filter((link) => !wanted.includes(link.deal_id)).map((link) => link.id);
        create = [...new Set(wanted)].filter((id) => !have.has(id));
      }
      if (!Object.keys(fields).length && !remove.length && !create.length) return true;
      const stamp = now().toISOString();
      if (create.length) await tx.opsMonitorLinks.reserve(create.length);
      await tx.opsMonitors.patch(current.id, { ...fields, updated_at: stamp });
      for (const linkId of remove) await tx.opsMonitorLinks.remove(linkId);
      for (const dealId of create) await tx.opsMonitorLinks.create({ id: opsLinkId(current.id, dealId), monitor_id: current.id, deal_id: dealId, created_at: stamp });
      return true;
    });
    if (!found) return null;
    const { entries } = await readCards();
    return withAdmin(entries.find(({ monitor }) => monitor.key === key));
  }

  return Object.freeze({ ingestArgos, overview, listMonitors, listReadings, patchMonitor });
}
