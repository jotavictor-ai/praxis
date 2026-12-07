import assert from 'node:assert/strict';
import test from 'node:test';
import { authorize, allowedFor } from './services/business/permissions.js';

test('o CRM distingue editar contatos de importar a carteira para cada papel', () => {
  const editar = 'editar contas e contatos';
  const importar = 'importar a carteira';
  const esperadas = {
    joao: [editar], ana: [editar, importar], alfred: [editar],
    midas: [], argos: [], seneca: [], athena: [], atlas: [editar, importar],
  };
  for (const [autor, permissoes] of Object.entries(esperadas)) {
    assert.deepEqual(allowedFor(autor).crm, permissoes);
    for (const [acao, rotulo] of [['crm.write', editar], ['crm.import', importar]]) {
      const conferir = () => authorize(autor, acao);
      if (permissoes.includes(rotulo)) assert.doesNotThrow(conferir);
      else assert.throws(conferir, { status: 403, code: 'actor_forbidden' });
    }
  }
});
