import { Router } from 'express';
import { asyncRoute } from '../lib/asyncRoute.js';

/**
 * Wellness router — mounted at /api/wellness.
 * Regras no serviço (`services/routine/focusWellness.js`); envelope igual ao da rota antiga,
 * congelada em `test-support/oracles/wellness.bcbadad.js` para a prova de paridade.
 */
export function createWellnessRouter({ wellness }) {
  if (!wellness) throw new TypeError('createWellnessRouter: informe o serviço wellness');
  const router = Router();

  router.get('/', asyncRoute(async (req, res) => {
    res.json(await wellness.list({ date: req.query.date, from: req.query.from, to: req.query.to }));
  }));

  router.post('/', asyncRoute(async (req, res) => {
    if (!req.body.date) return res.status(400).json({ error: 'date required' });
    const water = req.body.water_ml;
    if (water != null && (!Number.isSafeInteger(water) || water < 0)) {
      return res.status(400).json({ error: 'Informe a água em mililitros inteiros, a partir de zero.' });
    }
    const { created, row } = await wellness.upsert(req.body);
    res.status(created ? 201 : 200).json(row);
  }));

  return router;
}
