/**
 * Rotas OAuth 2.1 (/api/oauth/*).
 * Assinatura compatível com server.js: createOAuthRouter({ controlDb, now, ...opções de teste }).
 */
import { Router } from 'express';
import { requireMcpEnabled } from '../lib/oauth/config.js';
import { createOAuthLimiters } from '../lib/oauth/limits.js';
import { OAuthStoreError, registerDcrClient } from '../lib/oauth/store.js';

function notImplemented(_req, res) {
  res.set('Cache-Control', 'no-store');
  return res.status(501).json({ error: 'not_implemented' });
}

export function createOAuthRouter({
  controlDb,
  now = () => Date.now(),
  fetchCimd: _fetchCimd,
  limiters,
} = {}) {
  const router = Router();
  const activeLimiters = limiters || createOAuthLimiters({ now });
  router.use(requireMcpEnabled);

  router.get('/authorize', notImplemented);
  router.get('/requests/:id', notImplemented);
  router.post('/requests/:id/decision', notImplemented);
  router.post('/token', notImplemented);

  router.post('/register', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const limit = activeLimiters.consumeRegister(req);
    if (!limit.allowed) {
      res.set('Retry-After', String(limit.retryAfterSeconds));
      return res.status(429).json({
        error: 'too_many_requests',
        error_description: 'Limite de registros atingido. Tente novamente mais tarde.',
      });
    }

    try {
      const { response } = registerDcrClient(controlDb, req.body, { now });
      return res.status(201).json(response);
    } catch (error) {
      if (error instanceof OAuthStoreError) {
        return res.status(error.status).json({
          error: error.code,
          error_description: error.description,
        });
      }
      return res.status(500).json({
        error: 'server_error',
        error_description: 'Não foi possível registrar o cliente.',
      });
    }
  });

  router.post('/revoke', notImplemented);
  router.get('/connections', notImplemented);
  router.delete('/connections/:clientId', notImplemented);

  return router;
}
