import test from 'node:test';
import assert from 'node:assert/strict';
import { SIMPLE_STAGES, STAGES, simpleStageOf } from './apiShared/contentVocabulary.js';
import {
  buildPraxiaContentPrompt,
  calendarMonthGrid,
  calendarWeekDays,
  contentCalendarMetrics,
  praxiaContentGuard,
  simpleBoardStages,
  simpleStageColor,
} from './content.js';

test('mapeia as sete etapas do vocabulário para as quatro etapas visuais sem perder nenhum post', () => {
  assert.deepEqual(Object.keys(SIMPLE_STAGES), ['ideia', 'gravar', 'postar', 'resultado']);
  const mapped = Object.keys(STAGES).map(stage => [stage, simpleStageOf(stage)]);
  assert.deepEqual(mapped, [
    ['ideia', 'ideia'],
    ['pauta', 'ideia'],
    ['roteiro', 'gravar'],
    ['aprovacao', 'gravar'],
    ['produzido', 'gravar'],
    ['publicado', 'postar'],
    ['medido', 'resultado'],
  ]);
  const cards = Object.keys(STAGES).map((stage, i) => ({ id: 'c' + i, stage }));
  const groups = simpleBoardStages(cards);
  assert.deepEqual(groups.map(g => [g.id, g.cards.length]), [
    ['ideia', 2],
    ['gravar', 3],
    ['postar', 1],
    ['resultado', 1],
  ]);
  for (const g of groups) {
    assert.match(simpleStageColor(g.id), /^hsl\(var\(--stage-[a-z]+\)\)$/);
  }
});

test('grade mensal e semanal distribuem posts por data e separam posts sem data marcada', () => {
  const cards = [
    { id: '1', title: 'Dia 1', stage: 'ideia', target_date: '2026-12-01' },
    { id: '2', title: 'Dia 10', stage: 'roteiro', target_date: '2026-12-10' },
    { id: '3', title: 'Outro dia 10', stage: 'publicado', target_date: '2026-12-10' },
    { id: '4', title: 'Sem data', stage: 'pauta', target_date: null },
  ];
  const month = calendarMonthGrid(2026, 12, cards, '2026-12-10');
  assert.equal(month.monthKey, '2026-12');
  assert.equal(month.cells.length % 7, 0);
  assert.ok(month.cells.length >= 28 && month.cells.length <= 42);
  const dec10 = month.cells.find(cell => cell.date === '2026-12-10');
  assert.equal(dec10.inMonth, true);
  assert.equal(dec10.isToday, true);
  assert.deepEqual(dec10.cards.map(c => c.id), ['2', '3']);
  assert.deepEqual(month.unscheduled.map(c => c.id), ['4']);

  const week = calendarWeekDays('2026-12-10', cards, '2026-12-10');
  assert.equal(week.length, 7);
  // 2026-12-10 é quinta-feira: semana seg (07) a dom (13).
  assert.equal(week[0].date, '2026-12-07');
  assert.equal(week[6].date, '2026-12-13');
  assert.deepEqual(week[3].cards.map(c => c.id), ['2', '3']);
});

test('métricas simples contam mês, postados, próximos 7 dias e resultado anotado sem inventar zero', () => {
  const empty = contentCalendarMetrics([], '2026-12', '2026-12-10');
  assert.deepEqual(empty, {
    postsInMonth: 0,
    posted: 0,
    next7Days: 0,
    annotatedResult: { count: 0, views: null, comments: null },
  });

  const cards = [
    { id: '1', stage: 'ideia', target_date: '2026-12-10', result: null },
    { id: '2', stage: 'roteiro', target_date: '2026-12-16', result: null },
    { id: '3', stage: 'publicado', target_date: '2026-12-02', result: null },
    { id: '4', stage: 'medido', target_date: '2026-12-18', result: { alcance: 500, comentarios: 14 } },
    { id: '5', stage: 'medido', target_date: '2026-11-28', result: { alcance: 300, comentarios: 6 } },
  ];
  const metrics = contentCalendarMetrics(cards, '2026-12', '2026-12-10');
  assert.equal(metrics.postsInMonth, 4);
  assert.equal(metrics.posted, 3);
  assert.equal(metrics.next7Days, 2); // 10 e 16 (10..16 inclusive = 7 dias)
  assert.deepEqual(metrics.annotatedResult, { count: 2, views: 800, comments: 20 });
});

test('guarda da PraxIA bloqueia conta demo e franquia esgotada e monta pedido curto com contexto', () => {
  const demo = praxiaContentGuard({ isDemo: true, usage: { used_today: 0, limit_today: 10 } });
  assert.equal(demo.allowed, false);
  assert.match(demo.reason, /demonstração/i);

  const exhausted = praxiaContentGuard({ isDemo: false, usage: { used_today: 20, limit_today: 20 } });
  assert.equal(exhausted.allowed, false);
  assert.match(exhausted.reason, /franquia/i);

  const okClient = praxiaContentGuard({ isDemo: false, usage: { used_today: 3, limit_today: 20 } });
  assert.equal(okClient.allowed, true);
  assert.equal(okClient.reason, null);

  const okOwner = praxiaContentGuard({ isDemo: false, usage: { used_today: 99, limit_today: null } });
  assert.equal(okOwner.allowed, true);

  const promptIdea = buildPraxiaContentPrompt({ title: 'Rotina matinal real', format: 'reels', profile: 'Instagram', target_date: '2026-12-15' }, 'idea');
  const promptScript = buildPraxiaContentPrompt({ title: 'Rotina matinal real', format: 'reels', profile: 'Instagram', script_text: 'Nota breve' }, 'script');
  assert.ok(promptIdea.includes('Rotina matinal real'));
  assert.ok(promptScript.includes('roteiro'));
  assert.ok(promptIdea.length <= 950);
  assert.ok(promptScript.length <= 950);
});
