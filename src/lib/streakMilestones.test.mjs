import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CORE_MILESTONES,
  nextMilestoneCopy,
  resolveMilestoneCelebration,
  createMilestoneMemory,
} from './streakMilestones.js';

test('CORE_MILESTONES cobre 1, 3, 7, 14, 30 e 100 em ordem', () => {
  assert.deepEqual([...CORE_MILESTONES], [1, 3, 7, 14, 30, 100]);
});

test('nextMilestoneCopy formata singular e plural sem travessão', () => {
  assert.equal(nextMilestoneCopy(1), 'Falta 1 dia');
  assert.equal(nextMilestoneCopy(4), 'Faltam 4 dias');
  assert.equal(nextMilestoneCopy(null), '');
});

test('resolveMilestoneCelebration celebra uma única vez por marco e não dispara marcos antigos', () => {
  const milestones = [1, 3, 7, 14, 30, 100, 180, 365];

  // Conta já com 22 dias ao abrir (não bateu marco exato hoje): não celebra nem 14 nem antigos
  assert.equal(
    resolveMilestoneCelebration({ current: 22, previousCurrent: null, todayClosed: false, milestones, celebrated: [] }),
    null,
  );

  // Acabou de fechar o 1º dia ao vivo (0 -> 1): celebra marco 1
  assert.equal(
    resolveMilestoneCelebration({ current: 1, previousCurrent: 0, todayClosed: true, milestones, celebrated: [] }),
    1,
  );

  // Mesmo marco já celebrado antes: nunca repete
  assert.equal(
    resolveMilestoneCelebration({ current: 1, previousCurrent: 0, todayClosed: true, milestones, celebrated: [1] }),
    null,
  );

  // Passou de 6 para 7 dias: celebra marco 7
  assert.equal(
    resolveMilestoneCelebration({ current: 7, previousCurrent: 6, todayClosed: true, milestones, celebrated: [1, 3] }),
    7,
  );

  // Abriu o app já com hoje fechado exatamente no marco 3 (primeira vez): celebra 3 uma vez
  assert.equal(
    resolveMilestoneCelebration({ current: 3, previousCurrent: null, todayClosed: true, milestones, celebrated: [1] }),
    3,
  );
  assert.equal(
    resolveMilestoneCelebration({ current: 3, previousCurrent: null, todayClosed: true, milestones, celebrated: [1, 3] }),
    null,
  );
});

test('createMilestoneMemory persiste e evita duplicidade entre instâncias (desktop e mobile)', () => {
  const map = new Map();
  const fakeStorage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
  };
  const mem = createMilestoneMemory({ storage: fakeStorage, account: 'conta-1' });
  assert.deepEqual(mem.read(), []);
  assert.equal(mem.claim(3), true);
  assert.equal(mem.claim(3), false);
  assert.deepEqual(mem.read(), [3]);

  // Outra conta no mesmo navegador tem histórico isolado
  const other = createMilestoneMemory({ storage: fakeStorage, account: 'conta-2' });
  assert.equal(other.claim(3), true);
});
