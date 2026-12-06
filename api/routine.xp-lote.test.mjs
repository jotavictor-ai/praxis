import assert from 'node:assert/strict';
import test from 'node:test';
import { planXp, applyXp } from './services/routine/xp.js';
import { createTestDb } from './test-support/helpers.mjs';
import { sqliteStorageFor } from './test-support/httpParity.fase3.mjs';

test('falha no último prêmio desfaz o lote inteiro e repetir o lote válido não duplica XP', async t => {
  const db = createTestDb();
  t.after(() => db.close());
  const { storage, as } = sqliteStorageFor(db);
  const primeiro = { sourceType: 'task', sourceId: 'entrega-a', amount: 20 };
  const segundo = { sourceType: 'task', sourceId: 'entrega-b', amount: 10 };
  const premiar = awards => as(() => storage.transaction(async tx => applyXp(tx, await planXp(tx, { awards }))));
  const total = () => as(() => storage.xpEvents.activeTotal());
  const antes = Number(await total());
  await assert.rejects(premiar([primeiro, { ...segundo, amount: 'inválido' }]), { code: 'sqlite_coercion_unsupported' });
  assert.equal(Number(await total()), antes);
  assert.equal(await as(() => storage.xpEvents.findActive('task', 'entrega-a')), null);
  const valido = await premiar([primeiro, segundo]);
  assert.equal(valido.xp_total, antes + 30);
  const repetido = await premiar([primeiro, segundo]);
  assert.deepEqual(repetido.results, [{ awarded: 0 }, { awarded: 0 }]);
  assert.equal(repetido.xp_total, valido.xp_total);
});
