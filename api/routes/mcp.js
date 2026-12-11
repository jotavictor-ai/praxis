/**
 * Esboço do endpoint MCP (/api/mcp).
 * A Frente B substitui o corpo mantendo a assinatura createMcpRouter({ controlDb, tenant, services, now }).
 */
import { Router } from 'express';
import { requireMcpEnabled } from '../lib/oauth/config.js';

function notImplemented(_req, res) {
  res.set('Cache-Control', 'no-store');
  return res.status(501).json({ error: 'not_implemented' });
}

export function createMcpRouter({
  controlDb: _controlDb,
  tenant: _tenant,
  services: _services,
  now: _now = () => Date.now(),
} = {}) {
  const router = Router();
  router.use(requireMcpEnabled);

  router.post('/', notImplemented);
  router.get('/', notImplemented);
  router.delete('/', notImplemented);

  return router;
}
