import test from 'node:test';
import assert from 'node:assert/strict';
import express, { Router } from 'express';
import Database from 'better-sqlite3';
import {
  DAY_MILESTONES,
  routineDays,
  summarizeStreak,
  shiftDay,
} from './lib/dayStreak.js';
import { initializeDatabase } from './lib/dbInit.js';
import { initXpEventsSchema, awardXp, getXpTotal } from './lib/xpEvents.js';
import { getLevel } from './lib/gamification.js';
import { duplicateConflict } from './lib/itemSearch.js';
import { MAX_DAY_SECONDS, splitFocusByFortalezaDay } from './lib/focusLimits.js';
import { buildYearMap } from './lib/yearMap.js';
import { createApiAuthMiddleware, initAuthSchema, ensureDefaultUser } from './praxisAuth.js';
import { createHabitsRouter } from './routes/habits.js';
import { createTasksRouter } from './routes/tasks.js';
import { createFocusRouter } from './routes/focus.js';
import { createInsightsRouter } from './routes/insights.js';
import { createReviewSummaryRouter } from './routes/weeklyReviews.js';
import { createHabitsService } from './services/routine/habits.js';
import { createTasksService } from './services/routine/tasks.js';
import { createFocusService } from './services/routine/focusWellness.js';
import { createInsightsService } from './services/personal/insights.js';
import { createFinanceReadsService } from './services/finance/reads.js';
import { createTodaySummaryService } from './services/personal/todaySummary.js';
import { createTodayRouter } from './routes/today.js';
import { WRITE_TOOLS_IMPL } from './lib/mcp/tools/writes.js';
import { makeParityApp, tasksServiceFor } from './test-support/httpParity.fase3.mjs';
import { buildRouteCtx } from './test-support/helpers.mjs';

test('1a: histórico realista de 35 dias preserva a sequência atual e o XP acumulado do titular', () => {
  const today = '2026-12-05';
  const start = '2026-11-01';
  const habits = [
    { id: 'h-agua', status: 'active', frequency: 'daily', created_date: start },
    { id: 'h-leitura', status: 'active', frequency: 'daily', created_date: start },
    { id: 'h-treino', status: 'active', frequency: 'weekdays', created_date: start },
    { id: 'h-sono', status: 'active', frequency: 'daily', created_date: start },
  ];
  const habitLogs = [];
  const tasks = [];

  // Passado distante (01/11 a 12/11): alguns dias feitos, alguns sem nenhuma decisão (quebram).
  for (let d = '2026-11-01'; d <= '2026-11-12'; d = shiftDay(d, 1)) {
    if (['2026-11-02', '2026-11-03', '2026-11-04'].includes(d)) {
      for (const h of habits) habitLogs.push({ habit_id: h.id, date: d, outcome: 'done', completed: 1 });
    }
    // 2026-11-05..2026-11-12: dias sem nenhuma decisão -> quebram a sequência antiga.
  }

  // Últimos 22 dias fechados antes de hoje (13/11 a 04/12), misturando feito, "Não rolou" e tarefas.
  for (let d = '2026-11-13'; d <= '2026-12-04'; d = shiftDay(d, 1)) {
    const allSkippedDay = d === '2026-11-20';
    const partialSkippedDay = d === '2026-11-18' || d === '2026-11-29' || d === '2026-12-02';
    for (const h of habits) {
      if (allSkippedDay) {
        habitLogs.push({ habit_id: h.id, date: d, outcome: 'skipped', completed: 0 });
      } else if (partialSkippedDay && h.id === 'h-leitura') {
        habitLogs.push({ habit_id: h.id, date: d, outcome: 'skipped', completed: 0 });
      } else {
        habitLogs.push({ habit_id: h.id, date: d, outcome: 'done', completed: 1 });
      }
    }
    if (d === '2026-11-25') {
      tasks.push({ id: 't-1', date: d, status: 'completed', completed_date: d });
    }
    if (d === '2026-12-01') {
      tasks.push({ id: 't-2', date: '2026-12-02', status: 'completed', day_outcome: 'not_today', day_outcome_date: d });
    }
  }

  // Hoje (05/12) ainda em aberto: 2 de 3 hábitos do sábado feitos, 1 aberto.
  habitLogs.push({ habit_id: 'h-agua', date: today, outcome: 'done', completed: 1 });
  habitLogs.push({ habit_id: 'h-leitura', date: today, outcome: 'done', completed: 1 });

  const days = routineDays({ tasks, habits, habitLogs, today });
  const summary = summarizeStreak(days);

  // Sequência de 22 dias (13/11..04/12) sobrevive intacta: "Não rolou" não quebra, hoje aberto não quebra.
  assert.equal(summary.current, 22);
  assert.equal(summary.best, 22);
  assert.equal(summary.today_closed, false);
  assert.equal(summary.next_milestone, 30);
  assert.equal(summary.days_to_next_milestone, 8);

  // Fechar hoje com "Não rolou" no hábito restante sobe para 23.
  const closedToday = summarizeStreak(routineDays({
    tasks,
    habits,
    habitLogs: [...habitLogs, { habit_id: 'h-sono', date: today, outcome: 'skipped', completed: 0 }],
    today,
  }));
  assert.equal(closedToday.current, 23);
  assert.equal(closedToday.today_closed, true);
  assert.equal(closedToday.days_to_next_milestone, 7);

  // XP acumulado em banco realista permanece intacto.
  const db = new Database(':memory:');
  initializeDatabase(db);
  db.prepare("UPDATE gamification SET xp_total = 1420, level = 5 WHERE id = 'main'").run();
  initXpEventsSchema(db);
  assert.equal(getXpTotal(db), 1420);
  assert.equal(getLevel(getXpTotal(db)).level, 5);
  const award = awardXp(db, { sourceType: 'task', sourceId: 't-real', amount: 10, reason: 'Tarefa concluída' });
  assert.equal(award.xp_total, 1430);
  db.close();
});

test('1a: limiar configurável fecha dia ao atingir mínimo, mas dia sem nenhuma decisão sempre quebra', () => {
  const today = '2026-12-05';
  const habits = [
    { id: 'h1', status: 'active', frequency: 'daily', created_date: '2026-12-01' },
    { id: 'h2', status: 'active', frequency: 'daily', created_date: '2026-12-01' },
    { id: 'h3', status: 'active', frequency: 'daily', created_date: '2026-12-01' },
    { id: 'h4', status: 'active', frequency: 'daily', created_date: '2026-12-01' },
  ];
  // 01/12: 0 decisões (quebra mesmo com limiar baixo)
  // 02/12: 3 de 4 decididos (2 feitos + 1 Não rolou = 75%)
  // 03/12: 4 de 4 decididos (100%)
  // 04/12: 3 de 4 decididos (75%)
  // 05/12 (hoje): 0 decididos (ainda aberto, não quebra)
  const habitLogs = [
    { habit_id: 'h1', date: '2026-12-02', outcome: 'done', completed: 1 },
    { habit_id: 'h2', date: '2026-12-02', outcome: 'done', completed: 1 },
    { habit_id: 'h3', date: '2026-12-02', outcome: 'skipped', completed: 0 },
    { habit_id: 'h1', date: '2026-12-03', outcome: 'done', completed: 1 },
    { habit_id: 'h2', date: '2026-12-03', outcome: 'done', completed: 1 },
    { habit_id: 'h3', date: '2026-12-03', outcome: 'done', completed: 1 },
    { habit_id: 'h4', date: '2026-12-03', outcome: 'done', completed: 1 },
    { habit_id: 'h1', date: '2026-12-04', outcome: 'done', completed: 1 },
    { habit_id: 'h2', date: '2026-12-04', outcome: 'skipped', completed: 0 },
    { habit_id: 'h3', date: '2026-12-04', outcome: 'done', completed: 1 },
  ];

  // Padrão (threshold = 1): 04/12 aberto -> quebra, current = 0, best = 1 (só 03/12 fechou).
  const strict = summarizeStreak(routineDays({ habits, habitLogs, today, from: '2026-12-01' }));
  assert.equal(strict.current, 0);
  assert.equal(strict.best, 1);

  // Limiar 0.75: 02/12, 03/12 e 04/12 fecham -> current = 3; 01/12 com 0 decisões continua aberto.
  const days75 = routineDays({ habits, habitLogs, today, from: '2026-12-01', threshold: 0.75 });
  assert.equal(days75[0].state, 'open');
  assert.deepEqual(days75.slice(1, 4).map(d => d.state), ['closed', 'closed', 'closed']);
  const relaxed = summarizeStreak(days75);
  assert.equal(relaxed.current, 3);
  assert.equal(relaxed.best, 3);

  // Mesmo com limiar 0.1, dia sem nenhuma decisão (01/12) continua quebrando.
  const days10 = routineDays({ habits, habitLogs, today, from: '2026-12-01', threshold: 0.1 });
  assert.equal(days10[0].state, 'open');
});

test('1b: trilha de marcos começa em 1 com 1, 3, 7, 14, 30, 100 e devolve próximo marco e quanto falta', () => {
  assert.deepEqual(DAY_MILESTONES.slice(0, 6), [1, 3, 7, 14, 30, 100]);
  assert.deepEqual([...DAY_MILESTONES], [1, 3, 7, 14, 30, 100, 180, 365]);

  const makeDays = (closedCount) => {
    const days = [];
    for (let i = 0; i < closedCount; i++) {
      days.push({ date: shiftDay('2026-01-01', i), state: 'closed', total: 1, left: 0, decided: 1 });
    }
    days.push({ date: shiftDay('2026-01-01', closedCount), state: 'open', total: 1, left: 1, decided: 0 });
    return days;
  };

  for (const [count, next, missing] of [
    [0, 1, 1],
    [1, 3, 2],
    [3, 7, 4],
    [7, 14, 7],
    [14, 30, 16],
    [30, 100, 70],
    [100, 180, 80],
    [365, null, null],
  ]) {
    const s = summarizeStreak(makeDays(count));
    assert.equal(s.current, count);
    assert.equal(s.next_milestone, next);
    assert.equal(s.days_to_next_milestone, missing);
  }
});

test('1c: duplicado equivalente devolve 409 com code duplicate_habit/duplicate_task via HTTP, chave de agente e MCP', async (t) => {
  const today = '2026-12-05';
  const apiKey = 'chave-agente-teste-pc-a';
  const authDb = new Database(':memory:');
  initAuthSchema(authDb);
  ensureDefaultUser(authDb);
  t.after(() => authDb.close());

  const ctx = buildRouteCtx(null, { getLocalDateString: () => today, scheduleCalendarDrain() {} });
  let tasksSvc;
  const app = await makeParityApp('sqlite', {
    mount: '/',
    dbOptions: { withTaskRoutine: true },
    build(storage) {
      const habitsSvc = createHabitsService({
        storage,
        getLocalDateString: () => today,
        stripPriorityPrefix: (s) => s,
      });
      tasksSvc = tasksServiceFor(storage, ctx);
      const router = Router();
      router.use(express.json());
      router.use(createApiAuthMiddleware({ db: authDb, runAs: (_owner, fn) => fn(), apiKey }));
      router.use('/api/habits', createHabitsRouter({ habits: habitsSvc }));
      router.use('/api/tasks', createTasksRouter({ tasks: tasksSvc }));
      return router;
    },
  });
  t.after(app.dispose);

  // Função pura já carrega code
  const pureHabitConflict = duplicateConflict([{ id: 'h1', title: 'Meditação diária' }], '  meditacao   DIARIA ', 'habit');
  assert.equal(pureHabitConflict.status, 409);
  assert.equal(pureHabitConflict.body.code, 'duplicate_habit');
  const pureTaskConflict = duplicateConflict([{ id: 't1', title: 'Pagar água' }], 'PAGAR  agua', 'task');
  assert.equal(pureTaskConflict.status, 409);
  assert.equal(pureTaskConflict.body.code, 'duplicate_task');

  const base = app.base.replace(/\/$/, '');
  const agentPost = (path, body) => fetch(base + '/api' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(body),
  });

  // Hábito via chave de agente
  const h1 = await agentPost('/habits', { title: 'Meditação Matinal' });
  assert.equal(h1.status, 201);
  const hDup = await agentPost('/habits', { title: '  meditacao   MATINAL ' });
  assert.equal(hDup.status, 409);
  const hDupBody = await hDup.json();
  assert.equal(hDupBody.code, 'duplicate_habit');
  assert.equal(hDupBody.existing.title, 'Meditação Matinal');
  const hForced = await agentPost('/habits', { title: 'meditacao matinal', allow_duplicate: true });
  assert.equal(hForced.status, 201);

  // Tarefa aberta no mesmo dia via chave de agente
  const t1 = await agentPost('/tasks', { title: 'Revisar orçamento', date: today });
  assert.equal(t1.status, 201);
  const tDup = await agentPost('/tasks', { title: '  revisar   ORCAMENTO ', date: today });
  assert.equal(tDup.status, 409);
  const tDupBody = await tDup.json();
  assert.equal(tDupBody.code, 'duplicate_task');
  const tOtherDay = await agentPost('/tasks', { title: 'revisar orcamento', date: '2026-12-06' });
  assert.equal(tOtherDay.status, 201);
  const tForced = await agentPost('/tasks', { title: 'revisar orcamento', date: today, allow_duplicate: true });
  assert.equal(tForced.status, 201);

  // Edição (I1 do Argos): renomear ou mudar o dia para virar equivalente de outra aberta também é 409.
  const agentPut = (path, body) => fetch(base + '/api' + path, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(body),
  });
  const other = await (await agentPost('/tasks', { title: 'Ligar para fornecedor', date: today })).json();
  const renamed = await agentPut(`/tasks/${other.id}`, { title: 'REVISAR orcamento' });
  assert.equal(renamed.status, 409);
  assert.equal((await renamed.json()).code, 'duplicate_task');
  const otherDay = await tOtherDay.json();
  const moved = await agentPut(`/tasks/${otherDay.id}`, { date: today });
  assert.equal(moved.status, 409, 'mudar para um dia onde já existe a equivalente');
  const selfRename = await agentPut(`/tasks/${other.id}`, { title: '  ligar para FORNECEDOR ' });
  assert.equal(selfRename.status, 200, 'renomear a própria tarefa não conflita consigo');
  const forcedRename = await agentPut(`/tasks/${other.id}`, { title: 'revisar orcamento', allow_duplicate: true });
  assert.equal(forcedRename.status, 200);

  // MCP também cai no creationConflict com título normalizado e não duplica
  const mcpRes = await app.as(() => WRITE_TOOLS_IMPL['praxis.tasks.create'].handler(
    { title: 'REVISAR   orçamento', date: today },
    { services: { tasks: tasksSvc, getLocalDateString: () => today }, now: () => Date.parse('2026-12-05T15:00:00Z') },
  ));
  assert.equal(mcpRes.duplicate, true);
  assert.equal(mcpRes.task.title, 'Revisar orçamento');
});

test('1d: teto de foco recusa 3 sessões de 10 h, divide sessões que cruzam meia-noite e limita leituras a 24 h', async (t) => {
  // Teste puro de divisão na meia-noite de Fortaleza (UTC-3)
  const slices = splitFocusByFortalezaDay({
    startedAt: '2026-12-05T23:00:00-03:00',
    durationSeconds: 7200,
  });
  assert.deepEqual(slices, [
    { date: '2026-12-05', duration_seconds: 3600 },
    { date: '2026-12-06', duration_seconds: 3600 },
  ]);

  const today = '2026-12-05';
  const now = () => new Date('2026-12-05T15:00:00Z');
  const app = await makeParityApp('sqlite', {
    mount: '/api',
    build(storage) {
      const router = Router();
      router.use('/focus', createFocusRouter({ focus: createFocusService({ storage, now }) }));
      router.use('/insights', createInsightsRouter({ insights: createInsightsService({ storage, now }), getLocalDateString: () => today }));
      router.use('/review', createReviewSummaryRouter({ storage, now }));
      return router;
    },
  });
  t.after(app.dispose);

  const postFocus = (body) => fetch(app.base + '/focus', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

  // 3 sessões de 10 h (36.000 s) no mesmo dia: 1ª e 2ª entram (20 h), 3ª recusa com mensagem clara
  assert.equal((await postFocus({ date: '2026-12-04', duration_seconds: 36000 })).status, 201);
  assert.equal((await postFocus({ date: '2026-12-04', duration_seconds: 36000 })).status, 201);
  const third = await postFocus({ date: '2026-12-04', duration_seconds: 36000 });
  assert.equal(third.status, 400);
  const thirdBody = await third.json();
  assert.match(thirdBody.error, /24 h/i);

  // Sessão que cruza a meia-noite de 04/12 (já tem 20 h -> cabem 4 h) para 05/12 (0 h):
  // Começando às 22:00 por 5 h => 2 h em 04/12 (total 22 h) + 3 h em 05/12 (total 3 h) -> aceita!
  const crossOk = await postFocus({ started_at: '2026-12-04T22:00:00-03:00', duration_seconds: 5 * 3600 });
  assert.equal(crossOk.status, 201);
  const d04 = await (await fetch(app.base + '/focus/daily?date=2026-12-04')).json();
  const d05 = await (await fetch(app.base + '/focus/daily?date=2026-12-05')).json();
  assert.equal(d04[0].total_seconds, 22 * 3600);
  assert.equal(d05[0].total_seconds, 3 * 3600);

  // Agora 04/12 tem 22 h (só cabem 2 h). Sessão começando às 21:00 por 4 h (3 h em 04/12 + 1 h em 05/12) -> recusa!
  const crossFail = await postFocus({ started_at: '2026-12-04T21:00:00-03:00', duration_seconds: 4 * 3600 });
  assert.equal(crossFail.status, 400);
  assert.match((await crossFail.json()).error, /24 h/i);

  // Leituras com histórico corrompido (3 x 10 h = 30 h em 03/12) nunca mostram mais de 24 h
  await app.as(async () => {
    for (const i of [1, 2, 3]) {
      await app.storage.focusSessions.create({
        id: `hist-${i}`,
        date: '2026-12-03',
        task_id: null,
        task_title: 'Bloco antigo',
        duration_seconds: 36000,
        created_date: `2026-12-03 0${i}:00:00`,
      });
    }
  });
  const daily03 = await (await fetch(app.base + '/focus/daily?date=2026-12-03')).json();
  assert.equal(daily03[0].total_seconds, MAX_DAY_SECONDS);

  const map = await (await fetch(app.base + '/insights/year-map')).json();
  const day03 = map.days.find(d => d.date === '2026-12-03');
  assert.equal(day03.focus_seconds, MAX_DAY_SECONDS);
  assert.equal(day03.focus_minutes, 1440);

  const review = await (await fetch(app.base + '/review/summary?period=week&date=2026-12-05')).json();
  // Na semana 30/11..06/12: 03/12 (24h=1440m) + 04/12 (22h=1320m) + 05/12 (3h=180m) = 2940m (nunca 30h em 03/12)
  assert.equal(review.blocks.focus.current.minutes, 1440 + 1320 + 180);
});

test('1e: buildYearMap devolve hábitos (fração), foco (minutos com teto) e bem-estar num formato único', async () => {
  const tx = {
    habits: {
      list: async () => [
        { id: 'h1', status: 'active', frequency: 'daily', created_date: '2026-12-01' },
        { id: 'h2', status: 'active', frequency: 'daily', created_date: '2026-12-01' },
      ],
    },
    habitLogs: {
      list: async () => [
        { habit_id: 'h1', date: '2026-12-04', outcome: 'done', completed: 1 },
        { habit_id: 'h2', date: '2026-12-04', outcome: 'skipped', completed: 0 },
      ],
    },
    insightsRead: {
      // Simula retorno acima de 24 h para garantir defesa no próprio buildYearMap
      focusDays: async () => [{ date: '2026-12-04', sessions: 3, total_seconds: 108000 }],
      wellnessBetween: async () => [{ date: '2026-12-04', mood: 4, sleep_hours: 7.5, sleep_quality: 4, productivity: 4, water_ml: 2200 }],
    },
  };

  const map = await buildYearMap(tx, '2026-12-05');
  const d04 = map.days.find(d => d.date === '2026-12-04');
  const d05 = map.days.find(d => d.date === '2026-12-05');

  assert.equal(d04.habits_due, 2);
  assert.equal(d04.habits_done, 1);
  assert.equal(d04.habits_skipped, 1);
  assert.equal(d04.habits_ratio, 0.5);
  assert.equal(d04.focus_seconds, MAX_DAY_SECONDS);
  assert.equal(d04.focus_minutes, 1440);
  assert.deepEqual(d04.wellness, {
    mood: 4,
    sleep_hours: 7.5,
    sleep_quality: 4,
    productivity: 4,
    water_ml: 2200,
  });

  // Dia sem check-in devolve wellness: null (sem inventar 0)
  assert.equal(d05.wellness, null);
  assert.equal(d05.focus_minutes, 0);
  assert.equal(d05.habits_ratio, 0);
});

test('1f: GET /api/today/summary exige auth (401), envia Cache-Control private no-store e monta o painel completo', async (t) => {
  const today = '2026-12-05';
  const now = () => new Date('2026-12-05T15:00:00Z');
  const apiKey = 'chave-agente-today-summary';
  const authDb = new Database(':memory:');
  initAuthSchema(authDb);
  ensureDefaultUser(authDb);
  t.after(() => authDb.close());

  let financeEnabledForAccount = true;
  const app = await makeParityApp('sqlite', {
    mount: '/',
    dbOptions: {
      withTaskRoutine: true,
      withFinance: true,
    },
    build(storage) {
      const financeReads = createFinanceReadsService({ storage, now });
      const todaySummary = createTodaySummaryService({ storage, financeReads, now });
      const router = Router();
      router.use(createApiAuthMiddleware({ db: authDb, runAs: (_owner, fn) => fn(), apiKey }));
      router.use('/api/today', createTodayRouter({
        todaySummary,
        hasFinanceModule: (req) => {
          if (req.query.finance === '0') return false;
          return financeEnabledForAccount;
        },
      }));
      return router;
    },
  });
  t.after(app.dispose);

  const base = app.base.replace(/\/$/, '');

  // 1) Anônimo -> 401
  const anon = await fetch(base + '/api/today/summary');
  assert.equal(anon.status, 401);

  // Semeia hábitos, tarefas, foco (>24h histórico) e bem-estar; finanças ainda sem dados
  await app.as(async () => {
    await app.storage.habits.create({
      id: 'h-ok', title: 'Água', description: '', emoji: '', frequency: 'daily', category: 'saude',
      streak_target: 30, goal_id: null, source: 'manual', sort_order: 1, recurrence_days: '[]',
      target_value: null, unit: '', preferred_time: '', kind: 'simple', parent_id: null,
      position_in_parent: null, tracking_mode: 'check', since_date: '', quick_increment: null,
      status: 'active', created_date: '2026-11-25',
    });
    await app.storage.habits.create({
      id: 'h-falha', title: 'Alongamento', description: '', emoji: '', frequency: 'daily', category: 'saude',
      streak_target: 30, goal_id: null, source: 'manual', sort_order: 2, recurrence_days: '[]',
      target_value: null, unit: '', preferred_time: '', kind: 'simple', parent_id: null,
      position_in_parent: null, tracking_mode: 'check', since_date: '', quick_increment: null,
      status: 'active', created_date: '2026-11-25',
    });
    // h-ok feito nos últimos 4 dias + hoje; h-falha sem registro nos últimos dias -> aparece em atenção
    for (const d of ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', today]) {
      await app.storage.habitLogs.create({
        id: `log-ok-${d}`, habit_id: 'h-ok', date: d, completed: 1,
        created_date: `${d} 09:00:00`, value: null, outcome: 'done', skip_reason: null, note: '',
      });
    }
    await app.storage.habitLogs.create({
      id: 'log-falha-skip', habit_id: 'h-falha', date: '2026-12-04', completed: 0,
      created_date: '2026-12-04 20:00:00', value: null, outcome: 'skipped', skip_reason: 'time', note: '',
    });
    await app.storage.tasks.create({ id: 't-done', title: 'Enviar proposta', date: today, status: 'completed', completed_date: today });
    await app.storage.tasks.create({ id: 't-open', title: 'Revisar entrega', date: today, status: 'pending' });
    await app.storage.focusSessions.create({
      id: 'f-1', date: today, task_id: null, task_title: 'Bloco 1', duration_seconds: 50000, created_date: `${today} 08:00:00`,
    });
    await app.storage.focusSessions.create({
      id: 'f-2', date: today, task_id: null, task_title: 'Bloco 2', duration_seconds: 50000, created_date: `${today} 11:00:00`,
    });
    await app.storage.wellnessChecks.create({
      id: 'w-today', date: today, sleep_hours: 7.5, sleep_quality: 4, mood: 4, productivity: 4, note: 'Dia bom',
      created_date: `${today} 07:30:00`, water_ml: 2000,
    });
  });

  // 2) Autenticado, finanças ativas mas SEM dados -> null com motivo, nunca R$ 0 inventado
  const res1 = await fetch(base + '/api/today/summary', {
    headers: { authorization: `Bearer ${apiKey}` },
  });
  assert.equal(res1.status, 200);
  assert.equal(res1.headers.get('cache-control'), 'private, no-store');
  const body1 = await res1.json();

  assert.equal(body1.date, today);
  assert.equal(body1.progress.habits.done, 1);
  assert.equal(body1.progress.habits.total, 2);
  assert.equal(body1.progress.tasks.done, 1);
  assert.equal(body1.progress.tasks.total, 2);
  assert.equal(body1.progress.day.done, 2);
  assert.equal(body1.progress.day.total, 4);
  assert.equal(body1.streak.current, 1);
  assert.equal(body1.streak.next_milestone, 3);
  assert.equal(body1.streak.days_to_next_milestone, 2);
  assert.ok(body1.habits_attention.length >= 1);
  assert.equal(body1.habits_attention[0].id, 'h-falha');
  assert.match(body1.habits_attention[0].reason, /última semana/);
  assert.equal(body1.focus_today.seconds, MAX_DAY_SECONDS);
  assert.equal(body1.focus_today.minutes, 1440);
  assert.equal(body1.week.days.length, 7);
  assert.equal(body1.wellness_today.mood, 4);
  assert.equal(body1.wellness_today.sleep_hours, 7.5);
  assert.equal(body1.finance_module_enabled, true);
  assert.equal(body1.finance_month, null);
  assert.ok(typeof body1.finance_month_reason === 'string' && body1.finance_month_reason.length > 0);

  // 3) Quando a conta NÃO tem o módulo de finanças -> finance_module_enabled: false, finance_month: null com motivo
  financeEnabledForAccount = false;
  const resNoMod = await fetch(base + '/api/today/summary', {
    headers: { authorization: `Bearer ${apiKey}` },
  });
  const bodyNoMod = await resNoMod.json();
  assert.equal(bodyNoMod.finance_module_enabled, false);
  assert.equal(bodyNoMod.finance_month, null);
  assert.match(bodyNoMod.finance_month_reason, /finanças/i);

  // 4) Com módulo ativo e lançamentos reais no mês -> retorna números reais
  financeEnabledForAccount = true;
  await app.as(async () => {
    await app.storage.financeAccounts.create({
      id: 'acc-1', name: 'Conta Principal', kind: 'checking', institution: 'Nubank', mask: '1234',
      pierre_account_id: null, is_operational: 1, status: 'active', sort_order: 1,
      created_at: `${today} 08:00:00`, updated_at: `${today} 08:00:00`, entity: 'pf',
      brand_color: null, card_last4: null,
    });
    await app.storage.financeBalances.create({
      id: 'bal-1', account_id: 'acc-1', as_of: today, amount: 2500, amount_kind: 'available',
      source: 'manual', locked: 0, note: '', created_at: `${today} 08:00:00`,
    });
    await app.storage.financeTransactions.create({
      id: 'tx-1', pierre_tx_id: null, account_id: 'acc-1', posted_on: today, amount: -180.5, direction: 'outflow',
      raw_description: 'Compras', merchant: 'Mercado', category: 'Alimentação', subscription_id: null, debt_id: null,
      source: 'manual', created_at: `${today} 09:00:00`, external_id: null, matched_tx_id: null, note: '',
      payment_id: null, intent_key: null,
    });
  });
  const resWithFin = await fetch(base + '/api/today/summary', {
    headers: { authorization: `Bearer ${apiKey}` },
  });
  const bodyWithFin = await resWithFin.json();
  assert.equal(bodyWithFin.finance_module_enabled, true);
  assert.equal(bodyWithFin.finance_month_reason, null);
  assert.equal(bodyWithFin.finance_month.total_out, 180.5);
  assert.ok(bodyWithFin.finance_month.safe_to_spend > 0);
});
