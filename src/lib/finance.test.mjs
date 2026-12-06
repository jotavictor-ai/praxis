import assert from 'node:assert/strict';
import test from 'node:test';
import { parseMoneyInput } from './finance.js';

test('valores em reais rejeitam agrupamento que mudaria a ordem de grandeza', () => {
  for (const raw of ['12.34,56', '1..234,56', '1,2,3', '12R$34', '1e4']) {
    assert.ok(Number.isNaN(parseMoneyInput(raw)), raw);
  }
  for (const [raw, amount] of [['R$ 1.234,56', 1234.56], ['12,5', 12.5], ['12.50', 12.5], ['0', 0]]) {
    assert.equal(parseMoneyInput(raw), amount, raw);
  }
});
