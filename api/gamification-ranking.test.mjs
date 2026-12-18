import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AsyncLocalStorage } from 'node:async_hooks';
import express from 'express';
import {
  initRankingSchema,
  createRankingService,
  seasonKeyOf,
  seasonXpFromEvents,
  validateRankingNickname,
} from './lib/seasonRanking.js';
import { deleteAccountRecords } from './lib/accountDeletion.js';
import { deleteVisitorDemoAccount } from './lib/demoAccounts.js';
import { initAuthSchema } from './praxisAuth.js';
import { createStorage } from './storage/index.js';
import { createSqliteDriver } from './storage/sqlite/driver.js';
import { createGamificationRouter } from './routes/gamification.js';
import { createGamificationService } from './services/routine/gamification.js';
import { awardXp } from './services/routine/xp.js';
import { createTestDb, fixedDate, startTestServer } from './test-support/helpers.mjs';

const TODAY = '2026-12-18';
const NOW = () => new Date('2026-12-18T15:00:00Z');
const ACC_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const ACC_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const ACC_C = 'cccccccccccccccccccccccccccccccc';

async function setupMultiTenant(t, { today = TODAY, now = NOW } = {}) {
  const controlDb = createTestDb();
  initAuthSchema(controlDb);
  initRankingSchema(controlDb);

  const dbs = new Map();
  dbs.set('legacy', controlDb);
  const open = (owner) => {
    if (!dbs.has(owner)) dbs.set(owner, createTestDb());
    return dbs.get(owner);
  };
  const scope = new AsyncLocalStorage();
  const driver = createSqliteDriver({ open });
  const storage = createStorage({ driver, currentOwner: () => scope.getStore() });

  let currentToday = today;
  let currentNow = now;
  const getLocalDateString = () => currentToday;
  const nowFn = () => currentNow();

  const ranking = createRankingService({
    controlDb,
    storage,
    getLocalDateString,
    now: nowFn,
  });
  const gamification = createGamificationService({
    storage,
    getLocalDateString,
    now: nowFn,
    onProgressChange: () => ranking.syncIfOptedIn(scope.getStore()),
  });

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const owner = req.headers['x-test-owner'] || 'legacy';
    req.praxisOwner = String(owner);
    req.praxisAuth = { type: 'session', user: { id: String(owner) } };
    scope.run(String(owner), next);
  });
  app.use('/api/gamification', createGamificationRouter({ gamification, ranking }));
  const server = await startTestServer(app);
  t.after(async () => {
    await server.close();
    for (const db of dbs.values()) if (db.open) db.close();
  });

  const asOwner = (owner, path, opts = {}) => fetch(`${server.base}${path}`, {
    method: opts.method || 'GET',
    headers: {
      'x-test-owner': owner,
      ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  }).then(async (res) => ({ status: res.status, body: await res.json() }));

  // XP de atividade (tarefa) gravado no registro da conta; XP manual não pontua ranking (PCE-3 do Argos).
  let seq = 0;
  const seedXp = (owner, amount) => scope.run(String(owner), async () => {
    seq += 1;
    await storage.transaction((tx) => awardXp(tx, { sourceType: 'task', sourceId: `seed-${seq}`, amount, reason: 'Tarefa concluída' },
      { now: nowFn, getLocalDateString, dailyCap: 1000 }));
    await ranking.syncIfOptedIn(String(owner));
  });

  return {
    controlDb,
    dbs,
    open,
    ranking,
    asOwner,
    seedXp,
    setClock: (nextToday, nextNow) => {
      currentToday = nextToday;
      currentNow = nextNow;
    },
  };
}

test('validação de apelido: 3 a 20 caracteres, sem e-mail, normalização única', () => {
  assert.equal(validateRankingNickname('ab').ok, false);
  assert.equal(validateRankingNickname('a'.repeat(21)).ok, false);
  assert.equal(validateRankingNickname('joao@email.com').ok, false);
  assert.equal(validateRankingNickname('   ').ok, false);
  assert.equal(validateRankingNickname('Jota').ok, true);
  assert.equal(validateRankingNickname('Ana Clara 01').ok, true);
  assert.equal(validateRankingNickname('Jota').norm, validateRankingNickname('  jota  ').norm);
  assert.equal(seasonKeyOf('2026-12-18'), '2026-12');
});

test('XP da temporada respeita mês de Fortaleza, exclui baseline e aplica teto diário', () => {
  const events = [
    { source_type: 'baseline', amount: 3000, created_date: '2026-12-01 12:00:00', reversed_date: null },
    // Mês anterior (novembro em Fortaleza: 2026-12-01 02:59:59 UTC = 2026-11-30 23:59:59 Fortaleza)
    { source_type: 'task', amount: 50, created_date: '2026-12-01 02:59:59', reversed_date: null },
    // Dia 1 de dezembro em Fortaleza (03:00:00 UTC) — 350 XP brutos, mas teto diário 300!
    { source_type: 'task', amount: 200, created_date: '2026-12-01 03:00:00', reversed_date: null },
    { source_type: 'habit', amount: 150, created_date: '2026-12-01 18:00:00', reversed_date: null },
    // Dia 2 de dezembro: 40 XP ativos + 10 estornados
    { source_type: 'focus', amount: 40, created_date: '2026-12-02 15:00:00', reversed_date: null },
    { source_type: 'task', amount: 10, created_date: '2026-12-02 16:00:00', reversed_date: '2026-12-02 17:00:00' },
  ];
  assert.equal(seasonXpFromEvents(events, '2026-12', 300), 340);
});

test('ranking é estritamente opt-in, apelido único, sair apaga participação e só expõe apelido/nível/moldura/XP da temporada', async (t) => {
  const { open, asOwner, setClock, seedXp } = await setupMultiTenant(t);

  // Conta do João (legacy) tem 3465 XP mas NÃO entrou no ranking -> não aparece em lugar nenhum!
  open('legacy').prepare(`
    INSERT INTO xp_events (id, source_type, source_id, amount, reason, created_date)
    VALUES ('j-base', 'baseline', 'main', 3300, 'base', '2026-10-01 12:00:00'),
           ('j-mes', 'task', 't-j1', 165, 'tarefa', '2026-12-10 15:00:00')
  `).run();

  // Conta A tem dados privados (e-mail/nome real/tarefas) e 120 XP no mês; NÃO entrou ainda
  open(ACC_A).prepare("UPDATE user_settings SET full_name = 'Alice Real Privada', avatar_url = 'data:image/jpeg;base64,SEGREDO' WHERE id = 'default'").run();
  await seedXp(ACC_A, 120);

  // Conta B vê ranking vazio — nem João nem Conta A aparecem antes do opt-in!
  const emptyBoard = await asOwner(ACC_B, '/api/gamification/ranking');
  assert.equal(emptyBoard.status, 200);
  assert.equal(emptyBoard.body.total_participants, 0);
  assert.deepEqual(emptyBoard.body.top, []);
  assert.equal(emptyBoard.body.me.opted_in, false);

  // Conta A compra e equipa moldura e entra no ranking com apelido 'FocoAlfa'
  await asOwner(ACC_A, '/api/gamification/shop/buy', { method: 'POST', body: { item_id: 'frame_ouro_fino' } });
  await asOwner(ACC_A, '/api/gamification/shop/equip', { method: 'POST', body: { item_id: 'frame_ouro_fino' } });
  const joinA = await asOwner(ACC_A, '/api/gamification/ranking/join', { method: 'POST', body: { nickname: 'FocoAlfa' } });
  assert.equal(joinA.status, 200);
  assert.equal(joinA.body.me.opted_in, true);
  assert.equal(joinA.body.me.nickname, 'FocoAlfa');
  assert.equal(joinA.body.me.position, 1);

  // Conta B tenta usar o mesmo apelido (case-insensitive) -> 409 nickname_taken
  const dupB = await asOwner(ACC_B, '/api/gamification/ranking/join', { method: 'POST', body: { nickname: 'focoalfa' } });
  assert.equal(dupB.status, 409);
  assert.equal(dupB.body.code, 'nickname_taken');

  // Conta B tenta usar e-mail como apelido -> 400
  const emailB = await asOwner(ACC_B, '/api/gamification/ranking/join', { method: 'POST', body: { nickname: 'bob@mail.com' } });
  assert.equal(emailB.status, 400);

  // Conta B ganha 200 XP no mês antes de entrar — continua invisível até optar por entrar!
  await seedXp(ACC_B, 200);
  const beforeJoinB = await asOwner(ACC_C, '/api/gamification/ranking');
  assert.equal(beforeJoinB.body.total_participants, 1, 'ganhar XP sem opt-in nunca inscreve no ranking');

  // Conta A (já inscrita) ganha +30 XP -> placar reflete ao vivo sem precisar reabrir pela Conta A
  await seedXp(ACC_A, 30);
  const afterLiveSyncA = await asOwner(ACC_C, '/api/gamification/ranking');
  assert.equal(afterLiveSyncA.body.top[0].season_xp, 150);

  // Conta B agora entra como 'BetaForte' -> assume 1º lugar (200 > 150)
  const joinB = await asOwner(ACC_B, '/api/gamification/ranking/join', { method: 'POST', body: { nickname: 'BetaForte' } });
  assert.equal(joinB.status, 200);
  assert.equal(joinB.body.me.position, 1);
  assert.equal(joinB.body.top.length, 2);
  assert.deepEqual(joinB.body.top.map((r) => [r.position, r.nickname, r.season_xp]), [
    [1, 'BetaForte', 200],
    [2, 'FocoAlfa', 150],
  ]);

  // ISOLAMENTO: Conta C (fora do ranking) lê o placar e só vê apelido, nível, moldura e XP da temporada
  const viewC = await asOwner(ACC_C, '/api/gamification/ranking');
  assert.equal(viewC.status, 200);
  const rawJson = JSON.stringify(viewC.body);
  assert.doesNotMatch(rawJson, /Alice Real Privada|SEGREDO|aaaaaaaaaaaaaaaa|bbbbbbbbbbbbbbbb|legacy/i, 'nenhum dado privado ou owner_ref vaza');
  const rowA = viewC.body.top.find((r) => r.nickname === 'FocoAlfa');
  assert.deepEqual(Object.keys(rowA).sort(), ['frame_id', 'is_me', 'level', 'nickname', 'position', 'season_xp']);
  assert.equal(rowA.frame_id, 'frame_ouro_fino');
  assert.equal(rowA.level, 2);
  assert.equal(rowA.season_xp, 150);
  assert.equal(rowA.is_me, false);

  // João pode entrar se quiser (não é forçado, e quando entra usa o XP da temporada)
  const joinJoao = await asOwner('legacy', '/api/gamification/ranking/join', { method: 'POST', body: { nickname: 'Jota' } });
  assert.equal(joinJoao.status, 200);
  assert.equal(joinJoao.body.me.season_xp, 165);
  assert.equal(joinJoao.body.me.level, 7);
  assert.equal(joinJoao.body.me.position, 2);

  // Sair apaga a participação e libera o apelido
  const leaveA = await asOwner(ACC_A, '/api/gamification/ranking', { method: 'DELETE' });
  assert.equal(leaveA.status, 200);
  assert.equal(leaveA.body.opted_in, false);
  const afterLeave = await asOwner(ACC_C, '/api/gamification/ranking');
  assert.equal(afterLeave.body.top.some((r) => r.nickname === 'FocoAlfa'), false);

  // Apelido liberado pode ser escolhido por outra conta
  const reuse = await asOwner(ACC_C, '/api/gamification/ranking/join', { method: 'POST', body: { nickname: 'FocoAlfa' } });
  assert.equal(reuse.status, 200);

  // Virada de mês (Janeiro/2027) zera o XP da temporada anterior automaticamente
  setClock('2027-01-01', () => new Date('2027-01-01T15:00:00Z'));
  const nextMonth = await asOwner(ACC_B, '/api/gamification/ranking');
  assert.equal(nextMonth.body.season.key, '2027-01');
  assert.ok(nextMonth.body.top.every((r) => r.season_xp === 0), 'nova temporada começa zerada');
});

test('top 20 + posição real da pessoa acima de 20; exclusão de conta e limpeza de demo apagam participação no ranking', async (t) => {
  const { controlDb, asOwner, ranking, seedXp } = await setupMultiTenant(t);

  // Cria 22 participantes no ranking
  for (let i = 1; i <= 22; i += 1) {
    const id = String(i).padStart(32, '0');
    const xp = (23 - i) * 10;
    await seedXp(id, xp);
    const joined = await asOwner(id, '/api/gamification/ranking/join', { method: 'POST', body: { nickname: `Pessoa ${String(i).padStart(2, '0')}` } });
    assert.equal(joined.status, 200);
  }

  // Participante #22 não está no top 20, mas recebe `top` (20 itens) e `me.position === 22`
  const lastId = '22'.padStart(32, '0');
  const board22 = await asOwner(lastId, '/api/gamification/ranking');
  assert.equal(board22.body.top.length, 20);
  assert.equal(board22.body.total_participants, 22);
  assert.equal(board22.body.me.position, 22);

  // Exportação leva só a linha da própria conta
  const ownExport = ranking.exportRow(lastId);
  assert.equal(ownExport.nickname, 'Pessoa 22');
  assert.equal(ranking.exportRow('nao-entrou'), null);

  // Exclusão de conta apaga a participação no ranking
  controlDb.prepare(`
    INSERT INTO praxis_users (id, username, display_name, password_hash, legacy_owner, is_demo)
    VALUES (?, 'user22', 'User 22', 'hash', 0, 0)
  `).run(lastId);
  const receipt = deleteAccountRecords(controlDb, lastId);
  assert.ok(receipt);
  assert.equal(controlDb.prepare('SELECT 1 FROM praxis_ranking_entries WHERE owner_ref = ?').get(lastId), undefined);

  // Exclusão de conta demo descartável também apaga a participação no ranking
  const demoId = 'visita-1234567890abcdef';
  controlDb.prepare(`
    INSERT INTO praxis_users (id, username, display_name, password_hash, legacy_owner, is_demo, demo_expires_at)
    VALUES (?, 'demo1', 'Demo', 'hash', 0, 1, '2026-12-18T20:00:00.000Z')
  `).run(demoId);
  await asOwner(demoId, '/api/gamification/ranking/join', { method: 'POST', body: { nickname: 'VisitanteDemo' } });
  assert.ok(controlDb.prepare('SELECT 1 FROM praxis_ranking_entries WHERE owner_ref = ?').get(demoId));
  assert.equal(deleteVisitorDemoAccount(controlDb, demoId, {}), true);
  assert.equal(controlDb.prepare('SELECT 1 FROM praxis_ranking_entries WHERE owner_ref = ?').get(demoId), undefined);
});
