/**
 * Rotas públicas da porta de entrada (registradas antes do middleware de autenticação).
 * Sem log de token, senha, nome ou contato; todas as respostas levam Cache-Control: no-store.
 */
import {
  createSession,
  getSessionFromRequest,
  isVisitorDemoUser,
  serializeAuthUser,
} from '../praxisAuth.js';
import { createVisitorDemo, isPublicDemoEnabled } from '../lib/demoAccounts.js';
import { createDualRateLimiter } from '../lib/portaLimits.js';

export function registerPortaPublicRoutes(app, {
  controlDb,
  dataDir,
  secureCookie = true,
  closeConnections = null,
  seedDemo,
  now = () => Date.now(),
  demoLimiter = createDualRateLimiter({ windowMs: 10 * 60 * 1000, maxPerClient: 5, maxGlobal: 30, now }),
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
}
