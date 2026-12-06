import assert from 'node:assert/strict';
import test from 'node:test';
import { midasLabel } from './financeClock.js';

test('o Midas só dispensa a data no mesmo dia, mês e ano de Fortaleza', () => {
  const agora = new Date('2027-01-01T02:59:59Z');
  assert.equal(midasLabel({ finished_at: '2025-12-31T14:30:00Z' }, agora), 'Atualizado pelo Midas em 31/12 às 11:30');
  assert.equal(midasLabel({ started_at: '2026-12-31T14:30:00Z' }, agora), 'Atualizado pelo Midas às 11:30');
});
