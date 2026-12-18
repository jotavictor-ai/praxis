import { Router } from 'express';
import { asyncRoute } from '../lib/asyncRoute.js';
import { resolveActor, AGENT_ACTORS } from '../services/business/actor.js';
import { BusinessError } from '../services/business/rules.js';
import { authorize } from '../services/business/permissions.js';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Dinheiro do negócio (Mission Control, fase 3A), montado em /api/business/money ANTES de /api/business.
 * Regras no serviço (`services/business/money.js`); aqui só o autor da gravação, o envelope e os erros.
 *
 * Autor: gravação pela chave dos agentes sem `X-Praxis-Actor` válido é 400 `ACTOR_REQUIRED` (como na
 * fase 1); quem pode gravar o quê vem da matriz única (`services/business/permissions.js`): fora dela,
 * 403 `actor_forbidden`. A sessão grava como `joao`.
 * Erros: `{ error: '<codigo>', message: '<frase em português>' }` (lote recusado traz `problems`);
 * 500 não vaza detalhe interno.
 */
export function createBusinessMoneyRouter({ money }) {
  if (!money) throw new TypeError('createBusinessMoneyRouter: informe o serviço money');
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
  const allow = (action) => (req, _res, next) => {
    authorize(req.businessActor, action);
    next();
  };

  router.post('/ingest/midas', allow('money.ingest'), asyncRoute(async (req, res) => { res.json(await money.ingestMidas(req.body, req.businessActor)); }));

  router.get('/summary', asyncRoute(async (req, res) => { res.json(await money.summary({ month: req.query.month })); }));
  router.get('/goal', asyncRoute(async (_req, res) => { res.json(await money.getMonthlyGoal()); }));
  router.put('/goal', allow('money.goal'), asyncRoute(async (req, res) => { res.json(await money.setMonthlyGoal(req.body)); }));
  router.get('/receivables', asyncRoute(async (req, res) => {
    const { status, deal, from, to } = req.query;
    res.json(await money.listReceivables({ status, deal, from, to }));
  }));
  router.post('/receivables', allow('money.receivable'), asyncRoute(async (req, res) => {
    res.status(201).json(await money.createReceivable(req.body, req.businessActor));
  }));
  router.post('/receivables/:id/receive', allow('money.receivable'), asyncRoute(async (req, res) => {
    const updated = await money.markReceived(req.params.id, req.body, req.businessActor);
    if (!updated) return res.status(404).json({ error: 'not_found', message: 'Recebimento não encontrado' });
    return res.json(updated);
  }));
  router.get('/costs', asyncRoute(async (req, res) => { res.json(await money.listCosts({ month: req.query.month })); }));
  router.put('/costs/:id/allocations', allow('money.allocations'), asyncRoute(async (req, res) => {
    const cost = await money.replaceAllocations(req.params.id, req.body, req.businessActor);
    if (!cost) return res.status(404).json({ error: 'not_found', message: 'Custo não encontrado' });
    return res.json(cost);
  }));

  // O Express só reconhece tratador de erro com 4 parâmetros.
  router.use((error, _req, res, _next) => {
    if (error instanceof BusinessError) return res.status(error.status).json({ error: error.code, message: error.message, ...error.extra });
    console.error('[business-money]', error?.code || error?.name || 'erro', error?.message);
    return res.status(500).json({ error: 'internal_error', message: 'Erro interno no dinheiro do negócio: nada foi gravado' });
  });

  return router;
}
