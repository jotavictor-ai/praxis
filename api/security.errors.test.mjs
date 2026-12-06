import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { createFinanceRouter } from './routes/finance.js';
import { createFocusRouter } from './routes/focus.js';
import { createGamificationRouter } from './routes/gamification.js';
import { createInsightsRouter } from './routes/insights.js';
import { createProjectsRouter } from './routes/projects.js';
import { startTestServer } from './test-support/helpers.mjs';

test('falhas inesperadas dos serviços devolvem JSON sem o diagnóstico interno', async t => {
  t.mock.method(console, 'error', () => {});
  const marker = 'detalhe-privado-do-teste';
  const unavailable = () => {
    throw Object.assign(new Error('Falha de leitura em /dados/' + marker), { code: marker });
  };
  const storage = {
    transaction: unavailable, financeAccounts: { list: unavailable }, financeDebts: {},
    financeFixedExpenses: {}, financePendingTransactions: {}, financeSyncLog: {},
  };
  const app = express();
  app.use('/finance', createFinanceRouter({ storage }));
  app.use('/focus', createFocusRouter({ focus: { stats: unavailable } }));
  app.use('/gamification', createGamificationRouter({ gamification: { summary: unavailable } }));
  app.use('/insights', createInsightsRouter({ insights: { bestHours: unavailable } }));
  app.use('/projects', createProjectsRouter({ projects: {}, guidance: { read: unavailable } }));
  const server = await startTestServer(app);
  t.after(server.close);
  const exposed = [];
  for (const url of ['/finance/accounts', '/focus/stats', '/gamification/', '/insights/best-hours', '/projects/guidance/today']) {
    const response = await fetch(server.base + url);
    assert.equal(response.status, 500, url);
    const body = await response.json();
    assert.ok(body.error, url);
    if (JSON.stringify(body).includes(marker)) exposed.push(url);
  }
  assert.deepEqual(exposed, []);
});
