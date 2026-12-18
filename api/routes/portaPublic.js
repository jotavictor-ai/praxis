/**
 * Rotas públicas da porta de entrada (registradas antes do middleware de autenticação).
 * Sem log de token, senha, nome ou contato; todas as respostas levam Cache-Control: no-store.
 */
import {
  createSession,
  getSessionFromRequest,
  isVisitorDemoUser,
  serializeAuthUser,
  setSessionCookie,
} from '../praxisAuth.js';
import { createVisitorDemo, isAccessRequestsEnabled, isPublicDemoEnabled, removeUserDbFiles } from '../lib/demoAccounts.js';
import { acceptInviteToken, findOpenInviteByToken, InviteFlowError } from '../lib/invites.js';
import { AccessRequestError, submitAccessRequest } from '../lib/accessRequests.js';
import { createDualRateLimiter } from '../lib/portaLimits.js';
import { termsStatus } from '../lib/legal.js';

export function registerPortaPublicRoutes(app, {
  controlDb,
  dataDir,
  secureCookie = true,
  closeConnections = null,
  seedDemo,
  provisionUserDb = null,
  now = () => Date.now(),
  demoLimiter = createDualRateLimiter({ windowMs: 10 * 60 * 1000, maxPerClient: 5, maxGlobal: 30, now }),
  inviteLimiter = createDualRateLimiter({ windowMs: 10 * 60 * 1000, maxPerClient: 10, maxGlobal: 60, now }),
  requestsLimiter = createDualRateLimiter({ windowMs: 60 * 60 * 1000, maxPerClient: 5, maxGlobal: 30, now }),
}) {
  app.post('/api/auth/demo', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isPublicDemoEnabled()) {
      return res.status(403).json({
        error: 'A demonstração pública está desativada no momento.',
        code: 'demo_disabled',
      });
    }

    const currentNow = now();
    const existingSession = getSessionFromRequest(controlDb, req);
    if (existingSession) {
      if (isVisitorDemoUser(existingSession)) {
        return res.status(200).json({
          user: serializeAuthUser(existingSession, currentNow),
          auth: 'session',
        });
      }
      return res.status(409).json({
        error: 'Você já está conectado em outra conta. Saia antes de abrir a demonstração.',
        code: 'already_signed_in',
      });
    }

    const limit = demoLimiter.consume(req);
    if (!limit.allowed) {
      res.set('Retry-After', String(limit.retryAfterSeconds));
      return res.status(429).json({
        error: 'Muitas demonstrações abertas agora. Tente novamente em alguns minutos.',
        code: 'demo_busy',
        retry_after_seconds: limit.retryAfterSeconds,
      });
    }

    const created = createVisitorDemo(controlDb, {
      dataDir,
      closeConnections,
      seedDemo,
      now: currentNow,
    });
    if (!created.ok) {
      if (created.status === 429) {
        res.set('Retry-After', String(created.retryAfterSeconds));
        return res.status(429).json({
          error: 'Muitas demonstrações abertas no momento. Tente novamente em alguns minutos.',
          code: 'demo_busy',
          retry_after_seconds: created.retryAfterSeconds,
        });
      }
      return res.status(503).json({
        error: 'Não foi possível preparar a demonstração agora. Tente novamente em instantes.',
        code: 'demo_unavailable',
      });
    }

    createSession(controlDb, created.user.id, res, { secureCookie, expiresAt: created.expiresAt });
    return res.status(201).json({
      user: serializeAuthUser(created.user, currentNow),
      auth: 'session',
    });
  });

  app.get('/api/auth/invite/:token', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const limit = inviteLimiter.consume(req);
    if (!limit.allowed) {
      res.set('Retry-After', String(limit.retryAfterSeconds));
      return res.status(429).json({
        error: 'Muitas tentativas de convite. Tente novamente em alguns minutos.',
        code: 'invite_busy',
        retry_after_seconds: limit.retryAfterSeconds,
      });
    }

    const invite = findOpenInviteByToken(controlDb, req.params.token, { now: now() });
    if (!invite) {
      return res.status(404).json({
        error: 'Este convite não é válido ou já expirou.',
        code: 'invite_invalid',
      });
    }
    return res.json({
      valid: true,
      name_hint: invite.name_hint ?? '',
      expires_at: invite.expires_at,
      is_founder: Boolean(invite.is_founder),
    });
  });

  app.post('/api/auth/invite/:token/accept', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const limit = inviteLimiter.consume(req);
    if (!limit.allowed) {
      res.set('Retry-After', String(limit.retryAfterSeconds));
      return res.status(429).json({
        error: 'Muitas tentativas de convite. Tente novamente em alguns minutos.',
        code: 'invite_busy',
        retry_after_seconds: limit.retryAfterSeconds,
      });
    }

    try {
      const result = await acceptInviteToken(controlDb, req.params.token, req.body || {}, {
        now,
        provisionUserDb,
        cleanupFailedProvision: (userId) => {
          try { closeConnections?.(userId); } catch { /* melhor esforço */ }
          removeUserDbFiles(dataDir, userId);
        },
      });
      setSessionCookie(res, result.sessionToken, {
        secureCookie,
        maxAgeSeconds: result.maxAgeSeconds,
      });
      return res.status(201).json({
        user: serializeAuthUser(result.user, now()),
        auth: 'session',
        terms: termsStatus(result.user),
      });
    } catch (error) {
      if (error instanceof InviteFlowError) {
        return res.status(error.status).json({ error: error.message, code: error.code });
      }
      console.error('[invite] falha ao aceitar convite:', error?.code || error?.name || 'Error');
      return res.status(500).json({
        error: 'Não foi possível concluir o cadastro agora. Tente novamente.',
        code: 'invite_accept_failed',
      });
    }
  });

  app.post('/api/auth/access-request', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAccessRequestsEnabled()) {
      return res.status(403).json({
        error: 'Os pedidos de acesso estão pausados no momento.',
        code: 'requests_disabled',
      });
    }

    const limit = requestsLimiter.consume(req);
    if (!limit.allowed) {
      res.set('Retry-After', String(limit.retryAfterSeconds));
      return res.status(429).json({
        error: 'Muitos pedidos enviados agora. Tente novamente mais tarde.',
        code: 'requests_busy',
        retry_after_seconds: limit.retryAfterSeconds,
      });
    }

    try {
      submitAccessRequest(controlDb, req.body || {}, { now: now() });
      return res.status(201).json({ ok: true });
    } catch (error) {
      if (error instanceof AccessRequestError) {
        return res.status(error.status).json({ error: error.message, code: error.code });
      }
      console.error('[access-request] falha ao registrar pedido:', error?.code || error?.name || 'Error');
      return res.status(500).json({
        error: 'Não foi possível registrar seu pedido agora. Tente novamente.',
        code: 'access_request_failed',
      });
    }
  });
}
