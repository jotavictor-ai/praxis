import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import { createTasksRouter } from './routes/tasks.js';
import { createHabitsRouter, registerHabitLogRoutes } from './routes/habits.js';
import { createFocusRouter } from './routes/focus.js';
import { createGamificationRouter } from './routes/gamification.js';
import { createGamificationService } from './services/routine/gamification.js';
import { createHabitsService, createHabitLogsService } from './services/routine/habits.js';
import { createFocusService } from './services/routine/focusWellness.js';
import { sqliteStorageFor, tasksServiceFor } from './test-support/httpParity.fase3.mjs';
import { initializeDatabase } from './lib/dbInit.js';
import { awardXp, recomputeXp, reverseXp } from './lib/xpEvents.js';
import { buildRouteCtx, createTestDb, fixedDate, requestJson, startTestServer } from './test-support/helpers.mjs';

const TODAY = '2026-10-15';
const TODAY_UTC = () => new Date('2026-10-15T15:00:00Z'); // 12:00 Fortaleza

async function setup(t, { xpTotal = 0, today = TODAY, now = TODAY_UTC, dailyCap } = {}) {
  const db = createTestDb({ withTaskRoutine: true });
  if (xpTotal > 0) {
    db.prepare("UPDATE gamification SET xp_total = ?, level = 7 WHERE id = 'main'").run(xpTotal);
    initializeDatabase(db);
  }
  const { storage, scoped } = sqliteStorageFor(db);
  const ctx = buildRouteCtx(db, {
    getLocalDateString: fixedDate(today),
    syncTaskToCalendar: () => ({ skipped: true }),
  });
  const tasks = tasksServiceFor(storage, ctx, { now, ...(dailyCap !== undefined ? { dailyCap } : {}) });
  const habits = createHabitsService({
    storage,
    getLocalDateString: fixedDate(today),
    stripPriorityPrefix: ctx.stripPriorityPrefix,
    now,
  });
  const habitLogs = createHabitLogsService({
    storage,
    getLocalDateString: fixedDate(today),
    HABIT_OUTCOMES: ctx.HABIT_OUTCOMES,
    SKIP_REASONS: ctx.SKIP_REASONS,
    now,
    ...(dailyCap !== undefined ? { dailyCap } : {}),
  });
  const focus = createFocusService({
    storage,
    getLocalDateString: fixedDate(today),
    now,
    ...(dailyCap !== undefined ? { dailyCap } : {}),
  });
  const gamification = createGamificationService({
    storage,
    getLocalDateString: fixedDate(today),
    now,
    ...(dailyCap !== undefined ? { dailyCap } : {}),
  });

  const scopedLogs = express.Router();
  registerHabitLogRoutes({
    get: (p, ...h) => scopedLogs.get(p.replace(/^\/api/, ''), ...h),
    post: (p, ...h) => scopedLogs.post(p.replace(/^\/api/, ''), ...h),
    delete: (p, ...h) => scopedLogs.delete(p.replace(/^\/api/, ''), ...h),
  }, { habitLogs });

  const scopedApp = express();
  scopedApp.use(express.json());
  scopedApp.use('/api/tasks', scoped(createTasksRouter({ tasks })));
  scopedApp.use('/api/habits', scoped(createHabitsRouter({ habits })));
  scopedApp.use('/api', scoped(scopedLogs));
  scopedApp.use('/api/focus', scoped(createFocusRouter({ focus })));
  scopedApp.use('/api/gamification', scoped(createGamificationRouter({ gamification })));

  const server = await startTestServer(scopedApp);
  t.after(() => {
    db.close();
    return server.close();
  });

  const gam = () => requestJson(server.base, '/api/gamification');
  const req = (path, opts) => requestJson(server.base, path, opts);
  return { db, server, gam, req };
}

test('teto diário padrão de 300 XP/dia trava excedente sem erro para a pessoa', async (t) => {
  const { req, gam } = await setup(t);
  // 30 tarefas de hoje = 300 XP (atinge o teto exato)
  for (let i = 1; i <= 30; i += 1) {
    const created = await req('/api/tasks', {
      method: 'POST',
      body: { title: `Tarefa teto ${i}`, date: TODAY, status: 'completed', allow_duplicate: true },
    });
    assert.equal(created.xp_sync?.awarded, 10, `tarefa ${i} ganha 10 XP`);
  }
  assert.equal((await gam()).xp_total, 300);

  // 31ª tarefa: sucesso normal (201), mas 0 XP ganho
  const extra = await req('/api/tasks', {
    method: 'POST',
    body: { title: 'Tarefa 31 alem do teto', date: TODAY, status: 'completed', allow_duplicate: true },
  });
  assert.equal(extra.status, 'completed');
  assert.equal(extra.xp_sync?.awarded ?? 0, 0);
  assert.equal((await gam()).xp_total, 300);

  // Hábito além do teto também não dá erro nem passa de 300
  const habit = await req('/api/habits', { method: 'POST', body: { title: 'Ler 10 páginas' } });
  const hlog = await req('/api/habit-logs', {
    method: 'POST',
    body: { habit_id: habit.id, date: TODAY, outcome: 'done' },
  });
  assert.equal(hlog.outcome, 'done');
  assert.equal(hlog.xp_sync?.awarded ?? 0, 0);
  assert.equal((await gam()).xp_total, 300);

  // Sessão de foco além do teto também não dá erro nem passa de 300
  const session = await req('/api/focus', {
    method: 'POST',
    body: { date: TODAY, duration_seconds: 1500, task_title: 'Bloco extra' },
  });
  assert.equal(session.duration_seconds, 1500);
  assert.equal(session.xp_sync?.awarded ?? 0, 0);
  assert.equal((await gam()).xp_total, 300);
});

test('teto diário respeita PRAXIS_XP_DAILY_CAP (env) e faz corte parcial + estorno exato', async (t) => {
  const prev = process.env.PRAXIS_XP_DAILY_CAP;
  process.env.PRAXIS_XP_DAILY_CAP = '25';
  t.after(() => {
    if (prev === undefined) delete process.env.PRAXIS_XP_DAILY_CAP;
    else process.env.PRAXIS_XP_DAILY_CAP = prev;
  });

  const { req, gam } = await setup(t);
  const t1 = await req('/api/tasks', { method: 'POST', body: { title: 'T1', date: TODAY, status: 'completed' } });
  const t2 = await req('/api/tasks', { method: 'POST', body: { title: 'T2', date: TODAY, status: 'completed' } });
  const t3 = await req('/api/tasks', { method: 'POST', body: { title: 'T3', date: TODAY, status: 'completed' } });
  const t4 = await req('/api/tasks', { method: 'POST', body: { title: 'T4', date: TODAY, status: 'completed' } });

  assert.equal(t1.xp_sync?.awarded, 10);
  assert.equal(t2.xp_sync?.awarded, 10);
  assert.equal(t3.xp_sync?.awarded, 5, 'terceira tarefa recebe só o restante até 25');
  assert.equal(t4.xp_sync?.awarded ?? 0, 0, 'quarta tarefa não ultrapassa o teto');
  assert.equal((await gam()).xp_total, 25);

  // Desmarcar t3 devolve exatamente os 5 XP gravados e libera 5 XP no teto do dia
  const undone = await req(`/api/tasks/${t3.id}`, { method: 'PUT', body: { status: 'pending' } });
  assert.equal(undone.xp_sync?.awarded, -5);
  assert.equal((await gam()).xp_total, 20);
});

test('hábito: marcar, desmarcar e marcar de novo não dá XP duplo (também via skip e meta quantitativa)', async (t) => {
  const { req, gam } = await setup(t);
  const habit = await req('/api/habits', { method: 'POST', body: { title: 'Treinar' } });

  const first = await req('/api/habit-logs', {
    method: 'POST',
    body: { habit_id: habit.id, date: TODAY, outcome: 'done' },
  });
  assert.equal(first.xp_sync?.awarded, 10);
  assert.equal((await gam()).xp_total, 10);

  // Repetir done no mesmo dia não duplica
  const repeat = await req('/api/habit-logs', {
    method: 'POST',
    body: { habit_id: habit.id, date: TODAY, outcome: 'done' },
  });
  assert.equal(repeat.xp_sync?.awarded ?? 0, 0);
  assert.equal((await gam()).xp_total, 10);

  // Desmarcar (DELETE) estorna
  const del = await req(`/api/habit-logs/${first.id}`, { method: 'DELETE' });
  assert.equal(del.success, true);
  assert.equal(del.xp_sync?.awarded, -10);
  assert.equal((await gam()).xp_total, 0);

  // Marcar de novo volta só para +10 (nunca +20)
  const again = await req('/api/habit-logs', {
    method: 'POST',
    body: { habit_id: habit.id, date: TODAY, outcome: 'done' },
  });
  assert.equal(again.xp_sync?.awarded, 10);
  assert.equal((await gam()).xp_total, 10);

  // Trocar para skipped também estorna
  const skipped = await req('/api/habit-logs', {
    method: 'POST',
    body: { habit_id: habit.id, date: TODAY, outcome: 'skipped' },
  });
  assert.equal(skipped.xp_sync?.awarded, -10);
  assert.equal((await gam()).xp_total, 0);

  // Hábito quantitativo: bater meta pontua, baixar da meta estorna
  const water = await req('/api/habits', {
    method: 'POST',
    body: { title: 'Beber água', target_value: 2, unit: 'L' },
  });
  const half = await req('/api/habit-logs', {
    method: 'POST',
    body: { habit_id: water.id, date: TODAY, outcome: 'done', value: 1 },
  });
  assert.equal(half.xp_sync?.awarded ?? 0, 0);
  const full = await req('/api/habit-logs', {
    method: 'POST',
    body: { habit_id: water.id, date: TODAY, outcome: 'done', value: 2 },
  });
  assert.equal(full.xp_sync?.awarded, 10);
  assert.equal((await gam()).xp_total, 10);
  const dropped = await req('/api/habit-logs', {
    method: 'POST',
    body: { habit_id: water.id, date: TODAY, outcome: 'done', value: 1.5 },
  });
  assert.equal(dropped.xp_sync?.awarded, -10);
  assert.equal((await gam()).xp_total, 0);
});

test('tarefa: marcar, desmarcar e marcar de novo não dá XP duplo; virada de dia em Fortaleza libera novo teto', async (t) => {
  let currentDay = TODAY;
  let currentNow = new Date('2026-10-15T23:30:00-03:00'); // 2026-10-16T02:30:00Z (ainda dia 15 em Fortaleza)
  const { req, gam } = await setup(t, {
    today: TODAY,
    now: () => currentNow,
    dailyCap: 20,
  });

  const t1 = await req('/api/tasks', { method: 'POST', body: { title: 'Ciclo 1', date: currentDay, status: 'completed' } });
  assert.equal(t1.xp_sync?.awarded, 10);
  await req(`/api/tasks/${t1.id}`, { method: 'PUT', body: { status: 'pending' } });
  assert.equal((await gam()).xp_total, 0);
  await req(`/api/tasks/${t1.id}`, { method: 'PUT', body: { status: 'completed' } });
  assert.equal((await gam()).xp_total, 10);

  await req('/api/tasks', { method: 'POST', body: { title: 'Ciclo 2', date: currentDay, status: 'completed' } });
  assert.equal((await gam()).xp_total, 20);
  // Teto de 20 atingido ainda no dia 15 (23:30 Fortaleza)
  const blocked = await req('/api/tasks', { method: 'POST', body: { title: 'Ciclo 3', date: currentDay, status: 'completed' } });
  assert.equal(blocked.xp_sync?.awarded ?? 0, 0);
  assert.equal((await gam()).xp_total, 20);

  // Virada para 00:05 do dia 16 em Fortaleza (03:05Z) libera novo teto
  currentNow = new Date('2026-10-16T00:05:00-03:00');
  const nextDayTask = await req('/api/tasks', { method: 'POST', body: { title: 'Dia seguinte', date: TODAY, status: 'completed' } });
  assert.equal(nextDayTask.xp_sync?.awarded, 10);
  assert.equal((await gam()).xp_total, 30);
});

test('sessão de foco: pontua por duração mínima, estorna ao remover e recriar não dá XP duplo', async (t) => {
  const { req, gam } = await setup(t);

  // Sessão curta (< 5 min) não pontua
  const shortSession = await req('/api/focus', {
    method: 'POST',
    body: { date: TODAY, duration_seconds: 120, task_title: 'Rápida' },
  });
  assert.equal(shortSession.xp_sync?.awarded ?? 0, 0);
  assert.equal((await gam()).xp_total, 0);

  // Sessão de 25 min (1500s) dá 25 XP
  const s1 = await req('/api/focus', {
    method: 'POST',
    body: { date: TODAY, duration_seconds: 1500, task_title: 'Pomodoro' },
  });
  assert.equal(s1.xp_sync?.awarded, 25);
  assert.equal((await gam()).xp_total, 25);

  // Excluir sessão estorna os 25 XP
  const removed = await req(`/api/focus/${s1.id}`, { method: 'DELETE' });
  assert.equal(removed.success, true);
  assert.equal(removed.xp_sync?.awarded, -25);
  assert.equal((await gam()).xp_total, 0);

  // Criar novamente volta só para 25 (não 50)
  const s2 = await req('/api/focus', {
    method: 'POST',
    body: { date: TODAY, duration_seconds: 1500, task_title: 'Pomodoro 2' },
  });
  assert.equal(s2.xp_sync?.awarded, 25);
  assert.equal((await gam()).xp_total, 25);

  // Também prova idempotência direta por sourceType='focus' no helper xpEvents
  const db = createTestDb();
  t.after(() => db.close());
  assert.equal(awardXp(db, { sourceType: 'focus', sourceId: 'f-1', amount: 25, eventDate: TODAY, today: TODAY }).awarded, 25);
  assert.equal(awardXp(db, { sourceType: 'focus', sourceId: 'f-1', amount: 25, eventDate: TODAY, today: TODAY }).awarded, 0);
  assert.equal(reverseXp(db, { sourceType: 'focus', sourceId: 'f-1' }).reversed, 25);
  assert.equal(awardXp(db, { sourceType: 'focus', sourceId: 'f-1', amount: 25, eventDate: TODAY, today: TODAY }).awarded, 25);
  assert.equal(recomputeXp(db).xp_total, 25);
});

test('XP só por evento real do dia: data anterior a 2 dias não pontua (hábito, tarefa e foco)', async (t) => {
  const { req, gam } = await setup(t);
  const habit = await req('/api/habits', { method: 'POST', body: { title: 'Meditar' } });

  // Marcar 5 dias antigos em massa (anterior a 2 dias: 2026-10-12 ou antes) => 0 XP
  for (const oldDate of ['2026-10-12', '2026-10-11', '2026-10-10', '2026-10-01', '2026-09-01']) {
    const res = await req('/api/habit-logs', {
      method: 'POST',
      body: { habit_id: habit.id, date: oldDate, outcome: 'done' },
    });
    assert.equal(res.outcome, 'done');
    assert.equal(res.xp_sync?.awarded ?? 0, 0, `hábito em ${oldDate} não deve pontuar`);
  }
  assert.equal((await gam()).xp_total, 0);

  // Dia futuro em hábito não pontua
  const futureHabit = await req('/api/habit-logs', {
    method: 'POST',
    body: { habit_id: habit.id, date: '2026-10-16', outcome: 'done' },
  });
  assert.equal(futureHabit.xp_sync?.awarded ?? 0, 0);
  assert.equal((await gam()).xp_total, 0);

  // Hábito dentro da janela (2 dias atrás = 2026-10-13 e hoje = 2026-10-15) pontua
  const twoDaysAgo = await req('/api/habit-logs', {
    method: 'POST',
    body: { habit_id: habit.id, date: '2026-10-13', outcome: 'done' },
  });
  assert.equal(twoDaysAgo.xp_sync?.awarded, 10);
  assert.equal((await gam()).xp_total, 10);

  // Tarefa atrasada concluída hoje pontua ("Tarefa atrasada limpa hoje"): o XP é do dia da conclusão e entra no teto de hoje.
  const oldTask = await req('/api/tasks', {
    method: 'POST',
    body: { title: 'Tarefa velha', date: '2026-10-12', status: 'completed' },
  });
  assert.equal(oldTask.status, 'completed');
  assert.equal(oldTask.xp_sync?.awarded, 10);
  assert.equal(oldTask.xp_sync?.reason, 'Tarefa atrasada limpa hoje');
  assert.equal((await gam()).xp_total, 20);
  assert.equal((await gam()).xp_today, 20, 'conta no teto de hoje');

  const recentTask = await req('/api/tasks', {
    method: 'POST',
    body: { title: 'Tarefa recente', date: '2026-10-13', status: 'completed' },
  });
  assert.equal(recentTask.xp_sync?.awarded, 10);
  assert.equal((await gam()).xp_total, 30);

  // Sessão de foco com data anterior a 2 dias (2026-10-12) não pontua
  const oldFocus = await req('/api/focus', {
    method: 'POST',
    body: { date: '2026-10-12', duration_seconds: 1500, task_title: 'Foco velho' },
  });
  assert.equal(oldFocus.xp_sync?.awarded ?? 0, 0);
  assert.equal((await gam()).xp_total, 30);

  // Sessão de foco em 2026-10-14 (ontem) pontua
  const recentFocus = await req('/api/focus', {
    method: 'POST',
    body: { date: '2026-10-14', duration_seconds: 1500, task_title: 'Foco ontem' },
  });
  assert.equal(recentFocus.xp_sync?.awarded, 25);
  assert.equal((await gam()).xp_total, 55);
});

test('histórico parecido com o do João (3465 XP) preserva XP e nível exatamente iguais e não entra no teto de hoje', async (t) => {
  const { db, req, gam } = await setup(t);
  // Simula histórico parecido com o do João: baseline + eventos antigos somando 3465 XP
  const insert = db.prepare(`
    INSERT INTO xp_events (id, source_type, source_id, amount, reason, created_date, reversed_date)
    VALUES (?, ?, ?, ?, ?, ?, NULL)
  `);
  insert.run('j-base', 'baseline', 'main', 2225, 'Saldo antes do registro de XP', '2026-09-01 12:00:00');
  for (let i = 0; i < 100; i += 1) {
    insert.run(`j-t-${i}`, 'task', `old-task-${i}`, 10, 'Tarefa concluída', `2026-09-${String(2 + (i % 25)).padStart(2, '0')} 14:00:00`);
  }
  insert.run('j-a-1', 'achievement', 'centurion', 100, 'Conquista: Centurião', '2026-09-28 18:00:00');
  insert.run('j-a-2', 'achievement', 'on_fire', 50, 'Conquista: Em Chamas', '2026-09-29 18:00:00');
  insert.run('j-f-1', 'focus', 'old-focus-1', 90, 'Sessão de foco concluída', '2026-10-05 15:00:00');
  recomputeXp(db);

  // Re-rodar initializeDatabase não altera nada
  initializeDatabase(db);

  const before = await gam();
  assert.equal(before.xp_total, 3465);
  assert.equal(before.level, 7);
  assert.equal(before.level_name, 'Lenda da Praxis');

  // Ainda consegue pontuar hoje normalmente (o histórico antigo não consumiu o teto de hoje)
  const doneToday = await req('/api/tasks', {
    method: 'POST',
    body: { title: 'Tarefa de hoje do João', date: TODAY, status: 'completed' },
  });
  assert.equal(doneToday.xp_sync?.awarded, 10);
  assert.equal((await gam()).xp_total, 3475);
});
