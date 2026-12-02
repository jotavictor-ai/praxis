import { Router } from 'express';
import { asyncRoute } from '../lib/asyncRoute.js';
import { resolveActor, AGENT_ACTORS } from '../services/business/actor.js';
import { BusinessError } from '../services/business/rules.js';
import { authorize } from '../services/business/permissions.js';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Mission Control (negócios), montado em /api/business. Regras no serviço
 * (`services/business/index.js`); aqui só o autor da gravação, o envelope e os erros.
 *
 * Autor: toda gravação (POST, PATCH) pela chave dos agentes exige `X-Praxis-Actor` válido; a sessão
 * grava como `joao`. Vale só para estas rotas: nenhuma outra rota da API muda.
 * Quem pode gravar o quê: a matriz única (`services/business/permissions.js`), conferida antes do
 * serviço (403 `actor_forbidden`). O registro de evento confere no serviço, porque depende da categoria
 * do negócio lida na mesma transação.
 * Erros: `{ error: '<codigo>', message: '<frase em português>' }`; 500 não vaza detalhe interno.
 */
export function createBusinessRouter({ business }) {
  if (!business) throw new TypeError('createBusinessRouter: informe o serviço business');
  const router = Router();

  router.use((req, res, next) => {
    const actor = resolveActor(req);
    if (!actor && !READ_METHODS.has(req.method)) {
      return res.status(400).json({
        error: 'ACTOR_REQUIRED',
        message: `Gravação de agente precisa do cabeçalho X-Praxis-Actor com um destes: ${AGENT_ACTORS.join(', ')}`,
      });
    }
    req.businessActor = actor;
    return next();
  });

  /** Middleware da matriz: o contexto sai do pedido (corpo do PATCH, por exemplo). */
  const allow = (action, context = () => ({})) => (req, _res, next) => {
    authorize(req.businessActor, action, context(req));
    next();
  };
  const patchFields = (req) => ({ body: req.body });

  const found = (res, value, what) => (value === null
    ? res.status(404).json({ error: 'not_found', message: `${what} não encontrado` })
    : res.json(value));

  router.get('/overview', asyncRoute(async (_req, res) => { res.json(await business.overview()); }));

  router.get('/clients', asyncRoute(async (req, res) => { res.json(await business.listClients({ status: req.query.status })); }));
  router.post('/clients', allow('client.write'), asyncRoute(async (req, res) => { res.status(201).json(await business.createClient(req.body, req.businessActor)); }));
  router.get('/clients/:id', asyncRoute(async (req, res) => found(res, await business.getClient(req.params.id), 'Cliente')));
  router.patch('/clients/:id', allow('client.write'), asyncRoute(async (req, res) => found(res, await business.patchClient(req.params.id, req.body, req.businessActor), 'Cliente')));

  router.get('/deals', asyncRoute(async (req, res) => {
    const { stage, client_id: clientId, type } = req.query;
    res.json(await business.listDeals({ stage, client_id: clientId, type }));
  }));
  router.post('/deals', allow('deal.create'), allow('deal.patch', patchFields), asyncRoute(async (req, res) => { res.status(201).json(await business.createDeal(req.body, req.businessActor)); }));
  router.get('/deals/:id', asyncRoute(async (req, res) => found(res, await business.getDeal(req.params.id), 'Negócio')));
  router.patch('/deals/:id', allow('deal.patch', patchFields), asyncRoute(async (req, res) => found(res, await business.patchDeal(req.params.id, req.body, req.businessActor), 'Negócio')));
  router.post('/deals/:id/stage', allow('deal.stage'), asyncRoute(async (req, res) => found(res, await business.changeStage(req.params.id, req.body, req.businessActor), 'Negócio')));

  router.get('/events', asyncRoute(async (req, res) => {
    const { entity_type: entityType, entity_id: entityId, limit } = req.query;
    found(res, await business.listEvents({ entity_type: entityType, entity_id: entityId, limit }), 'Registro');
  }));
  router.get('/activity', asyncRoute(async (req, res) => {
    const { actor, entity_type: entityType, kind, limit, before } = req.query;
    res.json(await business.activity({ actor, entity_type: entityType, kind, limit, before }));
  }));
  router.post('/events', asyncRoute(async (req, res) => { res.status(201).json(await business.createEvent(req.body, req.businessActor)); }));

  // O Express só reconhece tratador de erro com 4 parâmetros.
  router.use((error, _req, res, _next) => {
    if (error instanceof BusinessError) return res.status(error.status).json({ error: error.code, message: error.message, ...error.extra });
    console.error('[business]', error?.code || error?.name || 'erro', error?.message);
    return res.status(500).json({ error: 'internal_error', message: 'Erro interno no Mission Control: nada foi gravado' });
  });

  return router;
}
