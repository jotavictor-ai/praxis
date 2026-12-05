import test from 'node:test';
import assert from 'node:assert/strict';
import { focusWeeklyGoalView } from './focusWeeklyGoal.js';

// 2026-10-12 é segunda.
const MONDAY = '2026-10-12';

test('meta desligada não devolve nada', () => {
  assert.equal(focusWeeklyGoalView({ goalMinutes: null, doneMinutes: 120, weekStart: MONDAY, today: '2026-10-15' }), null);
  assert.equal(focusWeeklyGoalView({ goalMinutes: undefined, doneMinutes: 120, weekStart: MONDAY, today: '2026-10-15' }), null);
});

test('feito, meta e proporção da barra (limitada a 1)', () => {
  const view = focusWeeklyGoalView({ goalMinutes: 300, doneMinutes: 150, weekStart: MONDAY, today: '2026-10-13' });
  assert.equal(view.done, 150);
  assert.equal(view.goal, 300);
  assert.equal(view.ratio, 0.5);
  assert.equal(focusWeeklyGoalView({ goalMinutes: 300, doneMinutes: 450, weekStart: MONDAY, today: '2026-10-13' }).ratio, 1);
});

test('projeção só a partir de quarta, na semana atual e com algo feito', () => {
  assert.equal(focusWeeklyGoalView({ goalMinutes: 300, doneMinutes: 100, weekStart: MONDAY, today: '2026-10-13' }).projection, null);
  // Quarta: 90 min em 3 dias → 210 na semana.
  assert.equal(focusWeeklyGoalView({ goalMinutes: 300, doneMinutes: 90, weekStart: MONDAY, today: '2026-10-14' }).projection, 210);
  // Domingo: o ritmo bate com o feito.
  assert.equal(focusWeeklyGoalView({ goalMinutes: 300, doneMinutes: 200, weekStart: MONDAY, today: '2026-10-18' }).projection, 200);
  assert.equal(focusWeeklyGoalView({ goalMinutes: 300, doneMinutes: 0, weekStart: MONDAY, today: '2026-10-16' }).projection, null);
});

test('semana passada não tem projeção', () => {
  const view = focusWeeklyGoalView({ goalMinutes: 300, doneMinutes: 120, weekStart: '2026-10-05', today: '2026-10-15' });
  assert.equal(view.isCurrentWeek, false);
  assert.equal(view.projection, null);
});

test('domingo desconta o foco de hoje das 12 horas disponíveis e evita pedir uma meta impossível', () => {
  const input = { goalMinutes: 921, doneMinutes: 800, todayMinutes: 600, weekStart: MONDAY, today: '2026-10-18' };
  const view = focusWeeklyGoalView(input);
  assert.equal(view.canReach, false);
  assert.equal(view.remainingMinutes, null);
  assert.equal(view.projection, null);
  assert.equal(focusWeeklyGoalView({ ...input, goalMinutes: 920 }).remainingMinutes, 120);
});

test('a projeção limita cada dia restante a 12 h mesmo com dias antigos muito longos', () => {
  const view = focusWeeklyGoalView({ goalMinutes: 5000, doneMinutes: 5760, todayMinutes: 1440, weekStart: MONDAY, today: '2026-10-15' });
  assert.equal(view.remainingMinutes, 0);
  assert.equal(view.projection, 5760 + 3 * 720);
});

test('no domingo à noite só cabe o tempo até a meia-noite de Fortaleza', () => {
  const args = { doneMinutes: 20, todayMinutes: 20, weekStart: MONDAY, today: '2026-10-18', now: Date.parse('2026-10-19T02:50:00Z') };
  assert.equal(focusWeeklyGoalView({ ...args, goalMinutes: 31 }).canReach, false);
  assert.equal(focusWeeklyGoalView({ ...args, goalMinutes: 30 }).remainingMinutes, 10);
});
