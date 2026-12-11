/**
 * Esboço das rotas de descoberta OAuth/MCP (montadas em /.well-known).
 * A Frente A substitui o corpo mantendo a assinatura createWellKnownRouter({ controlDb, now }).
 */
import { Router } from 'express';
import { requireMcpEnabled } from '../lib/oauth/config.js';

function notImplemented(_req, res) {
  res.set('Cache-Control', 'no-store');
  return res.status(501).json({ error: 'not_implemented' });
}

export function createWellKnownRouter({ controlDb: _controlDb, now: _now = () => Date.now() } = {}) {
  const router = Router();
  router.use(requireMcpEnabled);

  router.get('/oauth-protected-resource', notImplemented);
  router.get('/oauth-protected-resource/api/mcp', notImplemented);
  router.get('/oauth-authorization-server', notImplemented);
  router.get('/openid-configuration', notImplemented);

  return router;
}
