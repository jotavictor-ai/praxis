import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRoutineWeekDots,
  formatFocusCardSummary,
  formatWellnessCardSummary,
  resolveFinanceCardModel,
  resolvePulseGridSpans,
} from './todayPanel.js';

test('buildRoutineWeekDots monta 7 bolinhas seg-dom com hoje destacado e futuro travado', () => {
  const habits = [
    { id: 'h1', title: 'Água', frequency: 'daily', status: 'active' },
    { id: 'h2', title: 'Leitura', frequency: 'daily', status: 'active' },
  ];
  const logs = [
    // Segunda 2026-12-14: ambos feitos
    { habit_id: 'h1', date: '2026-12-14', completed: 1 },
    { habit_id: 'h2', date: '2026-12-14', completed: 1 },
    // Terça 2026-12-15: 1 feito, 1 aberto -> parcial
    { habit_id: 'h1', date: '2026-12-15', completed: 1 },
    // Quarta 2026-12-16: 1 feito, 1 skipped -> decidido
    { habit_id: 'h1', date: '2026-12-16', completed: 1 },
    { habit_id: 'h2', date: '2026-12-16', completed: 0, outcome: 'skipped' },
    // Quinta 2026-12-17: nada -> missed
    // Sexta 2026-12-18 (hoje): 1 feito -> partial/open com isToday=true
    { habit_id: 'h1', date: '2026-12-18', completed: 1 },
  ];

  const dots = buildRoutineWeekDots({ habits, habitLogs: logs, today: '2026-12-18' });
  assert.equal(dots.length, 7);
  assert.equal(dots[0].date, '2026-12-14');
  assert.equal(dots[0].state, 'done');
  assert.equal(dots[1].state, 'partial');
  assert.equal(dots[2].state, 'decided');
  assert.equal(dots[3].state, 'missed');
  assert.equal(dots[4].date, '2026-12-18');
  assert.equal(dots[4].isToday, true);
  assert.equal(dots[4].state, 'partial');
  assert.equal(dots[5].isFuture, true);
  assert.equal(dots[5].state, 'future');
  assert.equal(dots[6].isFuture, true);
  assert.equal(dots[6].state, 'future');
});

test('resolveFinanceCardModel oculta o card quando a conta não tem o módulo e nunca inventa R$ 0', () => {
  const hiddenByModule = resolveFinanceCardModel({
    financeEnabled: false,
    summary: { finance_module_enabled: true, finance_month: { safe_to_spend: 500 } },
  });
  assert.equal(hiddenByModule.visible, false);

  const hiddenByApi = resolveFinanceCardModel({
    financeEnabled: true,
    summary: { finance_module_enabled: false, finance_month: null },
  });
  assert.equal(hiddenByApi.visible, false);

  const honestEmpty = resolveFinanceCardModel({
    financeEnabled: true,
    summary: {
      finance_module_enabled: true,
      finance_month: null,
      finance_month_reason: 'Sem movimentações ou saldo registrado neste mês.',
    },
    overview: { accounts: [], month: { total_out: 0, total_in: 0, categories: [] } },
  });
  assert.equal(honestEmpty.visible, true);
  assert.equal(honestEmpty.status, 'empty');
  assert.equal(honestEmpty.amount, null);
  assert.equal(honestEmpty.valueText, 'Sem dado');
  assert.match(honestEmpty.reason, /Sem movimentações/);

  const withSafeToSpend = resolveFinanceCardModel({
    financeEnabled: true,
    summary: {
      finance_module_enabled: true,
      finance_month: { safe_to_spend: 1240.5, total_out: 800 },
    },
  });
  assert.equal(withSafeToSpend.visible, true);
  assert.equal(withSafeToSpend.status, 'ready');
  assert.equal(withSafeToSpend.amount, 1240.5);
  assert.equal(withSafeToSpend.label, 'Pode gastar');
  assert.equal(withSafeToSpend.secondaryPrefix, 'Gasto no mês');

  const withReservedCaixa = resolveFinanceCardModel({
    financeEnabled: true,
    summary: {
      finance_module_enabled: true,
      finance_month: { safe_to_spend: 0, total_out: null, caixa: 1103.62 },
    },
  });
  assert.equal(withReservedCaixa.secondaryPrefix, 'Em caixa');
  assert.equal(withReservedCaixa.secondaryAmount, 1103.62);
});

test('resolvePulseGridSpans fecha sempre 4 colunas no lg e 2 no sm sem card órfão', () => {
  const withFinance = resolvePulseGridSpans({ showFinance: true });
  assert.match(withFinance.finance, /lg:col-span-2/);
  assert.match(withFinance.finance, /sm:col-span-2/);
  assert.match(withFinance.wellness, /lg:col-span-1/);
  assert.match(withFinance.focus, /lg:col-span-1/);

  const withoutFinance = resolvePulseGridSpans({ showFinance: false });
  assert.equal(withoutFinance.finance, null);
  assert.match(withoutFinance.wellness, /lg:col-span-2/);
  assert.match(withoutFinance.focus, /lg:col-span-2/);
});

test('formatFocusCardSummary respeita teto de 24 h e formatWellnessCardSummary evita travessão', () => {
  const capped = formatFocusCardSummary({ minutes: 1800, sessions: 3, weekMinutes: 2000 });
  assert.equal(capped.minutes, 1440);
  assert.equal(capped.valueText, '24 h');

  const emptyFocus = formatFocusCardSummary({ minutes: 0, sessions: 0, weekMinutes: 45 });
  assert.equal(emptyFocus.valueText, '0 min');
  assert.match(emptyFocus.detail, /45 min na semana/);

  const openWell = formatWellnessCardSummary(null);
  assert.equal(openWell.done, false);
  assert.doesNotMatch(openWell.detail, /[—–]/);

  const doneWell = formatWellnessCardSummary({ mood: 4, productivity: 4, sleep_hours: 7.5, water_ml: 2000 });
  assert.equal(doneWell.done, true);
  assert.match(doneWell.headline, /Bem/);
  assert.match(doneWell.detail, /7,5 h de sono/);
  assert.doesNotMatch(doneWell.detail, /[—–]/);
});
