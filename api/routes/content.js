import { Router } from 'express';
import { asyncRoute } from '../lib/asyncRoute.js';
import { BusinessError } from '../services/business/rules.js';
import { contentActor } from '../services/content/permissions.js';
import { createContentService } from '../services/content/index.js';

export function createContentRouter(options) {
  const router = Router(), content = createContentService(options);
  router.use((req, res, next) => {
    if (!req.praxisAuth) return res.status(401).json({ error: 'auth_required', message: 'Entre na Praxis para abrir o quadro.' });
    req.contentActor = contentActor(req);
    req.contentScope = { demo: Boolean(req.praxisAuth.user?.is_demo) };
    next();
  });
  const send = (run, status = 200) => asyncRoute(async (req, res) => res.status(status).json(await run(req)));
  router.get('/cards', send(req => content.list(req.query, req.contentActor, req.contentScope)));
  router.get('/cards/:id', send(req => content.detail(req.params.id, req.contentActor)));
  for (const action of ['approve', 'reject', 'request-adjustment']) {
    router.post('/cards/:id/' + action, send(req => content.review(req.params.id, action, req.body, req.contentActor)));
  }
  router.use((req, res, next) => {
    if (req.praxisAuth.type === 'api_key' && !req.contentActor && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      return res.status(400).json({ error: 'ACTOR_REQUIRED', message: 'Informe seu agente em X-Praxis-Actor.' });
    }
    next();
  });
  router.post('/cards', send(req => content.create(req.body, req.contentActor, req.contentScope), 201));
  router.patch('/cards/:id', send(req => content.edit(req.params.id, req.body, req.contentActor, req.contentScope)));
  router.post('/cards/:id/move', send(req => content.move(req.params.id, req.body, req.contentActor)));
  router.post('/cards/:id/result', send(req => content.recordResult(req.params.id, req.body, req.contentActor)));
  router.post('/cards/:id/remind', send(req => content.remind(req.params.id, req.body, req.contentActor), 201));
  router.use((err, _req, res, _next) => {
    if (err instanceof BusinessError) return res.status(err.status).json({ error: err.code, message: err.message, ...err.extra });
    return res.status(500).json({ error: 'internal_error', message: 'Não foi possível concluir. Tente novamente.' });
  });
  return router;
}
