import { Router } from 'express';
import { asyncRoute } from '../lib/asyncRoute.js';
import { publicServerError } from '../lib/publicServerError.js';

export const MAX_MANUAL_XP = 5000;

/**
 * Gamification — mounted at /api/gamification.
 * Regras no serviço (`services/routine/gamification.js`); envelope igual ao da rota antiga, congelada em
 * `test-support/oracles/gamification.bcbadad.js` para a prova de paridade.
 */
export function createGamificationRouter({ gamification, ranking = null }) {
  if (!gamification) throw new TypeError('createGamificationRouter: informe o serviço gamification');
  const router = Router();
  const ownerOf = (req) => req?.praxisOwner ?? req?.praxisAuth?.user?.id ?? null;

  router.get('/', asyncRoute(async (req, res) => {
    try {
      res.json(await gamification.summary());
    } catch (error) {
      console.error('Gamification GET error:', error);
      res.status(500).json(publicServerError(error));
    }
  }));

  router.post('/add-xp', asyncRoute(async (req, res) => {
    try {
      const { amount, reason } = req.body || {};
      if (!amount || typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
        return res.status(400).json({ error: 'amount must be a positive number' });
      }
      if (amount > MAX_MANUAL_XP) {
        return res.status(400).json({
          error: `amount must be at most ${MAX_MANUAL_XP}`,
          code: 'xp_limit_exceeded',
        });
      }
      res.json(await gamification.addXp({ amount, reason }));
    } catch (error) {
      console.error('Add XP error:', error);
      res.status(500).json(publicServerError(error));
    }
  }));

  router.post('/check-achievements', asyncRoute(async (req, res) => {
    try {
      res.json(await gamification.checkAchievements());
    } catch (error) {
      console.error('Check achievements error:', error);
      res.status(500).json(publicServerError(error));
    }
  }));

  router.put('/featured-achievements', asyncRoute(async (req, res) => {
    try {
      const ids = req.body?.achievement_ids;
      const out = await gamification.setFeaturedAchievements(ids);
      res.status(out.status).json(out.body);
    } catch (error) {
      console.error('Featured achievements PUT error:', error);
      res.status(500).json(publicServerError(error));
    }
  }));

  router.get('/shop', asyncRoute(async (req, res) => {
    try {
      res.json(await gamification.shop());
    } catch (error) {
      console.error('Shop GET error:', error);
      res.status(500).json(publicServerError(error));
    }
  }));

  router.post('/shop/buy', asyncRoute(async (req, res) => {
    try {
      const itemId = req.body?.item_id;
      const out = await gamification.buyItem(itemId);
      res.status(out.status).json(out.body);
    } catch (error) {
      console.error('Shop buy error:', error);
      res.status(500).json(publicServerError(error));
    }
  }));

  router.post('/shop/equip', asyncRoute(async (req, res) => {
    try {
      const itemId = req.body?.item_id;
      const out = await gamification.equipItem(itemId);
      res.status(out.status).json(out.body);
    } catch (error) {
      console.error('Shop equip error:', error);
      res.status(500).json(publicServerError(error));
    }
  }));

  router.get('/ranking', asyncRoute(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    if (!ranking) return res.status(503).json({ error: 'Ranking indisponível no momento.' });
    try {
      res.json(await ranking.getBoard(ownerOf(req)));
    } catch (error) {
      console.error('Ranking GET error:', error);
      res.status(500).json(publicServerError(error));
    }
  }));

  router.post('/ranking/join', asyncRoute(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    if (!ranking) return res.status(503).json({ error: 'Ranking indisponível no momento.' });
    // PCE-2 (Argos): visita de demonstração não entra no ranking das contas reais.
    if (req.praxisAuth?.user?.is_demo) {
      return res.status(403).json({ error: 'A demonstração não entra no ranking.', code: 'demo_not_allowed' });
    }
    try {
      const out = await ranking.join(ownerOf(req), req.body?.nickname);
      res.status(out.status).json(out.body);
    } catch (error) {
      console.error('Ranking join error:', error);
      res.status(500).json(publicServerError(error));
    }
  }));

  router.delete('/ranking', asyncRoute(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    if (!ranking) return res.status(503).json({ error: 'Ranking indisponível no momento.' });
    try {
      const out = await ranking.leave(ownerOf(req));
      res.status(out.status).json(out.body);
    } catch (error) {
      console.error('Ranking leave error:', error);
      res.status(500).json(publicServerError(error));
    }
  }));

  return router;
}
