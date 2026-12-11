/**
 * Endpoint MCP (/api/mcp) · Streamable HTTP sem sessão, resposta JSON, protegido por Bearer OAuth.
 * Mantém a assinatura createMcpRouter({ controlDb, tenant, services, now }) exigida pela Fundação.
 */
import { Router } from 'express';
import { requireMcpEnabled } from '../lib/oauth/config.js';
import { createMcpBearerAuth, createMcpRateLimiter } from '../lib/mcp/auth.js';

function methodNotAllowed(_req, res) {
  res.set('Allow', 'POST');
  res.set('Cache-Control', 'no-store');
  return res.status(405).json({ error: 'method_not_allowed' });
}

function defaultNotImplemented(_req, res) {
  res.set('Cache-Control', 'no-store');
  return res.status(501).json({ error: 'not_implemented' });
}

export function createMcpRouter({
  controlDb,
  tenant: _tenant,
  services: _services,
  now = () => Date.now(),
  handlePost = null,
  rateLimits = {},
} = {}) {
  const router = Router();
  router.use(requireMcpEnabled);

  const bearerAuth = createMcpBearerAuth({ controlDb, now });
  const limiter = createMcpRateLimiter({ ...rateLimits, now });

  router.get('/', methodNotAllowed);
  router.delete('/', methodNotAllowed);

  router.post('/', bearerAuth, (req, res, next) => {
    const verdict = limiter.consume({
      userId: req.mcpAuth.user.id,
      clientId: req.mcpAuth.clientId,
      body: req.body,
    });
    if (!verdict.allowed) {
      res.set('Cache-Control', 'no-store');
      res.set('Retry-After', String(verdict.retryAfterSeconds));
      return res.status(429).json({
        error: 'rate_limit_exceeded',
        message: 'Limite de chamadas MCP excedido. Tente novamente em instantes.',
        retry_after: verdict.retryAfterSeconds,
      });
    }
    return next();
  }, (req, res, next) => {
    const handler = typeof handlePost === 'function' ? handlePost : defaultNotImplemented;
    return Promise.resolve(handler(req, res, next)).catch(next);
  });

  router.all('/', methodNotAllowed);

  return router;
}
