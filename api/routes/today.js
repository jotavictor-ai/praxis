import { Router } from 'express';
import { asyncRoute } from '../lib/asyncRoute.js';
import { publicServerError } from '../lib/publicServerError.js';

/**
 * Painel Hoje — mounted at /api/today.
 * Sempre exige autenticação (montado após createApiAuthMiddleware) e responde com Cache-Control: private, no-store.
 */
export function createTodayRouter({ todaySummary, hasFinanceModule = () => true }) {
  if (!todaySummary) throw new TypeError('createTodayRouter: informe o serviço todaySummary');
  const router = Router();

  router.get('/summary', asyncRoute(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try {
      const enabled = Boolean(await hasFinanceModule(req));
      const payload = await todaySummary.summary({ hasFinanceModule: enabled });
      return res.json(payload);
    } catch (error) {
      console.error('Today summary error:', error);
      return res.status(500).json(publicServerError(error));
    }
  }));

  return router;
}
