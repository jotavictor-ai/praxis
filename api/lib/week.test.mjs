import assert from 'node:assert/strict';
import test from 'node:test';
import { mondayOf } from './week.js';

test('a semana atual só muda na segunda-feira de Fortaleza', t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-16T02:59:59Z') });
  assert.equal(mondayOf(), '2026-11-09');
  t.mock.timers.tick(1000);
  assert.equal(mondayOf(), '2026-11-16');
  assert.equal(mondayOf('2026-01-01'), '2025-12-29');
  assert.throws(() => mondayOf('data inválida'), RangeError);
});
