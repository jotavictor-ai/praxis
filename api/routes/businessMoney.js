import { Router } from 'express';
import { asyncRoute } from '../lib/asyncRoute.js';
import { resolveActor, AGENT_ACTORS, SESSION_ACTOR } from '../services/business/actor.js';
import { BusinessError } from '../services/business/rules.js';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
/** Quem grava dinheiro do negócio: o Midas (dono do cadastro) ou o João pela sessão. */
const MONEY_WRITERS = Object.freeze(['midas', SESSION_ACTOR]);

/**
 * Dinheiro do negócio (Mission Control, fase 3A), montado em /api/business/money ANTES de /api/business.
 * Regras no serviço (`services/business/money.js`); aqui só o autor da gravação, o envelope e os erros.
 *
 * Autor: gravação pela chave dos agentes sem `X-Praxis-Actor` válido é 400 `ACTOR_REQUIRED` (como na
 * fase 1); agente válido que não é o Midas é 403 `actor_forbidden`. A sessão grava como `joao`.
 * Erros: `{ error: '<codigo>', message: '<frase em português>' }` (lote recusado traz `problems`);
 * 500 não vaza detalhe interno.
 */
export function createBusinessMoneyRouter({ money }) {
  if (!money) throw new TypeError('createBusinessMoneyRouter: informe o serviço money');
  const router = Router();

  router.use((req, res, next) => {
    const actor = resolveActor(req);
    if (!READ_METHODS.has(req.method)) {
      if (!actor) {
        return res.status(400).json({
          error: 'ACTOR_REQUIRED',
          message: `Gravação de agente precisa do cabeçalho X-Praxis-Actor com um destes: ${AGENT_ACTORS.join(', ')}`,
        });
      }
      if (!MONEY_WRITERS.includes(actor)) {
        return res.status(403).json({ error: 'actor_forbidden', message: 'Dinheiro do negócio só é gravado pelo Midas ou pelo João' });
      }
    }
    req.businessActor = actor;
    return next();
  });

  router.post('/ingest/midas', asyncRoute(async (req, res) => { res.json(await money.ingestMidas(req.body, req.businessActor)); }));

  router.get('/summary', asyncRoute(async (req, res) => { res.json(await money.summary({ month: req.query.month })); }));
  router.get('/receivables', asyncRoute(async (req, res) => {
    const { status, deal, from, to } = req.query;
    res.json(await money.listReceivables({ status, deal, from, to }));
  }));
  router.get('/costs', asyncRoute(async (req, res) => { res.json(await money.listCosts({ month: req.query.month })); }));
  router.put('/costs/:id/allocations', asyncRoute(async (req, res) => {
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
