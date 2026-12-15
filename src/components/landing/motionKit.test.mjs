import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KEY_MOMENT_TIMELINE,
  LANDING_TIMING,
  clamp01,
  computeCountValue,
  computeMagneticOffset,
  easeOutCubic,
} from './motionKit.js';

test('LANDING_TIMING respeita teto de UI < 300ms e cena <= 900ms', () => {
  assert.ok(LANDING_TIMING.pressMs <= 150);
  assert.ok(LANDING_TIMING.uiMs < 300);
  assert.ok(LANDING_TIMING.sceneMs <= 900);
  assert.ok(LANDING_TIMING.countMs <= 900);
  assert.ok(LANDING_TIMING.staggerMs >= 30 && LANDING_TIMING.staggerMs <= 80);
});

test('computeCountValue e easeOutCubic respeitam reduced-motion e limites', () => {
  assert.equal(clamp01(-0.5), 0);
  assert.equal(clamp01(1.5), 1);
  assert.equal(easeOutCubic(0), 0);
  assert.equal(easeOutCubic(1), 1);
  assert.ok(easeOutCubic(0.5) > 0.5, 'curva ease-out acelera no inicio');
  assert.equal(computeCountValue(22, 0, true), 22);
  assert.equal(computeCountValue(22, 0, false), 0);
  assert.equal(computeCountValue(22, 1, false), 22);
  assert.ok(computeCountValue(22, 0.5, false) >= 15);
});

test('computeMagneticOffset limita o deslocamento dentro da forca definida', () => {
  const rect = { left: 100, top: 100, width: 200, height: 50 };
  assert.deepEqual(computeMagneticOffset({ clientX: 200, clientY: 125, rect, strength: 6 }), { x: 0, y: 0 });
  const farRight = computeMagneticOffset({ clientX: 600, clientY: 125, rect, strength: 6 });
  assert.equal(farRight.x, 6);
  assert.equal(farRight.y, 0);
  assert.deepEqual(computeMagneticOffset({ clientX: 0, clientY: 0, rect: null, strength: 6 }), { x: 0, y: 0 });
});

test('KEY_MOMENT_TIMELINE segue ordem cronologica coerente', () => {
  assert.ok(KEY_MOMENT_TIMELINE.typingStartMs < KEY_MOMENT_TIMELINE.itemFlyStartMs);
  assert.ok(KEY_MOMENT_TIMELINE.itemFlyStartMs < KEY_MOMENT_TIMELINE.readyMs);
  assert.ok(KEY_MOMENT_TIMELINE.readyMs < KEY_MOMENT_TIMELINE.checkMs);
  assert.ok(KEY_MOMENT_TIMELINE.checkMs < KEY_MOMENT_TIMELINE.doneMs);
});
