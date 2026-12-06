import assert from 'node:assert/strict';
import test from 'node:test';
import { mondayOf, reviewRange } from './week.js';

test('a semana atual só muda na segunda-feira de Fortaleza', t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-16T02:59:59Z') });
  assert.equal(mondayOf(), '2026-11-09');
  t.mock.timers.tick(1000);
  assert.equal(mondayOf(), '2026-11-16');
  assert.equal(mondayOf('2026-01-01'), '2025-12-29');
  assert.throws(() => mondayOf('data inválida'), RangeError);
});

test('o período da revisão inclui a segunda e o domingo mesmo na virada do ano', () => {
  assert.deepEqual(reviewRange('week', '2027-01-03'), { start: '2026-12-28', end: '2027-01-03' });
  assert.deepEqual(reviewRange('week', '2027-01-04'), { start: '2027-01-04', end: '2027-01-10' });
});

test('o mês da revisão acompanha o calendário, inclusive em ano bissexto', () => {
  assert.deepEqual(reviewRange('month', '2024-02-29'), { start: '2024-02-01', end: '2024-02-29' });
  assert.deepEqual(reviewRange('month', '2027-01-31'), { start: '2027-01-01', end: '2027-01-31' });
});
