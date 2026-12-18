import test from 'node:test';
import assert from 'node:assert/strict';
import { routineDays, summarizeStreak, fortalezaDay } from './dayStreak.js';

const today = '2026-12-05';
const start = '2026-12-01';
const task = (date, status, other) => ({ date, status, ...other });
const habit = (id, props = {}) => ({ id, status: 'active', created_date: start, ...props });
const log = (habit_id, date, props) => ({ habit_id, date, ...props });

test('não rolou e não hoje decidem o dia; o adiamento volta a ficar aberto na nova data', () => {
  const days = routineDays({ from: start, today, tasks: [
    task(start, 'cancelled', { day_outcome: 'nao_rolou' }),
    task('2026-12-03', 'pending', { day_outcome: 'not_today', day_outcome_date: '2026-12-02' }),
    task(today, 'cancelled', { day_outcome: 'missed', day_outcome_date: today }),
    task(today, 'cancelled'), task(today, 'pending', { category: 'ideias' }),
    task(null, 'completed', { completed_date: today }),
  ] });
  assert.deepEqual(days.map(d => [d.state, d.total, d.left]), [
    ['closed', 1, 0], ['closed', 1, 0], ['open', 1, 1], ['empty', 0, 0], ['closed', 1, 0],
  ]);
  const streak = summarizeStreak(days);
  assert.equal(streak.current, 1);
  assert.equal(streak.best, 2);
  assert.equal(streak.today_closed, true);
});

test('dia vazio atravessa a sequência; hoje aberto preserva ontem e soma assim que fechar', () => {
  const tasks = [task(start, 'completed'), task('2026-12-03', 'completed'), task('2026-12-04', 'done'), task(today, 'in_progress')];
  const before = summarizeStreak(routineDays({ tasks, today }));
  assert.deepEqual([before.current, before.best, before.today_left, before.today_total, before.next_milestone], [3, 3, 1, 1, 7]);
  tasks[3].status = 'completed';
  assert.equal(summarizeStreak(routineDays({ tasks, today })).current, 4);
  const empty = summarizeStreak(routineDays({ today }));
  assert.deepEqual([empty.current, empty.today_closed, empty.today_total, empty.next_milestone, empty.days_to_next_milestone], [0, false, 0, 1, 1]);
});

test('conta folhas devidas desde a criação local; registro parcial fica aberto, pausa preserva evidência', () => {
  const habits = [
    habit('rotina', { kind: 'compound' }), habit('contador', { tracking_mode: 'since' }),
    habit('passo', { parent_id: 'rotina', created_date: '2026-12-04 02:30:00', frequency: 'weekdays' }),
    habit('sabado', { frequency: 'weekly', recurrence_days: '[6]' }),
    habit('antigo', { status: 'archived' }),
  ];
  const habitLogs = [
    log('antigo', start, { completed: 1 }),
    log('passo', '2026-12-03', { outcome: 'skipped' }),
    log('passo', '2026-12-04', { value: 2, completed: 0 }),
    log('sabado', today, { outcome: 'done' }),
  ];
  const days = routineDays({ habits, habitLogs, today, from: start });
  assert.deepEqual(days.map(d => [d.state, d.habits_due, d.habits_done]), [
    ['closed', 1, 1], ['empty', 0, 0], ['closed', 1, 0], ['open', 1, 0], ['closed', 1, 1],
  ]);
});

test('a meia-noite de Fortaleza transforma ontem aberto em buraco e preserva o recorde', () => {
  const tasks = [task('2026-12-04', 'completed'), task(today, 'pending')];
  const before = fortalezaDay(new Date('2026-12-06T02:59:59.999Z'));
  const after = fortalezaDay(new Date('2026-12-06T03:00:00Z'));
  assert.deepEqual([before, after], [today, '2026-12-06']);
  assert.equal(summarizeStreak(routineDays({ tasks, today: before })).current, 1);
  const next = summarizeStreak(routineDays({ tasks, today: after }));
  assert.deepEqual([next.current, next.best, next.today_total], [0, 1, 0]);
});
