/**
 * GET /api/crm/summary ganha last_import (contrato congelado, seção 1; achado U-A2):
 * a linha de crm_imports de maior applied_at, com applied_at, source e actor. Sem carga: null.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { crmHttp as http } from './test-support/crmHttp.mjs';

const receipt = (id, applied_at, actor, source) => ({
  id, file_hash: id, source, actor, applied_at, counts_json: '{}', cursor: applied_at ? 1 : 0,
});

for (const kind of ['sqlite', 'firestore']) {
  test(kind + ': summary.last_import é null sem importação e traz a carga mais recente com duas', {
    skip: kind === 'firestore' && !process.env.FIRESTORE_EMULATOR_HOST,
  }, async (t) => {
    const { call, as, storage } = await http(kind, t);
    const before = await call('GET', '/summary');
    assert.ok(Object.hasOwn(before, 'last_import'));
    assert.equal(before.last_import, null);
    assert.ok(Object.hasOwn(before, 'portfolio_count'), 'os demais campos continuam');

    await as('legacy', async () => {
      await storage.crmImports.create(receipt('carga-nova', '2026-12-09T14:02:11.000Z', 'atlas', 'texto da carga nova'));
      await storage.crmImports.create(receipt('carga-velha', '2026-11-30T08:00:00.000Z', 'ana', 'carteirazap'));
      // Carga pela metade (sem applied_at) não conta como última carga aplicada.
      await storage.crmImports.create(receipt('carga-parcial', null, 'ana', 'carteirazap'));
    });
    const after = await call('GET', '/summary');
    assert.deepEqual(after.last_import, { applied_at: '2026-12-09T14:02:11.000Z', source: 'texto da carga nova', actor: 'atlas' });
  });
}
