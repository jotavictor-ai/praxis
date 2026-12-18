import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import { getLevel, LEVELS } from './lib/gamification.js';
import { createGamificationRouter } from './routes/gamification.js';
import { createGamificationService } from './services/routine/gamification.js';
import { sqliteStorageFor } from './test-support/httpParity.fase3.mjs';
import { createTestDb, fixedDate, requestJson, startTestServer } from './test-support/helpers.mjs';

const TODAY = '2026-10-15';
const NOW = () => new Date('2026-10-15T15:00:00Z');

async function setup(t) {
  const db = createTestDb();
  const app = express();
  app.use(express.json());
  const { storage, scoped } = sqliteStorageFor(db);
  const gamification = createGamificationService({
    storage,
    getLocalDateString: fixedDate(TODAY),
    now: NOW,
  });
  app.use('/api/gamification', scoped(createGamificationRouter({ gamification })));
  const server = await startTestServer(app);
  t.after(() => {
    db.close();
    return server.close();
  });
  const reqRaw = async (path, opts = {}) => {
    const res = await fetch(`${server.base}${path}`, {
      method: opts.method || 'GET',
      headers: opts.body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  };
  return {
    db,
    storage,
    req: (path, opts) => requestJson(server.base, path, opts),
    reqRaw,
  };
}

test('escada de níveis vai até pelo menos o nível 20 sem mudar os níveis 1 a 7 nem o nível do João (3465 XP)', () => {
  assert.ok(Array.isArray(LEVELS), 'LEVELS deve ser exportado');
  assert.ok(LEVELS.length >= 20, `esperava >= 20 níveis, veio ${LEVELS.length}`);

  const legacy = [
    [1, 'Iniciante', 0],
    [2, 'Aprendiz', 100],
    [3, 'Disciplinado', 300],
    [4, 'Focado', 600],
    [5, 'Praticante', 1000],
    [6, 'Disciplinado', 1500],
    [7, 'Lenda da Praxis', 2500],
  ];
  for (const [level, name, xp] of legacy) {
    const entry = LEVELS[level - 1];
    assert.deepEqual([entry.level, entry.name, entry.xp], [level, name, xp]);
  }

  for (let i = 1; i < LEVELS.length; i += 1) {
    assert.equal(LEVELS[i].level, i + 1);
    assert.ok(LEVELS[i].xp > LEVELS[i - 1].xp, `nível ${i + 1} precisa de XP maior que ${i}`);
    assert.ok(LEVELS[i].name.length >= 3 && LEVELS[i].name.length <= 24, `nome curto para nível ${i + 1}`);
  }

  // XP atual do João (3465) continua exatamente no nível 7 (Lenda da Praxis), com barra até o nível 8
  const joao = getLevel(3465);
  assert.equal(joao.level, 7);
  assert.equal(joao.name, 'Lenda da Praxis');
  assert.equal(joao.current_xp, 2500);
  assert.ok(joao.next_level_xp > 3465, 'nível 8 começa acima de 3465 XP');

  // Limiar do nível 20
  const maxEntry = LEVELS.at(-1);
  const atMax = getLevel(maxEntry.xp);
  assert.equal(atMax.level, LEVELS.length);
  assert.equal(atMax.next_level_xp, null);
  assert.equal(getLevel(maxEntry.xp - 1).level, LEVELS.length - 1);
});

test('conquistas destacadas no perfil: escolhe até 3 desbloqueadas, recusa 4ª ou bloqueada', async (t) => {
  const { db, req, reqRaw } = await setup(t);
  db.prepare(`
    UPDATE achievements SET unlocked_date = ?
    WHERE id IN ('first_task', 'on_fire', 'centurion', 'balanced')
  `).run(TODAY);

  // Escolhe 3 desbloqueadas (com duplicada dedupada)
  const saved = await req('/api/gamification/featured-achievements', {
    method: 'PUT',
    body: { achievement_ids: ['centurion', 'first_task', 'centurion', 'on_fire'] },
  });
  assert.deepEqual(saved.featured_achievement_ids, ['centurion', 'first_task', 'on_fire']);

  // GET /api/gamification devolve o destaque, barra de nível e flags unlocked/featured
  const summary = await req('/api/gamification');
  assert.deepEqual(summary.featured_achievement_ids, ['centurion', 'first_task', 'on_fire']);
  assert.equal(summary.featured_achievements.length, 3);
  assert.equal(summary.featured_achievements[0].id, 'centurion');
  assert.equal(summary.max_level, LEVELS.length);
  assert.equal(typeof summary.current_level_xp, 'number');
  const firstTask = summary.achievements.find((a) => a.id === 'first_task');
  const diamond = summary.achievements.find((a) => a.id === 'diamond');
  assert.equal(firstTask.unlocked, true);
  assert.equal(firstTask.featured, true);
  assert.equal(diamond.unlocked, false);
  assert.equal(diamond.featured, false);

  // 4ª conquista é recusada com 400
  const tooMany = await reqRaw('/api/gamification/featured-achievements', {
    method: 'PUT',
    body: { achievement_ids: ['first_task', 'on_fire', 'centurion', 'balanced'] },
  });
  assert.equal(tooMany.status, 400);
  assert.equal(tooMany.body.code, 'featured_limit_exceeded');

  // Conquista bloqueada (diamond) é recusada com 400
  const locked = await reqRaw('/api/gamification/featured-achievements', {
    method: 'PUT',
    body: { achievement_ids: ['first_task', 'diamond'] },
  });
  assert.equal(locked.status, 400);
  assert.equal(locked.body.code, 'achievement_not_unlocked');

  // Conquista inexistente é recusada com 400
  const unknown = await reqRaw('/api/gamification/featured-achievements', {
    method: 'PUT',
    body: { achievement_ids: ['nao_existe'] },
  });
  assert.equal(unknown.status, 400);
  assert.equal(unknown.body.code, 'achievement_not_unlocked');

  // Limpar destaques funciona
  const cleared = await req('/api/gamification/featured-achievements', {
    method: 'PUT',
    body: { achievement_ids: [] },
  });
  assert.deepEqual(cleared.featured_achievement_ids, []);
});
