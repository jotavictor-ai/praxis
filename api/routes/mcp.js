/**
 * Endpoint MCP (/api/mcp) · Streamable HTTP sem sessão, resposta JSON, protegido por Bearer OAuth.
 * Mantém a assinatura createMcpRouter({ controlDb, tenant, services, now }) exigida pela Fundação.
 */
import { Router } from 'express';
import { requireMcpEnabled } from '../lib/oauth/config.js';
import { createMcpBearerAuth, createMcpRateLimiter } from '../lib/mcp/auth.js';
import { createMcpAuditor } from '../lib/mcp/audit.js';
import { createMcpIdempotencyStore } from '../lib/mcp/idempotency.js';
import { buildTools } from '../lib/mcp/tools/index.js';
import { handleMcpHttpRequest } from '../lib/mcp/server.js';

function methodNotAllowed(_req, res) {
  res.set('Allow', 'POST');
  res.set('Cache-Control', 'no-store');
  return res.status(405).json({ error: 'method_not_allowed' });
}

function firstToolName(body) {
  const list = Array.isArray(body) ? body : (body && typeof body === 'object' ? [body] : []);
  for (const msg of list) {
    if (msg && typeof msg === 'object' && msg.method === 'tools/call' && typeof msg.params?.name === 'string') {
      return msg.params.name;
    }
  }
  return null;
}

export function createMcpRouter({
  controlDb,
  tenant,
  services,
  now = () => Date.now(),
  handlePost = null,
  tools = null,
  rateLimits = {},
  idempotency = null,
  auditor = null,
  accountActivity = null,
  // Portão de plano (FROZEN LF2/3 5): conta não titular sem o direito `mcp` = 402, depois do Bearer.
  planGuard = null,
} = {}) {
  const router = Router();
  router.use(requireMcpEnabled);

  const bearerAuth = createMcpBearerAuth({ controlDb, now, accountActivity });
  const limiter = createMcpRateLimiter({ ...rateLimits, now });
  const resolvedTools = tools ?? buildTools();
  const resolvedIdempotency = idempotency ?? createMcpIdempotencyStore({ now });
  const resolvedAuditor = auditor ?? createMcpAuditor({ controlDb, now });

  router.get('/', methodNotAllowed);
  router.delete('/', methodNotAllowed);

  const guardPlan = typeof planGuard === 'function' ? planGuard : (_req, _res, next) => next();
  router.post('/', bearerAuth, guardPlan, (req, res, next) => {
    const verdict = limiter.consume({
      userId: req.mcpAuth.user.id,
      clientId: req.mcpAuth.clientId,
      body: req.body,
    });
    if (!verdict.allowed) {
      resolvedAuditor?.record({
        userId: req.mcpAuth.user.id,
        clientId: req.mcpAuth.clientId,
        tool: firstToolName(req.body),
        status: 'rate_limited',
        ms: 0,
        rid: req.requestId ?? null,
      });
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
    const run = typeof handlePost === 'function'
      ? () => handlePost(req, res, next)
      : () => handleMcpHttpRequest(req, res, {
          tenant,
          services,
          tools: resolvedTools,
          idempotency: resolvedIdempotency,
          auditor: resolvedAuditor,
          now,
        });
    return Promise.resolve(run()).catch(next);
  });

  return router;
}
