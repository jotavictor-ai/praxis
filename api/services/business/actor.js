/**
 * Autor da gravação no Mission Control e nas integrações financeiras.
 *
 * - Sessão do navegador grava sempre como `joao`; o cabeçalho é ignorado.
 * - Chave dos agentes: o autor vem do cabeçalho `X-Praxis-Actor` e precisa ser um dos agentes
 *   conhecidos. Sem autor válido, a gravação é recusada (a leitura não exige).
 * - Limite assumido (PRD 3.5): com chave única, o autor é declarado, não provado.
 * - Servidor com login desligado (só desenvolvimento local, sem `req.praxisAuth`) vale como sessão.
 */
export const SESSION_ACTOR = 'joao';
export const MCP_ACTOR = 'ia';
export const AGENT_ACTORS = Object.freeze(['ana', 'argos', 'midas', 'seneca', 'athena', 'alfred', 'pierre', 'atlas']);
export const ACTOR_HEADER = 'x-praxis-actor';

/** Nome do autor ou `null` quando a chave de agente não declarou um autor válido. */
export function resolveActor(req, agents = AGENT_ACTORS) {
  if (req.praxisAuth?.type === 'mcp') return MCP_ACTOR;
  if (req.praxisAuth?.type !== 'api_key') return SESSION_ACTOR;
  const raw = req.get(ACTOR_HEADER);
  const name = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return agents.includes(name) ? name : null;
}

export const isSessionActor = (actor) => actor === SESSION_ACTOR;
