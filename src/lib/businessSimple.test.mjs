import test from 'node:test';
import assert from 'node:assert/strict';
import { BUSINESS_TABS, DEFAULT_BUSINESS_TAB, STAGES, resolveBusinessTab } from './business.js';
import {
  monthlyGoalProgress,
  proposalGroupOf,
  summarizeProposals,
  summarizeReceivables,
} from './businessSimple.js';

test('aba Resumo aparece no início para a conta legada sem mudar o padrão visao', () => {
  assert.equal(BUSINESS_TABS[0].id, 'resumo');
  assert.equal(BUSINESS_TABS[0].label, 'Resumo');
  assert.equal(DEFAULT_BUSINESS_TAB, 'visao');
  assert.equal(resolveBusinessTab('resumo', { isLegacyOwner: true }), 'resumo');
  assert.equal(resolveBusinessTab(null, { isLegacyOwner: true }), 'visao');
});

test('propostas agrupam todos os estágios em abertas, ganhas e perdidas sem perder nenhum negócio', () => {
  const deals = STAGES.map((stage, i) => ({ id: 'd' + i, title: 'D' + i, stage, est_value_cents: 10000 }));
  for (const stage of STAGES) {
    assert.ok(['abertas', 'ganhas', 'perdidas'].includes(proposalGroupOf(stage)), stage);
  }
  const summary = summarizeProposals(deals);
  assert.equal(summary.abertas.items.length, 3);
  assert.equal(summary.ganhas.items.length, 5);
  assert.equal(summary.perdidas.items.length, 1);
  assert.equal(summary.abertas.totalCents, 30000);
  assert.equal(summary.total, STAGES.length);

  // Sem valor em alguma proposta aberta -> totalCents null com motivo honesto (nunca R$ 0 inventado).
  const partial = summarizeProposals([{ id: 'x', stage: 'negociacao', est_value_cents: null }]);
  assert.equal(partial.abertas.totalCents, null);
  assert.equal(partial.abertas.missingValueCount, 1);
});

test('recebimentos sem cadastro retornam null com motivo (nunca R$ 0 inventado) e separam a receber, recebido e atrasado sem duplicar', () => {
  const empty = summarizeReceivables([], '2026-12', '2026-12-15');
  assert.equal(empty.hasData, false);
  assert.equal(empty.toReceiveMonth.cents, null);
  assert.match(empty.toReceiveMonth.reason, /nenhum/i);
  assert.equal(empty.receivedMonth.cents, null);
  assert.equal(empty.overdue.cents, null);

  const list = [
    { id: 'r1', status: 'prevista', due_on: '2026-12-10', amount_cents: 50000 }, // atrasado
    { id: 'r2', status: 'cobrada', due_on: '2026-12-20', amount_cents: 120000 }, // a receber neste mês
    { id: 'r3', status: 'prevista', due_on: '2027-01-05', amount_cents: 80000 }, // próximo mês (fora deste mês)
    { id: 'r4', status: 'recebida', due_on: '2026-12-05', received_on: '2026-12-06', amount_cents: 250000 }, // recebido neste mês
    { id: 'r5', status: 'recebida', due_on: '2026-11-05', received_on: '2026-11-06', amount_cents: 90000 }, // recebido mês passado
  ];
  const filled = summarizeReceivables(list, '2026-12', '2026-12-15');
  assert.equal(filled.hasData, true);
  assert.equal(filled.overdue.cents, 50000);
  assert.equal(filled.overdue.count, 1);
  assert.equal(filled.toReceiveMonth.cents, 120000);
  assert.equal(filled.toReceiveMonth.count, 1);
  assert.equal(filled.receivedMonth.cents, 250000);
  assert.equal(filled.receivedMonth.count, 1);
});

test('progresso da meta do mês usa centavos inteiros e distingue meta não definida de sem recebimentos', () => {
  const unset = monthlyGoalProgress({ goalCents: null, receivedCents: null, hasReceivables: false });
  assert.equal(unset.status, 'unset');
  assert.equal(unset.percent, null);
  assert.match(unset.reason, /meta/i);

  const noRec = monthlyGoalProgress({ goalCents: 1000000, receivedCents: null, hasReceivables: false });
  assert.equal(noRec.status, 'no_receivables');
  assert.equal(noRec.receivedCents, null);
  assert.equal(noRec.percent, 0);
  assert.match(noRec.reason, /recebimento/i);

  const half = monthlyGoalProgress({ goalCents: 1000000, receivedCents: 250000, hasReceivables: true });
  assert.equal(half.status, 'active');
  assert.equal(half.percent, 25);
  assert.equal(half.remainingCents, 750000);

  const exceeded = monthlyGoalProgress({ goalCents: 1000000, receivedCents: 1250000, hasReceivables: true });
  assert.equal(exceeded.status, 'reached');
  assert.equal(exceeded.percent, 100);
  assert.equal(exceeded.remainingCents, 0);
});
