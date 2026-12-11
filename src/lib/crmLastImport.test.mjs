import test from 'node:test';
import assert from 'node:assert/strict';
import { crmLastImportLabel } from './crmLastImport.js';

test('sem last_import, o selo diz que não há data da carga', () => {
  assert.deepEqual(crmLastImportLabel(null), { known: false, text: 'Sem data da carga' });
  assert.deepEqual(crmLastImportLabel(undefined), { known: false, text: 'Sem data da carga' });
  assert.deepEqual(crmLastImportLabel({ applied_at: 'lixo' }), { known: false, text: 'Sem data da carga' });
});

test('com last_import, mostra a data em Fortaleza, a fonte gravada e o ator real', () => {
  const out = crmLastImportLabel({ applied_at: '2026-12-09T14:02:11.000Z', source: 'planilha de dezembro', actor: 'atlas' });
  assert.equal(out.known, true);
  assert.equal(out.text, 'Carga de 09/12 às 11:02 · planilha de dezembro · Atlas');
});

test('fonte nula fica de fora e joao vira Titular só na demo', () => {
  const row = { applied_at: '2026-12-09T14:02:11.000Z', source: null, actor: 'joao' };
  assert.equal(crmLastImportLabel(row).text, 'Carga de 09/12 às 11:02 · Jota');
  assert.equal(crmLastImportLabel(row, { isDemo: true }).text, 'Carga de 09/12 às 11:02 · Titular');
});
