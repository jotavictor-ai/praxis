import { Router } from 'express';
import { asyncRoute } from '../lib/asyncRoute.js';
import { fortalezaDay, isDateKey } from '../lib/dayStreak.js';
import { isReviewSource, reviewSummary } from '../services/reviewSummary.js';

/**
 * Weekly reviews — mounted at /api/weekly-reviews.
 * Regras no serviço (`services/weeklyReviews.js`); envelope igual ao da rota antiga, congelada em
 * `test-support/oracles/weeklyReviews.bcbadad.js` para a prova de paridade.
 */
export function createWeeklyReviewsRouter({ weeklyReviews }) {
  if (!weeklyReviews) throw new TypeError('createWeeklyReviewsRouter: informe o serviço weeklyReviews');
  const router = Router();

  router.get('/', asyncRoute(async (req, res) => {
    res.json(await weeklyReviews.list(req.query.limit));
  }));

  router.get('/current', asyncRoute(async (req, res) => {
    res.json(await weeklyReviews.current(req.query.date));
  }));

  router.post('/', asyncRoute(async (req, res) => {
    const { status, review } = await weeklyReviews.save(req.body);
    res.status(status).json(review);
  }));

  router.delete('/:id', asyncRoute(async (req, res) => {
    res.json(await weeklyReviews.remove(req.params.id));
  }));

  return router;
}

export function createReviewSummaryRouter({ storage, now = () => new Date() }) {
  const router = Router();
  router.get('/summary', asyncRoute(async (req, res) => {
    const today = fortalezaDay(now());
    const { period = 'week', date = today, source } = req.query;
    if (!['week', 'month'].includes(period) || !isDateKey(date)) {
      return res.status(400).json({ error: 'Informe week ou month e uma data válida no formato AAAA-MM-DD.' });
    }
    if (source !== undefined && !isReviewSource(source)) {
      return res.status(400).json({ error: 'Escolha uma área da revisão.' });
    }
    const summary = await reviewSummary(storage, { period, date, source, today });
    if (source && summary.blocks[source].error) return res.status(503).json(summary.blocks[source]);
    return res.json(summary);
  }));
  return router;
}
