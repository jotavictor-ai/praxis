import { AGENT_ACTORS, MCP_ACTOR, resolveActor } from '../business/actor.js';
import { BusinessError } from '../business/rules.js';
import { LEGACY_OWNER } from '../../praxisAuth.js';

const agents = Object.freeze([...AGENT_ACTORS, 'iris']);
const editors = Object.freeze(['iris', 'athena', 'ana', 'joao', MCP_ACTOR]);
const sessionOnly = Object.freeze(['joao']);
// Ações permitidas para contas cliente (sessão não legada, no próprio banco isolado).
const clientActions = new Set(['edit', 'record', 'remind', 'simple']);
export const CONTENT_PERMISSIONS = Object.freeze({
  edit: editors,
  review: sessionOnly,
  produce: Object.freeze(['athena']),
  record: Object.freeze(['iris', 'athena', 'joao']),
  remind: sessionOnly,
  simple: sessionOnly,
});

const refusals = {
  edit: 'Este autor só pode consultar o quadro.',
  review: 'Só o João pode revisar a peça, pela sessão da Praxis.',
  produce: 'Só a Athena pode registrar a produção da peça.',
  record: 'Íris, Athena e o titular podem registrar publicação e resultado.',
  remind: 'Escolha a data e a hora da revisão pela sessão da Praxis.',
  simple: 'Esta ação está disponível apenas pela sessão da Praxis.',
};

export function contentActor(req) {
  if (req.praxisAuth?.type === 'api_key') return resolveActor(req, agents);
  if (req.praxisAuth?.type === 'session') {
    if (req.praxisOwner === LEGACY_OWNER || req.praxisAuth.user?.is_demo) return 'joao';
    return 'cliente';
  }
  return null;
}

export function can(actor, action) {
  if (actor === 'cliente') return clientActions.has(action);
  return CONTENT_PERMISSIONS[action].includes(actor);
}

export function requirePermission(actor, action) {
  if (!can(actor, action)) {
    throw new BusinessError(403, 'actor_forbidden', refusals[action]);
  }
}
