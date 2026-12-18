import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import { resolveCommunityUrl } from './lib/community.js';
import { createStorage } from './storage/index.js';
import { createSqliteDriver } from './storage/sqlite/driver.js';
import { createGamificationService } from './services/routine/gamification.js';
import { createGamificationRouter } from './routes/gamification.js';
import { createTestDb, startTestServer } from './test-support/helpers.mjs';

test('resolveCommunityUrl aceita apenas links válidos de convite https://chat.whatsapp.com/...', () => {
  assert.equal(resolveCommunityUrl({}), null);
  assert.equal(resolveCommunityUrl({ PRAXIS_COMMUNITY_URL: '' }), null);
  assert.equal(resolveCommunityUrl({ PRAXIS_COMMUNITY_URL: '   ' }), null);
  assert.equal(resolveCommunityUrl({ PRAXIS_COMMUNITY_URL: 'http://chat.whatsapp.com/AbCdEf123456' }), null);
  assert.equal(resolveCommunityUrl({ PRAXIS_COMMUNITY_URL: 'javascript:alert(1)' }), null);
  assert.equal(resolveCommunityUrl({ PRAXIS_COMMUNITY_URL: 'https://chat.whatsapp.com/' }), null);
  assert.equal(resolveCommunityUrl({ PRAXIS_COMMUNITY_URL: 'https://chat.whatsapp.com' }), null);
  assert.equal(resolveCommunityUrl({ PRAXIS_COMMUNITY_URL: 'https://chat.whatsapp.com.evil.com/AbCdEf123456' }), null);
  assert.equal(resolveCommunityUrl({ PRAXIS_COMMUNITY_URL: 'https://evil.com/chat.whatsapp.com/AbCdEf123456' }), null);
  assert.equal(resolveCommunityUrl({ PRAXIS_COMMUNITY_URL: 'https://user:pass@chat.whatsapp.com/AbCdEf123456' }), null);
  assert.equal(resolveCommunityUrl({ PRAXIS_COMMUNITY_URL: 'https://chat.whatsapp.com:8443/AbCdEf123456' }), null);
  assert.equal(resolveCommunityUrl({ PRAXIS_COMMUNITY_URL: 'https://chat.whatsapp.com/invite/nested/path' }), null);

  assert.equal(
    resolveCommunityUrl({ PRAXIS_COMMUNITY_URL: 'https://chat.whatsapp.com/AbCdEf1234567890' }),
    'https://chat.whatsapp.com/AbCdEf1234567890',
  );
  assert.equal(
    resolveCommunityUrl({ PRAXIS_COMMUNITY_URL: '  https://chat.whatsapp.com/Convite_Praxis-01  ' }),
    'https://chat.whatsapp.com/Convite_Praxis-01',
  );
});

test('GET /api/gamification expõe community_url apenas quando PRAXIS_COMMUNITY_URL é válido', async (t) => {
  const db = createTestDb();
  const storage = createStorage({ driver: createSqliteDriver({ open: () => db }), currentOwner: () => 'legacy' });
  const env = { PRAXIS_COMMUNITY_URL: '' };
  const gamification = createGamificationService({
    storage,
    getLocalDateString: () => '2026-12-18',
    now: () => new Date('2026-12-18T15:00:00Z'),
    env,
  });
  const app = express();
  app.use(express.json());
  app.use('/api/gamification', createGamificationRouter({ gamification }));
  const server = await startTestServer(app);
  t.after(async () => {
    await server.close();
    db.close();
  });

  const getSummary = () => fetch(`${server.base}/api/gamification`).then((r) => r.json());

  // Sem link -> null
  assert.equal((await getSummary()).community_url, null);

  // Link inválido -> null
  env.PRAXIS_COMMUNITY_URL = 'http://evil.example/convite';
  assert.equal((await getSummary()).community_url, null);

  // Link válido -> devolve URL normalizada
  env.PRAXIS_COMMUNITY_URL = 'https://chat.whatsapp.com/PraxisGrupoTeste123';
  assert.equal((await getSummary()).community_url, 'https://chat.whatsapp.com/PraxisGrupoTeste123');
});
