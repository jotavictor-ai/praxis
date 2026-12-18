/**
 * Rotas de ajuda e pedidos de suporte (/api/support/*).
 *
 * - Exigem sessão web (chave de agente -> 403 needs_session).
 * - Qualquer conta autenticada lê a configuração (incluindo e-mail opcional validado).
 * - Contas reais enviam até 5 pedidos por dia (demo -> 403 demo_account).
 * - Listar fila e marcar como resolvido: somente titular legado (outra conta -> 403 owner_only).
 */
import { Router } from 'express';
import { asyncRoute } from '../lib/asyncRoute.js';
import { resolveSupportEmail } from '../lib/support.js';

export function createSupportRouter({ support, env = () => process.env }) {
  const router = Router();

  router.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    if (req.praxisAuth?.type !== 'session' || !req.praxisOwner) {
      return res.status(403).json({
        error: 'Esta área exige uma sessão aberta no navegador.',
        code: 'needs_session',
      });
    }
    return next();
  });

  const requireOwner = (req, res) => {
    if (!req.praxisAuth.user?.legacy_owner || req.praxisAuth.user?.is_demo) {
      res.status(403).json({
        error: 'Apenas o titular desta Praxis pode ver e gerenciar os pedidos de suporte.',
        code: 'owner_only',
      });
      return false;
    }
    return true;
  };

  router.get('/config', asyncRoute(async (req, res) => {
    const isDemo = Boolean(req.praxisAuth.user?.is_demo);
    const quota = isDemo
      ? { daily_limit: 5, sent_today: 0, remaining_today: 5 }
      : await support.getQuota(req.praxisOwner);
    res.json({
      support_email: resolveSupportEmail(env),
      can_submit: !isDemo,
      ...quota,
    });
  }));

  router.post('/requests', asyncRoute(async (req, res) => {
    if (req.praxisAuth.user?.is_demo) {
      return res.status(403).json({
        error: 'Na demonstração não é possível enviar pedidos. Entre na sua conta para falar com a gente.',
        code: 'demo_account',
      });
    }
    const { subject, message } = req.body || {};
    const outcome = await support.submitRequest({
      user: req.praxisAuth.user,
      ownerRef: req.praxisOwner,
      subject,
      message,
    });
    return res.status(outcome.status).json(outcome.body);
  }));

  router.get('/requests', asyncRoute(async (req, res) => {
    if (!requireOwner(req, res)) return;
    const requests = await support.listAll();
    res.json({ requests });
  }));

  router.post('/requests/:id/resolve', asyncRoute(async (req, res) => {
    if (!requireOwner(req, res)) return;
    const updated = await support.resolveRequest(req.params.id);
    if (!updated) {
      return res.status(404).json({
        error: 'Pedido de suporte não encontrado.',
        code: 'not_found',
      });
    }
    return res.json({ request: updated });
  }));

  return router;
}
