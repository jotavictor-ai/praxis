import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { boardStages, contentOverview, stageColor } from './content.js';

test('o quadro conta as peças de cada etapa e mantém as sete etapas vazias na ordem do funil', () => {
  const ideia = { id: 'a', stage: 'ideia' }, roteiro = { id: 'b', stage: 'roteiro' };
  const groups = boardStages([roteiro, ideia]);
  assert.deepEqual(groups.map(g => g.id), ['ideia', 'pauta', 'roteiro', 'aprovacao', 'produzido', 'publicado', 'medido']);
  assert.deepEqual(groups.map(g => g.cards), [[ideia], [], [roteiro], [], [], [], []]);
  assert.deepEqual(boardStages([]).map(g => g.cards.length), [0, 0, 0, 0, 0, 0, 0]);
  const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8');
  for (const group of groups) {
    assert.equal(stageColor(group.id), 'hsl(var(--stage-' + group.id + '))');
    assert.ok(css.includes('--stage-' + group.id + ':'));
  }
});

test('o resumo editorial conta etapas e distribui prazos nos próximos sete dias sem confundir perfis', () => {
  const cards = [
    { id: 'a', stage: 'ideia', profile: 'jotav.fit', target_date: '2026-12-06' },
    { id: 'b', stage: 'aprovacao', profile: 'jotav.sg', target_date: '2026-12-07' },
    { id: 'c', stage: 'publicado', profile: 'jotav.fit', target_date: '2026-12-07' },
    { id: 'd', stage: 'medido', profile: 'jotav.sg', target_date: '2026-12-13' },
    { id: 'e', stage: 'produzido', profile: 'jotav.fit', target_date: null },
  ];
  const overview = contentOverview(cards, '2026-12-06');
  assert.equal(overview.approval, 1);
  assert.equal(overview.inProgress, 3);
  assert.equal(overview.published, 2);
  assert.deepEqual(overview.week.map(day => day.date), ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12']);
  assert.deepEqual(overview.week.map(day => day.cards.map(card => card.id)), [['a'], ['b', 'c'], [], [], [], [], []]);
});
