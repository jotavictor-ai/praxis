import { Router } from 'express';
import { asyncRoute } from '../lib/asyncRoute.js';
import { resolveActor, AGENT_ACTORS } from '../services/business/actor.js';
import { BusinessError } from '../services/business/rules.js';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Infra do Mission Control, montada em /api/infra. Regras no serviço (`services/infra/`); aqui só o
 * autor da gravação, o envelope e os erros, iguais aos de /api/business.
 *
 * Autor: toda gravação pela chave dos agentes exige `X-Praxis-Actor` válido (400 `ACTOR_REQUIRED`);
 * a sessão grava como `joao`. Quem pode gravar o quê é do serviço (403 `actor_forbidden`).
 * Erros: `{ error: '<codigo>', message: '<frase em português>' }`; 500 não vaza detalhe interno.
 */
export function createInfraRouter({ infra }) {
  if (!infra) throw new TypeError('createInfraRouter: informe o serviço infra');
  const router = Router();

  router.use((req, res, next) => {
    const actor = resolveActor(req);
    if (!actor && !READ_METHODS.has(req.method)) {
      return res.status(400).json({
        error: 'ACTOR_REQUIRED',
        message: `Gravação de agente precisa do cabeçalho X-Praxis-Actor com um destes: ${AGENT_ACTORS.join(', ')}`,
      });
    }
    req.infraActor = actor;
    return next();
  });

  const found = (res, value) => (value === null
    ? res.status(404).json({ error: 'not_found', message: 'Monitor não encontrado' })
    : res.json(value));

  router.post('/ingest/argos', asyncRoute(async (req, res) => { res.json(await infra.ingestArgos(req.body, req.infraActor)); }));
  router.get('/overview', asyncRoute(async (_req, res) => { res.json(await infra.overview()); }));
  router.get('/monitors', asyncRoute(async (req, res) => { res.json(await infra.listMonitors({ deal: req.query.deal })); }));
  router.get('/monitors/:key/readings', asyncRoute(async (req, res) => found(res, await infra.listReadings(req.params.key, { limit: req.query.limit }))));
  router.patch('/monitors/:key', asyncRoute(async (req, res) => found(res, await infra.patchMonitor(req.params.key, req.body, req.infraActor))));

  // O Express só reconhece tratador de erro com 4 parâmetros.
  router.use((error, _req, res, _next) => {
    if (error instanceof BusinessError) return res.status(error.status).json({ error: error.code, message: error.message, ...error.extra });
    console.error('[infra]', error?.code || error?.name || 'erro', error?.message);
    return res.status(500).json({ error: 'internal_error', message: 'Erro interno na infra do Mission Control: nada foi gravado' });
  });

  return router;
}
