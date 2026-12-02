import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveMonth,
  shiftMonth,
  monthLabel,
  monthName,
  formatSignedCents,
  moneyParts,
  mrrMissingText,
  costsMissingText,
  pipelineMissingText,
  topNumbers,
  secondaryNumbers,
  receivablePositionTag,
  hasMoneyReading,
  dealHasValue,
  groupReceivables,
  receivableDateText,
  receivableDescription,
  percentToBps,
  bpsToPercent,
  shareLabel,
  leftoverBps,
  validateAllocationDraft,
  shareOfCents,
  monthCosts,
  allocatedDealIds,
  marginReason,
  noFeeText,
  ownDealIds,
  supportHoursText,
  barWidth,
  payerName,
  pendingProposal,
} from './businessMoney.js';

const TODAY = '2026-12-10';

test('mês da URL: válido fica, ausente ou inválido cai no mês de hoje', () => {
  assert.equal(resolveMonth('2026-11', TODAY), '2026-11');
  assert.equal(resolveMonth(' 2027-01 ', TODAY), '2027-01');
  for (const raw of [undefined, null, '', '2026-13', '2026-1', 'dezembro', '2026-00', '26-12', '2026-12-01']) {
    assert.equal(resolveMonth(raw, TODAY), '2026-12', String(raw));
  }
});

test('mês anterior e próximo atravessam o ano', () => {
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  assert.equal(shiftMonth('2027-01', -1), '2026-12');
  assert.equal(shiftMonth('2026-06', -18), '2024-12');
  assert.equal(shiftMonth('2026-06', 0), '2026-06');
  assert.equal(shiftMonth('lixo', 1), 'lixo');
  assert.equal(monthLabel('2026-03'), 'março de 2026');
  assert.equal(monthName('2026-12'), 'dezembro');
  assert.equal(monthLabel('x'), '');
});

test('valor com sinal: negativo com menos, oculto vira máscara, null fica null', () => {
  assert.equal(formatSignedCents(150000), 'R$ 1.500,00');
  assert.equal(formatSignedCents(-30050), '−R$ 300,50');
  assert.equal(formatSignedCents(0), 'R$ 0,00');
  assert.equal(formatSignedCents(-30050, true), 'R$ •••••');
  assert.equal(formatSignedCents(null), null);
  assert.equal(formatSignedCents(undefined), null);
  assert.equal(formatSignedCents(1.5), null);
  assert.deepEqual(moneyParts(-100), { sign: '−', digits: '1,00' });
  assert.deepEqual(moneyParts(123456789), { sign: '', digits: '1.234.567,89' });
  assert.deepEqual(moneyParts(5, true), { sign: '', digits: '•••••' });
  assert.equal(moneyParts(null), null);
});

test('texto de "sem dado" a partir dos contadores, com plural certo', () => {
  // O contador da API conta só negócio de cliente: produto próprio sem mensalidade não falta.
  assert.equal(mrrMissingText(4), '4 negócios de cliente em operação sem mensalidade');
  assert.equal(mrrMissingText(1), '1 negócio de cliente em operação sem mensalidade');
  assert.equal(mrrMissingText(0), null);
  assert.equal(costsMissingText(1), '1 custo sem valor');
  assert.equal(costsMissingText(3), '3 custos sem valor');
  assert.equal(costsMissingText(0), null);
  assert.equal(pipelineMissingText(2), '2 oportunidades sem valor estimado');
  assert.equal(pipelineMissingText(1), '1 oportunidade sem valor estimado');
});

const SUMMARY = {
  received_cents: 250000, received_count: 1,
  mrr_cents: 150000, mrr_missing: 0,
  receivable_cents: 230000, receivable_count: 2,
  overdue_cents: 150000, overdue_count: 1,
  costs_month_cents: 20000, costs_missing: 0, costs_count: 2,
  result_cents: 230000,
  pipeline_cents: 450000, pipeline_missing: 0,
};
const byKey = (list) => Object.fromEntries(list.map((item) => [item.key, item]));

test('quatro números com dado completo', () => {
  const n = byKey(topNumbers(SUMMARY, { receivables: 3, costs: 2 }));
  assert.equal(n.recebido.cents, 250000);
  assert.equal(n.recebido.note, '1 parcela');
  assert.equal(n.recorrente.cents, 150000);
  assert.equal(n.custos.cents, 20000);
  assert.equal(n.custos.note, '2 custos');
  assert.equal(n.resultado.cents, 230000);
  assert.deepEqual(topNumbers(SUMMARY, { receivables: 3, costs: 2 }).map((x) => x.label), [
    'Recebido no mês', 'Receita recorrente contratada', 'Custos do mês', 'Resultado antes de impostos',
  ]);
});

test('null nunca vira zero: custo sem valor deixa custos e resultado sem dado, com o motivo', () => {
  const n = byKey(topNumbers({ ...SUMMARY, costs_month_cents: null, costs_missing: 1, result_cents: null }, { receivables: 3, costs: 2 }));
  assert.equal(n.custos.cents, null);
  assert.equal(n.custos.note, '1 custo sem valor');
  assert.equal(n.resultado.cents, null);
  assert.equal(n.resultado.note, '1 custo sem valor');
});

test('null nunca vira zero: mensalidade faltando e nada cadastrado', () => {
  const n = byKey(topNumbers({ ...SUMMARY, mrr_cents: null, mrr_missing: 4, received_cents: 0, received_count: 0, costs_month_cents: 0, costs_count: 0, result_cents: null }, { receivables: 0, costs: 0 }));
  assert.equal(n.recorrente.cents, null);
  assert.equal(n.recorrente.note, '4 negócios de cliente em operação sem mensalidade');
  // Sem nenhuma parcela registrada o recebido não é R$ 0: é sem dado.
  assert.equal(n.recebido.cents, null);
  assert.equal(n.recebido.note, 'nenhuma parcela registrada');
  // Sem custo cadastrado, custos e resultado ficam sem dado (a API devolve 0 nos custos, a tela não).
  assert.equal(n.custos.cents, null);
  assert.equal(n.custos.note, 'nenhum custo cadastrado');
  assert.equal(n.resultado.cents, null);
  assert.equal(n.resultado.note, 'sem custos cadastrados');
});

test('receita recorrente zero de verdade (nada em operação ou só produto próprio sem mensalidade)', () => {
  const n = byKey(topNumbers({ ...SUMMARY, mrr_cents: 0, mrr_missing: 0 }, { receivables: 3, costs: 2 }));
  assert.equal(n.recorrente.cents, 0);
  assert.equal(n.recorrente.note, 'nenhuma mensalidade em operação');
  assert.equal(byKey(topNumbers(SUMMARY, { receivables: 3, costs: 2 })).recorrente.note, 'por mês, em operação');
});

test('A receber e o atrasado são a situação de hoje: fora do mês atual, a faixa diz a data de hoje', () => {
  assert.equal(receivablePositionTag('2026-12', TODAY), null, 'no mês atual não precisa');
  assert.equal(receivablePositionTag('2026-11', TODAY), 'hoje, 10/12');
  assert.equal(receivablePositionTag('2027-01', '2026-12-02'), 'hoje, 02/12');
  assert.equal(receivablePositionTag('2026-11', ''), null);
});

test('zero verdadeiro aparece como zero: parcelas existem e nada entrou no mês', () => {
  const n = byKey(topNumbers({ ...SUMMARY, received_cents: 0, received_count: 0, result_cents: -20000 }, { receivables: 2, costs: 2 }));
  assert.equal(n.recebido.cents, 0);
  assert.equal(n.recebido.note, 'nada recebido no mês');
  assert.equal(n.resultado.cents, -20000);
  const empty = byKey(topNumbers({ ...SUMMARY, costs_month_cents: 0, costs_count: 0, result_cents: 250000 }, { receivables: 2, costs: 1 }));
  assert.equal(empty.custos.cents, 0);
  assert.equal(empty.custos.note, 'nenhum custo neste mês');
});

test('faixa secundária: a receber com atrasado e pipeline sem dado com motivo', () => {
  const s = secondaryNumbers({ ...SUMMARY, pipeline_cents: null, pipeline_missing: 2 });
  assert.deepEqual(s.receivable, { cents: 230000, count: 2, overdueCents: 150000, overdueCount: 1 });
  assert.equal(s.pipeline.cents, null);
  assert.equal(s.pipeline.note, '2 oportunidades sem valor estimado');
  assert.equal(secondaryNumbers(SUMMARY).pipeline.cents, 450000);
  assert.equal(secondaryNumbers(SUMMARY).pipeline.note, null);
});

test('tem leitura: parcela, custo ou algum valor de negócio; nada disso é sem leitura', () => {
  assert.equal(hasMoneyReading({ receivables: [], costs: [], deals: [{ est_value_cents: null, monthly_cents: null }] }), false);
  assert.equal(hasMoneyReading({}), false);
  assert.equal(hasMoneyReading({ receivables: [{ id: 'r' }], costs: [], deals: [] }), true);
  assert.equal(hasMoneyReading({ receivables: [], costs: [{ id: 'c' }], deals: [] }), true);
  assert.equal(hasMoneyReading({ receivables: [], costs: [], deals: [{ est_value_cents: 0 }] }), true);
  assert.equal(dealHasValue({ setup_total_cents: 100 }), true);
  assert.equal(dealHasValue({ terms_note: 'só texto' }), false);
});

const R = (id, status, due_on, extra = {}) => ({ id, status, due_on, amount_cents: 1000, kind: 'mensalidade', ...extra });

test('grupos de parcelas: atrasada, a receber, recebida no mês; cancelada fora; a conferir contada', () => {
  const list = [
    R('a', 'cobrada', '2026-12-05'),
    R('b', 'prevista', '2026-11-20'),
    R('c', 'prevista', '2026-12-10'),
    R('d', 'cobrada', '2027-01-05'),
    R('e', 'recebida', '2026-12-01', { received_on: '2026-12-02' }),
    R('f', 'recebida', '2026-11-01', { received_on: '2026-12-08' }),
    R('g', 'recebida', '2026-11-01', { received_on: '2026-11-03' }),
    R('h', 'cancelada', '2026-12-01'),
    R('i', 'a_conferir', '2026-12-01'),
  ];
  const g = groupReceivables(list, '2026-12', TODAY);
  assert.deepEqual(g.overdue.map((r) => r.id), ['b', 'a']);
  // Vence hoje ainda não está atrasada.
  assert.deepEqual(g.open.map((r) => r.id), ['c', 'd']);
  assert.deepEqual(g.received.map((r) => r.id), ['f', 'e']);
  assert.equal(g.toCheck, 1);
  assert.deepEqual(groupReceivables(list, '2026-11', TODAY).received.map((r) => r.id), ['g']);
  assert.deepEqual(groupReceivables(null, '2026-12', TODAY), { overdue: [], open: [], received: [], toCheck: 0 });
});

test('data e descrição da linha da parcela', () => {
  assert.equal(receivableDateText(R('a', 'cobrada', '2026-12-05'), TODAY), 'venceu 05/12');
  assert.equal(receivableDateText(R('a', 'prevista', '2026-12-10'), TODAY), 'vence hoje');
  assert.equal(receivableDateText(R('a', 'prevista', '2027-01-05'), TODAY), 'vence 05/01/27');
  assert.equal(receivableDateText(R('a', 'recebida', '2026-12-01', { received_on: '2026-12-02' }), TODAY), 'recebida 02/12');
  assert.equal(receivableDescription({ description: ' Implantação 1/2 ', kind: 'implantacao' }), 'Implantação 1/2');
  assert.equal(receivableDescription({ description: null, kind: 'mensalidade' }), 'Mensalidade');
  assert.equal(receivableDescription({}), 'Parcela');
});

test('percentual para pontos-base e de volta, sem ponto flutuante', () => {
  assert.deepEqual(percentToBps('40'), { ok: true, bps: 4000 });
  assert.deepEqual(percentToBps('33,33'), { ok: true, bps: 3333 });
  assert.deepEqual(percentToBps('33.33'), { ok: true, bps: 3333 });
  assert.deepEqual(percentToBps('12,5'), { ok: true, bps: 1250 });
  assert.deepEqual(percentToBps('0,01'), { ok: true, bps: 1 });
  assert.deepEqual(percentToBps('100'), { ok: true, bps: 10000 });
  assert.deepEqual(percentToBps(' 40% '), { ok: true, bps: 4000 });
  assert.deepEqual(percentToBps(''), { ok: true, bps: 0 });
  // 0,1 + 0,2 em ponto flutuante dá 0,30000000000000004; aqui é inteiro.
  assert.equal(percentToBps('0,1').bps + percentToBps('0,2').bps, 30);
  for (const raw of ['100,01', '101', '-5', 'abc', '33,333', '1e2', '40,', ',5']) {
    assert.deepEqual(percentToBps(raw), { ok: false }, raw);
  }
  assert.equal(bpsToPercent(3333), '33,33');
  assert.equal(bpsToPercent(4000), '40');
  assert.equal(bpsToPercent(1250), '12,5');
  assert.equal(bpsToPercent(1), '0,01');
  assert.equal(bpsToPercent(10000), '100');
  assert.equal(bpsToPercent(-1), '');
  assert.equal(shareLabel(3000), '30%');
  for (const bps of [1, 99, 100, 1250, 3333, 6667, 9999, 10000]) assert.equal(percentToBps(bpsToPercent(bps)).bps, bps);
});

test('sobra do rateio e validação da soma', () => {
  assert.equal(leftoverBps([4000, 3000]), 3000);
  assert.equal(leftoverBps([]), 10000);
  assert.equal(leftoverBps([6000, 6000]), 0);

  const ok = validateAllocationDraft({ a: '40', b: '30', c: '' , d: '0' });
  assert.equal(ok.ok, true);
  assert.equal(ok.totalBps, 7000);
  assert.equal(ok.leftoverBps, 3000);
  assert.deepEqual(ok.allocations, [{ deal: 'a', share_bps: 4000 }, { deal: 'b', share_bps: 3000 }]);
  assert.equal(ok.error, null);

  const thirds = validateAllocationDraft({ a: '33,33', b: '33,33', c: '33,34' });
  assert.equal(thirds.ok, true);
  assert.equal(thirds.totalBps, 10000);
  assert.equal(thirds.leftoverBps, 0);

  const over = validateAllocationDraft({ a: '60', b: '50' });
  assert.equal(over.ok, false);
  assert.equal(over.overBps, 1000);
  assert.equal(over.leftoverBps, 0);
  assert.equal(over.error, 'A soma passa de 100%. Tire 10% de algum negócio.');

  const bad = validateAllocationDraft({ a: 'x', b: '10' });
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.invalid, ['a']);
  assert.equal(bad.error, 'Use só números, como 40 ou 33,33.');

  assert.equal(shareOfCents(10000, 4000), 4000);
  assert.equal(shareOfCents(10001, 3333), 3333);
});

const cost = (id, month_cents, applies = true, allocations = [], name = id) => ({ id, name, month_cents, applies, allocations });

test('custos do mês: só os que pesam, sem valor primeiro, depois maior valor', () => {
  const list = [cost('a', 1000), cost('b', null), cost('c', 5000), cost('d', 9000, false)];
  assert.deepEqual(monthCosts(list).map((c) => c.id), ['b', 'c', 'a']);
  const ids = allocatedDealIds([cost('a', 1000, true, [{ deal: { id: 'd1' } }]), cost('b', null, false, [{ deal: { id: 'd2' } }, { deal: null }])]);
  assert.deepEqual([...ids].sort(), ['d1', 'd2']);
});

test('produto próprio sem mensalidade: ids dos produtos próprios e a mensalidade escrita "sem contrato"', () => {
  const own = ownDealIds([
    { id: 'a', type: 'produto_proprio' }, { id: 'b', type: 'projeto' }, { id: 'c', type: 'servico_recorrente' }, null, { type: 'produto_proprio' },
  ]);
  assert.deepEqual([...own], ['a']);
  assert.equal(noFeeText({ deal: { id: 'a' }, monthly_cents: null }, own), 'sem contrato');
  assert.equal(noFeeText({ deal: { id: 'b' }, monthly_cents: null }, own), 'sem mensalidade');
  assert.equal(noFeeText({ deal: { id: 'a' }, monthly_cents: 4900 }, own), null);
  assert.equal(noFeeText({ deal: { id: 'b' }, monthly_cents: null }), 'sem mensalidade');
});

test('margem sem dado diz o motivo e nunca vira 100%', () => {
  const allocated = new Set(['com-rateio']);
  assert.equal(marginReason({ deal: { id: 'x' }, monthly_cents: 1000, allocated_cost_cents: 100, margin_cents: 900 }, allocated), null);
  assert.equal(marginReason({ deal: { id: 'x' }, monthly_cents: null, allocated_cost_cents: null, margin_cents: null }, allocated), 'sem mensalidade');
  assert.equal(marginReason({ deal: { id: 'x' }, monthly_cents: 1000, allocated_cost_cents: null, margin_cents: null }, allocated), 'sem rateio');
  assert.equal(marginReason({ deal: { id: 'com-rateio' }, monthly_cents: 1000, allocated_cost_cents: null, margin_cents: null }, allocated), 'custo sem valor');
  // Produto próprio sem mensalidade não tem contrato recorrente: o motivo é o do custo, nunca a mensalidade.
  const own = new Set(['proprio', 'proprio-rateado']);
  const ownAllocated = new Set(['com-rateio', 'proprio-rateado']);
  assert.equal(marginReason({ deal: { id: 'proprio' }, monthly_cents: null, allocated_cost_cents: null, margin_cents: null }, ownAllocated, own), 'sem rateio');
  assert.equal(marginReason({ deal: { id: 'proprio-rateado' }, monthly_cents: null, allocated_cost_cents: null, margin_cents: null }, ownAllocated, own), 'custo sem valor');
  assert.equal(marginReason({ deal: { id: 'proprio-rateado' }, monthly_cents: null, allocated_cost_cents: 2500, margin_cents: -2500 }, ownAllocated, own), null);
  assert.equal(marginReason({ deal: { id: 'x' }, monthly_cents: null, allocated_cost_cents: null, margin_cents: null }, allocated, own), 'sem mensalidade');
  assert.equal(supportHoursText(4), '4 h/mês');
  assert.equal(supportHoursText(1.5), '1,5 h/mês');
  assert.equal(supportHoursText(null), null);
});

test('concentração: barra fina proporcional e nome de quem pagou', () => {
  assert.equal(barWidth(6000), '60%');
  assert.equal(barWidth(10000), '100%');
  assert.equal(barWidth(10), '1%');
  assert.equal(payerName({ client: { name: 'Rede' } }), 'Rede');
  assert.equal(payerName({ client: null }), 'Sem cliente');
});

test('valor proposto pelo Midas sobre valor confirmado: só a proposta mais recente e ainda diferente', () => {
  const deal = { monthly_cents: 150000, setup_total_cents: 500000, money_confirmed: 1 };
  const held = (id, proposed, created_at) => ({
    id, kind: 'dinheiro', actor: 'midas', date: created_at.slice(0, 10), created_at,
    summary: 'Midas enviou valor diferente do confirmado',
    payload_json: JSON.stringify({ held: true, fields: Object.keys(proposed), proposed }),
  });
  const events = [
    { id: 'n', kind: 'nota', summary: 'x', payload_json: null, created_at: '2026-12-09T10:00:00.000Z' },
    held('old', { monthly_cents: 170000 }, '2026-12-01T10:00:00.000Z'),
    held('new', { monthly_cents: 180000, setup_total_cents: 500000 }, '2026-12-08T10:00:00.000Z'),
  ];
  const p = pendingProposal(deal, events);
  assert.equal(p.actor, 'Midas');
  assert.equal(p.date, '2026-12-08');
  // Implantação proposta igual à gravada não aparece.
  assert.deepEqual(p.items, [{ field: 'monthly_cents', label: 'Mensalidade', value: 'R$ 1.800,00' }]);
  assert.deepEqual(pendingProposal(deal, events, true).items[0].value, 'R$ •••••');
  // João aceitou editando: proposta igual ao gravado some.
  assert.equal(pendingProposal({ ...deal, monthly_cents: 180000 }, events), null);
  assert.equal(pendingProposal(deal, [events[0]]), null);
  assert.equal(pendingProposal(deal, [{ kind: 'dinheiro', payload_json: '{quebrado' }]), null);
  assert.equal(pendingProposal(null, events), null);
});
