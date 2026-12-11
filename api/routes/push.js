import { Router } from 'express';
import { asyncRoute } from '../lib/asyncRoute.js';
import { parsePreferences, parseSubscription, validEndpoint } from '../services/push.js';

const DEMO_PUSH_ERROR = {
  error: 'Notificações externas estão desativadas no modo demonstração.',
  code: 'demo_blocked',
};

export function createPushRouter(push) {
  const router = Router();
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (req.praxisAuth?.type !== 'session') return res.status(401).json({ error: 'Entre na sua conta para configurar os avisos.' });
    if (req.praxisAuth?.user?.is_demo && req.method === 'POST' && (req.path === '/subscriptions' || req.path === '/test')) {
      return res.status(403).json(DEMO_PUSH_ERROR);
    }
    if (!push.publicKey) return res.status(503).json({ error: 'As notificações estão indisponíveis no servidor.' });
    return next();
  });
  router.get('/public-key', (_, res) => res.json({ publicKey: push.publicKey }));
  router.get('/status', asyncRoute(async (req, res) => {
    const value = req.get('X-Praxis-Push-Endpoint') ?? req.query.endpoint;
    const endpoint = validEndpoint(value);
    if (value !== undefined && !endpoint) return res.status(400).json({ error: 'Endereço de inscrição inválido.' });
    res.json(await push.status(endpoint));
  }));
  router.post('/subscriptions', asyncRoute(async (req, res) => {
    if (req.praxisAuth?.user?.is_demo) return res.status(403).json(DEMO_PUSH_ERROR);
    const input = parseSubscription(req.body, req.get('user-agent'));
    if (!input) return res.status(400).json({ error: 'A inscrição deste aparelho é inválida.' });
    res.json(await push.subscribe(input));
  }));
  router.delete('/subscriptions', asyncRoute(async (req, res) => {
    const endpoint = validEndpoint(req.body?.endpoint);
    if (!endpoint) return res.status(400).json({ error: 'Endereço de inscrição inválido.' });
    await push.unsubscribe(endpoint);
    res.sendStatus(204);
  }));
  router.put('/preferences', asyncRoute(async (req, res) => {
    const fields = parsePreferences(req.body);
    if (!fields) return res.status(400).json({ error: 'Confira os horários e as opções dos lembretes.' });
    res.json(await push.updatePreferences(fields));
  }));
  router.post('/test', asyncRoute(async (req, res) => {
    if (req.praxisAuth?.user?.is_demo) return res.status(403).json(DEMO_PUSH_ERROR);
    const result = await push.test();
    if (result.wait) return res.set('Retry-After', String(result.wait)).status(429).json({ error: 'Espere 30 segundos entre dois testes.' });
    res.json(result);
  }));
  return router;
}
