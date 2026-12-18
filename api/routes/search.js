import { Router } from 'express';
import { asyncRoute } from '../lib/asyncRoute.js';
import { searchItems, validSearch } from '../lib/itemSearch.js';
import { isLegacyOwnerRequest } from '../lib/ownerOnly.js';

export function createSearchRouter(storage) {
  const router = Router();
  router.get('/', asyncRoute(async (req, res) => {
    const { q } = req.query;
    if (!validSearch(q)) return res.status(400).json({ error: 'Digite pelo menos 2 caracteres para buscar.' });
    // Sem dono resolvido, não inclui CRM (I2 do Argos, Fase C): só a conta do João vê o CRM.
    const includeCrm = Boolean(req.praxisOwner) && isLegacyOwnerRequest(req);
    const results = await storage.transaction(async tx => {
      const [tasks, habits, projects, accounts, cards] = await Promise.all([
        tx.tasks.all(),
        tx.habits.list(),
        tx.insightsRead.projectNames(),
        includeCrm ? tx.crmAccounts.list() : Promise.resolve([]),
        tx.contentCards.list(),
      ]);
      return searchItems(q, { tasks, habits, projects, accounts, cards });
    });
    res.json({ results });
  }));
  return router;
}
