import test from 'node:test';
import assert from 'node:assert/strict';
import * as motion from './motion.js';

test('a escala mantém feedback curto e progresso legível', () => {
  assert.deepEqual(motion.motionScale, { press: 0.12, feedback: 0.2, progress: 0.28 });
  assert.deepEqual(motion.motionTransition('feedback', false), {
    type: 'tween', duration: 0.2, ease: [0.23, 1, 0.32, 1],
  });
  assert.deepEqual(motion.motionCssVars, {
    '--praxis-motion-press': '120ms',
    '--praxis-motion-feedback': '200ms',
    '--praxis-motion-progress': '280ms',
  });
});

test('movimento reduzido encerra cada transição sem deslocamento', () => {
  for (const step of ['press', 'feedback', 'progress']) {
    assert.deepEqual(motion.motionTransition(step, true), { type: 'tween', duration: 0 });
  }
});
