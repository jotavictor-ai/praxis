import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { boardStages, stageColor } from './content.js';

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
