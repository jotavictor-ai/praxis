import assert from 'node:assert/strict';
import test from 'node:test';
import { AsyncLocalStorage } from 'node:async_hooks';
import express from 'express';
import { createTestDb, startTestServer } from './test-support/helpers.mjs';
import { initCrmSchema } from './lib/crmSchema.js';
import { newAccount } from './services/crm/fields.js';
import { createStorage } from './storage/index.js';
import { createSqliteDriver } from './storage/sqlite/driver.js';
import { createSearchRouter } from './routes/search.js';
import { LEGACY_OWNER } from './praxisAuth.js';
import { itemHref } from '../src/lib/urlDeepLinks.js';

test('busca contas CRM e peças do dono com links diretos, sem resultados de outra conta', async t => {
  const scope = new AsyncLocalStorage();
  const databases = new Map();
  const dbFor = owner => {
    if (!databases.has(owner)) {
      const db = createTestDb({ withProjects: true });
      initCrmSchema(db);
      databases.set(owner, db);
    }
    return databases.get(owner);
  };
  const storage = createStorage({ driver: createSqliteDriver({ open: dbFor }), currentOwner: () => scope.getStore() });
  t.after(async () => { await storage.close(); for (const db of databases.values()) db.close(); });
  const stamp = '2026-12-06T12:00:00.000Z';
  const seed = (owner, name) => scope.run(owner, async () => {
    await storage.crmAccounts.create(newAccount({ name: `Conta ${name}` }, stamp, { id: `crm-${owner}` }));
    await storage.contentCards.create({ id: `card-${owner}`, title: `Peça ${name}`, profile: 'jotav.fit', format: 'reels',
      origin: 'radar', reference_url: null, stage: 'ideia', owner: 'iris', target_date: null, script_text: null,
      script_url: null, produced_url: null, published_url: null, published_at: null, result: null, learning: null,
      ai_draft: null, revision: 0, created_at: stamp, updated_at: stamp });
  });
  await seed('conta-a', 'Alfa');
  await seed('conta-b', 'Segredo');
  const app = express();
  // A busca só inclui CRM na conta do João (Fase C); sem dono resolvido, não inclui (I2 do Argos).
  app.use((req, _res, next) => {
    if (!req.get('x-sem-dono')) req.praxisOwner = LEGACY_OWNER;
    scope.run(req.get('x-test-owner') || 'conta-a', next);
  });
  app.use('/api/search', createSearchRouter(storage));
  const server = await startTestServer(app); t.after(server.close);
  const search = async (owner, q) => (await (await fetch(`${server.base}/api/search?q=${encodeURIComponent(q)}`, { headers: { 'x-test-owner': owner } })).json()).results;
  const found = await search('conta-a', 'Alfa');
  assert.deepEqual(found.map(row => row.target).sort(), ['content_card', 'crm_account']);
  assert.deepEqual(found.map(row => row.type).sort(), ['content_card', 'crm_account']);
  assert.deepEqual(found.map(itemHref).sort(), ['/conteudo?peca=card-conta-a', '/crm?conta=crm-conta-a']);
  assert.deepEqual(await search('conta-a', 'Segredo'), []);
  const semDono = (await (await fetch(`${server.base}/api/search?q=Alfa`, { headers: { 'x-test-owner': 'conta-a', 'x-sem-dono': '1' } })).json()).results;
  assert.deepEqual(semDono.map(row => row.target), ['content_card'], 'sem dono resolvido, a busca não inclui CRM');
  assert.equal((await search('conta-b', 'Segredo')).length, 2);
});
