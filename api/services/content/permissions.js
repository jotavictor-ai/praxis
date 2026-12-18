import { AGENT_ACTORS, MCP_ACTOR, resolveActor } from '../business/actor.js';
import { BusinessError } from '../business/rules.js';
import { LEGACY_OWNER } from '../../praxisAuth.js';

const agents = Object.freeze([...AGENT_ACTORS, 'iris']);
const editors = Object.freeze(['iris', 'athena', 'ana', 'joao', MCP_ACTOR]);
export const CONTENT_PERMISSIONS = Object.freeze({
  edit: editors, review: Object.freeze(['joao']), produce: Object.freeze(['athena']), record: Object.freeze(['iris', 'athena', 'joao']),
  remind: Object.freeze(['joao']),
});

const refusals = {
  edit: 'Este autor só pode consultar o quadro.',
  review: 'Só o João pode revisar a peça, pela sessão da Praxis.',
  produce: 'Só a Athena pode registrar a produção da peça.',
  record: 'Íris, Athena e João podem registrar publicação e resultado.',
  remind: 'O João escolhe a data e a hora da revisão pela sessão da Praxis.',
};

export function contentActor(req) {
  if (req.praxisAuth?.type === 'api_key') return resolveActor(req, agents);
  if (req.praxisAuth?.type === 'session' && (req.praxisOwner === LEGACY_OWNER || req.praxisAuth.user?.is_demo)) {
    return 'joao';
  }
  return null;
}

export function can(actor, action) {
  return CONTENT_PERMISSIONS[action].includes(actor);
}

export function requirePermission(actor, action) {
  if (!can(actor, action)) {
    throw new BusinessError(403, 'actor_forbidden', refusals[action]);
  }
}
