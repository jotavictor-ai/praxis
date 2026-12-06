import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestDb } from './test-support/helpers.mjs';
import { sqliteTestStorage } from './test-support/httpParity.fase5.mjs';
import { createFinanceRecordsService } from './services/finance/records.js';

test('orçamento rejeita categoria inválida no fim do lote sem alterar valor anterior', async t => {
  const db = createTestDb({ withFinance: true });
  t.after(() => db.close());
  const records = createFinanceRecordsService({ storage: sqliteTestStorage(db) });
  await records.saveBudgets({ category: 'Mercado', monthly_limit: 100 });
  const before = await records.listBudgets();

  await assert.rejects(
    records.saveBudgets([
      { category: 'Mercado', monthly_limit: 900 },
      { category: 'categoria-invalida', monthly_limit: 200 },
    ]),
    { status: 400 },
  );
  assert.deepEqual(await records.listBudgets(), before);
  assert.equal(db.prepare('SELECT monthly_limit FROM finance_budgets WHERE category = ?').pluck().get('Mercado'), 100);
});
