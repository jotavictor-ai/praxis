import assert from 'node:assert/strict';
import test from 'node:test';
import { createFinanceReadsService } from './services/finance/reads.js';
import { createTestDb } from './test-support/helpers.mjs';
import { sqliteTestStorage } from './test-support/httpParity.fase5.mjs';

test('o resumo do Hoje lê saldos e assinaturas uma vez para todas as contas', async t => {
  const db = createTestDb({ withFinance: true });
  t.after(() => db.close());
  const conta = db.prepare('INSERT INTO finance_accounts (id, name, entity, status, is_operational) VALUES (?, ?, ?, ?, 1)');
  for (const [id, entidade, status] of [
    ['carteira', 'pf', 'active'], ['vazia', 'pf', 'active'], ['empresa', 'pj', 'active'], ['antiga', 'pf', 'archived'],
  ]) conta.run(id, id, entidade, status);

  const saldo = db.prepare('INSERT INTO finance_balances (id, account_id, amount, amount_kind, source, as_of, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  saldo.run('b1', 'carteira', 125, 'available', 'pluggy', '2026-12-04', '2026-12-04T12:00:00Z');
  saldo.run('b2', 'carteira', 80, 'available', 'pierre', '2026-12-04', '2026-12-04T12:00:00Z');
  saldo.run('b3', 'carteira', 100, 'available', 'joao', '2026-12-05', '2026-12-05T12:00:00Z');
  saldo.run('b4', 'carteira', 30, 'invested', 'pluggy', '2026-12-05', '2026-12-05T12:00:00Z');
  saldo.run('b5', 'empresa', 20, 'available', 'joao', '2026-12-05', '2026-12-05T12:00:00Z');
  saldo.run('b6', 'antiga', 50, 'available', 'joao', '2026-12-05', '2026-12-05T12:00:00Z');

  const consultas = [];
  const preparar = db.prepare.bind(db);
  t.mock.method(db, 'prepare', sql => {
    if (/^SELECT /i.test(sql)) consultas.push(sql);
    return preparar(sql);
  });
  const resumo = await createFinanceReadsService({ storage: sqliteTestStorage(db) }).getOverview({ today: '2026-12-05' });
  assert.equal(resumo.caixa_banco, 100);
  assert.equal(resumo.invested, 30);
  assert.deepEqual(resumo.accounts.map(c => [c.id, c.available]), [['carteira', 100], ['vazia', 0]]);
  assert.equal(resumo.bank_shown.find(c => c.amount_kind === 'available').amount, 125);
  assert.equal(consultas.filter(sql => /FROM finance_balances\b/i.test(sql)).length, 1, 'leituras de saldos');
  assert.equal(consultas.filter(sql => /FROM finance_subscriptions\b/i.test(sql)).length, 1, 'leituras de assinaturas');
});
