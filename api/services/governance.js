import { LEGACY_OWNER } from '../praxisAuth.js';
import { PERMISSIONS } from './business/permissions.js';
import { CONTENT_PERMISSIONS } from './content/permissions.js';

const ACTOR_LABELS = Object.freeze({
  joao: 'João',
  ana: 'A.N.A.',
  alfred: 'Alfred',
  midas: 'Midas',
  argos: 'Argos',
  seneca: 'Sêneca',
  athena: 'Athena',
  atlas: 'Atlas',
  iris: 'Íris',
  pierre: 'Pierre',
  ia: 'IA conectada',
});

/**
 * Só as áreas em que o backend confere o ator declarado: matrizes de permissão de negócios, dinheiro
 * (inclui a ingestão financeira), infra, CRM e conteúdo. Nenhuma lista escrita à mão.
 */
const DOMAIN_ORDER = ['negocios', 'dinheiro', 'infra', 'crm', 'conteudo'];

/** Áreas cujas rotas aceitam qualquer portador da chave, sem conferir ator (ids fixos do contrato). */
const UNCHECKED_DOMAINS = Object.freeze(['rotina', 'frentes', 'financas_manual']);

/** Quantos eventos de cada fonte entram no corte de recent_activity (leitura limitada no storage). */
const RECENT_EVENTS_LIMIT = 25;

function buildActorsMatrix({ isDemo }) {
  const map = new Map();
  const ensure = (id) => {
    if (!map.has(id)) map.set(id, new Set());
    return map.get(id);
  };

  for (const entry of Object.values(PERMISSIONS)) {
    if (entry.rules) {
      for (const actorId of Object.keys(entry.rules)) ensure(actorId).add(entry.area);
    } else if (Array.isArray(entry.actors)) {
      for (const actorId of entry.actors) ensure(actorId).add(entry.area);
    }
  }
  for (const actors of Object.values(CONTENT_PERMISSIONS)) {
    for (const actorId of actors) ensure(actorId).add('conteudo');
  }

  const order = ['ana', 'alfred', 'midas', 'argos', 'seneca', 'athena', 'atlas', 'iris', 'pierre', 'ia', 'joao'];
  const ids = [...new Set([...order, ...map.keys()])].filter((id) => map.has(id));
  return ids.map((id) => {
    const domains = [...map.get(id)].sort(
      (a, b) => (DOMAIN_ORDER.indexOf(a) === -1 ? 99 : DOMAIN_ORDER.indexOf(a))
        - (DOMAIN_ORDER.indexOf(b) === -1 ? 99 : DOMAIN_ORDER.indexOf(b)),
    );
    return {
      id,
      label: isDemo && id === 'joao' ? 'Titular' : (ACTOR_LABELS[id] || id),
      domains,
    };
  });
}

function summarizeContentEvent(event, cardTitleById) {
  const title = cardTitleById.get(event.card_id) || 'Peça de conteúdo';
  if (event.comment && String(event.comment).trim()) {
    return `${title}: ${String(event.comment).trim()}`;
  }
  if (event.kind === 'moveu' && event.to_stage) {
    return `${title}: movida para ${event.to_stage}`;
  }
  if (event.kind === 'aprovou') return `${title}: aprovada para produção`;
  if (event.kind === 'reprovou') return `${title}: reprovada na revisão`;
  if (event.kind === 'pediu_ajuste') return `${title}: ajuste solicitado`;
  if (event.kind === 'criado') return `${title}: criada no quadro`;
  if (event.kind === 'resultado') return `${title}: resultado registrado`;
  return `${title}: ${event.kind}`;
}

function timestampValue(iso) {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Monta a visão consolidada da Central de Governança (GET /api/ops/governance). */
export async function buildGovernanceSnapshot({ storage, owner, isDemo = false }) {
  const resolvedOwner = owner || LEGACY_OWNER;
  const isLegacy = resolvedOwner === LEGACY_OWNER && !isDemo;

  const [bizEvents, crmEvents, contentCards, contentEvents, projects] = await Promise.all([
    storage.bizEvents?.activity ? storage.bizEvents.activity({ limit: RECENT_EVENTS_LIMIT }) : Promise.resolve([]),
    storage.crmEvents?.recent ? storage.crmEvents.recent(RECENT_EVENTS_LIMIT) : Promise.resolve([]),
    storage.contentCards?.list ? storage.contentCards.list() : Promise.resolve([]),
    storage.contentEvents?.recent ? storage.contentEvents.recent(RECENT_EVENTS_LIMIT) : Promise.resolve([]),
    storage.projects?.list ? storage.projects.list() : Promise.resolve([]),
  ]);

  const projectUpdatesPerProject = await Promise.all(
    (projects || []).slice(0, 20).map(async (project) => {
      if (!storage.projectUpdates?.list) return [];
      const rows = await storage.projectUpdates.list(project.id, 5);
      return rows.map((row) => ({ project, row }));
    }),
  );

  // Peças em 'aprovacao' que ainda aguardam revisão humana (último evento != 'aprovou'): lê só o
  // histórico dessas peças, não a tabela inteira.
  const cardTitleById = new Map((contentCards || []).map((card) => [card.id, card.title]));
  const inReview = (contentCards || []).filter((card) => card.stage === 'aprovacao');
  const lastEventByCard = new Map(await Promise.all(inReview.map(async (card) => {
    const events = storage.contentEvents?.list ? await storage.contentEvents.list({ card_id: card.id }) : [];
    return [card.id, events.at(-1)];
  })));

  const pending_approvals = inReview
    .filter((card) => lastEventByCard.get(card.id)?.kind !== 'aprovou')
    .sort((a, b) => timestampValue(b.updated_at || b.created_at) - timestampValue(a.updated_at || a.created_at))
    .map((card) => ({
      domain: 'conteudo',
      id: card.id,
      title: card.title,
      stage: card.stage,
      href: `/conteudo?peca=${encodeURIComponent(card.id)}`,
    }));

  const recent_activity = [];

  for (const event of bizEvents || []) {
    recent_activity.push({
      id: event.id,
      domain: 'negocios',
      actor: event.actor || 'sistema',
      summary: event.summary || event.kind,
      at: event.created_at,
      href: '/negocios?aba=atividade',
    });
  }

  for (const event of crmEvents || []) {
    recent_activity.push({
      id: event.id,
      domain: 'crm',
      actor: event.actor || 'sistema',
      summary: event.summary || event.kind,
      at: event.created_at,
      href: '/crm',
    });
  }

  for (const event of contentEvents || []) {
    recent_activity.push({
      id: event.id,
      domain: 'conteudo',
      actor: event.actor || 'sistema',
      summary: summarizeContentEvent(event, cardTitleById),
      at: event.created_at,
      href: `/conteudo?peca=${encodeURIComponent(event.card_id)}`,
    });
  }

  for (const entries of projectUpdatesPerProject) {
    for (const { project, row } of entries) {
      recent_activity.push({
        id: row.id,
        domain: 'frentes',
        actor: row.created_by || row.source || 'sistema',
        summary: `${project.name}: ${row.summary}`,
        at: row.created_at || (row.date ? `${row.date}T12:00:00.000Z` : new Date().toISOString()),
        href: '/frentes',
      });
    }
  }

  recent_activity.sort((a, b) => timestampValue(b.at) - timestampValue(a.at) || String(b.id).localeCompare(String(a.id)));

  return {
    account: {
      owner: resolvedOwner,
      is_demo: Boolean(isDemo),
      is_legacy: isLegacy,
    },
    auth_posture: {
      agent_auth_mode: 'shared_key_declared_actor',
      actor_check: 'partial',
      human_approval_enforced: ['content.review', 'crm.dispatch.real', 'ops.export'],
    },
    actors: buildActorsMatrix({ isDemo }),
    unchecked_domains: [...UNCHECKED_DOMAINS],
    pending_approvals,
    recent_activity: recent_activity.slice(0, 30),
  };
}
