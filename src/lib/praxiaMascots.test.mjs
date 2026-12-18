import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_PRAXIA_MASCOT_ID,
  PRAXIA_MASCOTS,
  PRAXIA_MASCOT_REGISTRY,
  PRAXIA_MASCOT_STATES,
  PRAXIA_MASCOT_STORAGE_PREFIX,
  mascotStorageKey,
  normalizeMascotState,
  readPreferredMascotId,
  resolveMascotEntry,
  resolveMascotSize,
  scopeMascotSvg,
  writePreferredMascotId,
} from './praxiaMascots.js';
import { __test as scopeTest, adoptAccount, isPersonalKey } from './accountScope.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    keys: () => [...map.keys()].sort(),
  };
}

function extractIds(svg) {
  return [...svg.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
}

function extractUrlRefs(svg) {
  return [...svg.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1]);
}

test('registro único lista as 3 opções, padrão opção 1, marcado como provisório e assets copiados', () => {
  assert.equal(PRAXIA_MASCOT_REGISTRY.provisional, true);
  assert.equal(PRAXIA_MASCOT_REGISTRY.status, 'provisório');
  assert.equal(DEFAULT_PRAXIA_MASCOT_ID, 'opcao-1');
  assert.deepEqual(PRAXIA_MASCOTS.map((m) => m.id), ['opcao-1', 'opcao-2', 'opcao-3']);
  assert.deepEqual(PRAXIA_MASCOTS.map((m) => m.name), ['Raia', 'Íris', 'Lume']);
  assert.deepEqual(PRAXIA_MASCOT_STATES, ['parado', 'pensando', 'comemorando']);

  for (const item of PRAXIA_MASCOTS) {
    const file = path.join(repoRoot, 'src', 'assets', 'praxia', item.assetFile);
    assert.equal(fs.existsSync(file), true, `SVG deve existir em ${item.assetFile}`);
    const content = fs.readFileSync(file, 'utf8');
    assert.ok(content.includes('<svg'), `${item.assetFile} deve conter <svg`);
    assert.ok(content.includes('prefers-reduced-motion'), `${item.assetFile} deve respeitar prefers-reduced-motion`);
  }

  assert.equal(resolveMascotEntry('opcao-2').name, 'Íris');
  assert.equal(resolveMascotEntry('inexistente').id, 'opcao-1');
  assert.equal(resolveMascotEntry(null).id, 'opcao-1');
});

test('normalizeMascotState e resolveMascotSize aceitam valores válidos e aplicam padrão seguro', () => {
  assert.equal(normalizeMascotState('parado'), 'parado');
  assert.equal(normalizeMascotState('pensando'), 'pensando');
  assert.equal(normalizeMascotState('comemorando'), 'comemorando');
  assert.equal(normalizeMascotState('invalido'), 'parado');
  assert.equal(normalizeMascotState(undefined), 'parado');

  assert.equal(resolveMascotSize(56), 56);
  assert.equal(resolveMascotSize('sm'), 32);
  assert.equal(resolveMascotSize('lg'), 56);
  assert.equal(resolveMascotSize('xl'), 72);
  assert.equal(resolveMascotSize(-10), 48);
  assert.equal(resolveMascotSize('desconhecido'), 48);
});

test('scopeMascotSvg prefixa todos os IDs e url(#...) por instância sem colisão e troca data-estado', () => {
  for (const item of PRAXIA_MASCOTS) {
    const raw = fs.readFileSync(path.join(repoRoot, 'src', 'assets', 'praxia', item.assetFile), 'utf8');
    const a = scopeMascotSvg(raw, { instanceId: ':r1:', state: 'pensando', size: 56 });
    const b = scopeMascotSvg(raw, { instanceId: ':r2:', state: 'comemorando', size: 72, decorative: true });

    const idsA = extractIds(a);
    const idsB = extractIds(b);
    assert.ok(idsA.length >= 5, `${item.id}: deve manter os ids do SVG`);
    assert.ok(idsB.length >= 5);

    const overlap = idsA.filter((id) => idsB.includes(id));
    assert.deepEqual(overlap, [], `${item.id}: dois mascotes na mesma tela não podem colidir IDs`);

    for (const ref of extractUrlRefs(a)) {
      assert.ok(idsA.includes(ref), `${item.id}: url(#${ref}) deve apontar para id prefixado da instância A`);
    }
    for (const ref of extractUrlRefs(b)) {
      assert.ok(idsB.includes(ref), `${item.id}: url(#${ref}) deve apontar para id prefixado da instância B`);
    }

    assert.ok(a.includes('data-estado="pensando"'), `${item.id}: estado pensando aplicado`);
    assert.ok(a.includes('width="56" height="56"'), `${item.id}: tamanho 56 aplicado`);
    assert.ok(a.includes('role="img"'), `${item.id}: papel img quando não decorativo`);
    assert.ok(b.includes('data-estado="comemorando"'), `${item.id}: estado comemorando aplicado`);
    assert.ok(b.includes('width="72" height="72"'), `${item.id}: tamanho 72 aplicado`);
    assert.ok(b.includes('aria-hidden="true"'), `${item.id}: decorativo escondido de leitores de tela`);
    assert.equal(/\brole="img"/.test(b), false, `${item.id}: decorativo não anuncia role="img"`);
    assert.ok(a.includes('prefers-reduced-motion'), `${item.id}: preserva prefers-reduced-motion`);
  }
});

test('preferência do mascote é salva isolada por conta e sobrevive à troca de conta sem vazar', () => {
  scopeTest.reset();
  const local = fakeStorage();
  const session = fakeStorage();

  adoptAccount('conta-a', { local, session });
  assert.equal(mascotStorageKey(), `${PRAXIA_MASCOT_STORAGE_PREFIX}conta-a`);
  assert.equal(readPreferredMascotId(undefined, local), 'opcao-1');

  assert.equal(writePreferredMascotId('opcao-2', undefined, local), 'opcao-2');
  assert.equal(readPreferredMascotId(undefined, local), 'opcao-2');

  // Valor inválido cai no padrão
  local.setItem(`${PRAXIA_MASCOT_STORAGE_PREFIX}conta-a`, 'opcao-999');
  assert.equal(readPreferredMascotId(undefined, local), 'opcao-1');
  writePreferredMascotId('opcao-3', undefined, local);

  // Troca para conta B: conta B vê padrão e não herda escolha da conta A; preferência de A continua isolada
  adoptAccount('conta-b', { local, session });
  assert.equal(readPreferredMascotId(undefined, local), 'opcao-1');
  assert.equal(isPersonalKey(`${PRAXIA_MASCOT_STORAGE_PREFIX}conta-a`), false);
  assert.equal(isPersonalKey(`${PRAXIA_MASCOT_STORAGE_PREFIX}default`), true);
  assert.equal(writePreferredMascotId('opcao-2', undefined, local), 'opcao-2');

  // Volta para conta A: recupera a escolha própria dela
  adoptAccount('conta-a', { local, session });
  assert.equal(readPreferredMascotId(undefined, local), 'opcao-3');
});

test('textos do registro de mascotes não usam travessão nem jargão técnico', () => {
  const joined = PRAXIA_MASCOTS.map((m) => `${m.name} ${m.tagline} ${m.ariaLabel}`).join('\n');
  assert.equal(/[\u2014\u2013]/.test(joined), false, 'sem travessão');
  assert.equal(/\b(svg|token|endpoint|dashboard|skeleton)\b/i.test(joined), false, 'sem jargão técnico');
});
