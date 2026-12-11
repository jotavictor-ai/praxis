/**
 * Esboço das rotas OAuth 2.1 (/api/oauth/*).
 * A Frente A substitui o corpo mantendo a assinatura createOAuthRouter({ controlDb, now }).
 */
import { Router } from 'express';
import { requireMcpEnabled } from '../lib/oauth/config.js';

function notImplemented(_req, res) {
  res.set('Cache-Control', 'no-store');
  return res.status(501).json({ error: 'not_implemented' });
}

export function createOAuthRouter({ controlDb: _controlDb, now: _now = () => Date.now() } = {}) {
  const router = Router();
  router.use(requireMcpEnabled);

  router.get('/authorize', notImplemented);
  router.get('/requests/:id', notImplemented);
  router.post('/requests/:id/decision', notImplemented);
  router.post('/token', notImplemented);
  router.post('/register', notImplemented);
  router.post('/revoke', notImplemented);
  router.get('/connections', notImplemented);
  router.delete('/connections/:clientId', notImplemented);

  return router;
}
