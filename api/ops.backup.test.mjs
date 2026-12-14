import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readBackupMeta, registerOpsRoutes } from './routes/ops.js';

const agora = Date.parse('2026-12-06T14:00:00Z');
const limite = new Date(agora - 36 * 3_600_000).toISOString();

function arquivos(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-meta-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const nome = 'praxis-20261205_031500.db.gz';
  fs.mkdirSync(path.join(dir, 'daily'));
  fs.writeFileSync(path.join(dir, 'daily', nome), '1234');
  return { dir, nome, gravar: meta => fs.writeFileSync(path.join(dir, 'last-backup.json'), JSON.stringify(meta)) };
}

test('o metadado legado fica sem verificação e o atraso começa só depois das 36 horas', t => {
  const f = arquivos(t);
  // B3 (FROZEN 5.10): o registro do banco principal é só do titular.
  const owner = 'legacy';
  assert.equal(readBackupMeta(f.dir, { owner, now: agora }).last, null);
  f.gravar({ at: limite, daily: f.nome, bytes: 4 });
  const resposta = readBackupMeta(f.dir, { owner, now: agora });
  assert.equal(resposta.last.verified, undefined);
  assert.equal(resposta.last.stale, false);
  assert.equal(resposta.daily_snapshots, 1);
  assert.equal(readBackupMeta(f.dir, { owner, now: agora + 1 }).last.stale, true);
});

test('falha recente conserva aviso da última cópia antiga e conta alheia não recebe contagens do legado', t => {
  const f = arquivos(t);
  f.gravar({ at: new Date(agora).toISOString(), last_success_at: limite, verified: false, reason: 'Falha no gzip.',
    counts: { tasks: 4 }, user_databases: 2, user_counts: { outra: { tasks: 9 } } });
  // B3 (FROZEN 5.10): conta alheia sem backup próprio recebe last null, nada do registro do titular.
  const publico = readBackupMeta(f.dir, { owner: 'c'.repeat(32), now: agora + 1 });
  assert.deepEqual([publico.last, publico.daily_snapshots], [null, 0]);
  assert.doesNotMatch(JSON.stringify(publico), /counts|user_databases|Falha no gzip/);
  const legado = readBackupMeta(f.dir, { owner: 'legacy', now: agora + 1 }).last;
  assert.equal(legado.stale, true);
  assert.equal(legado.reason, 'Falha no gzip.');
  assert.deepEqual(legado.counts, { tasks: 4 });
  assert.equal(Object.hasOwn(legado, 'user_counts'), false);
});

test('arquivo removido ou com tamanho alterado não pode aparecer como verificado', t => {
  const f = arquivos(t);
  f.gravar({ at: limite, daily: f.nome, verified: true, bytes: 8 });
  const owner = { owner: 'legacy' };
  assert.equal(readBackupMeta(f.dir, owner).last.verified, false);
  assert.match(readBackupMeta(f.dir, owner).last.reason, /tamanho/i);
  fs.unlinkSync(path.join(f.dir, 'daily', f.nome));
  assert.equal(readBackupMeta(f.dir, owner).last.verified, false);
  assert.match(readBackupMeta(f.dir, owner).last.reason, /encontrad/i);
});

test('falha ao ler a exportação entrega erro JSON sem expor o conteúdo que causou a falha', async () => {
  const rotas = new Map();
  const storage = { dataExport: { read: async () => { throw new Error('detalhe privado de teste'); } } };
  registerOpsRoutes({ get: (url, acao) => rotas.set(url, acao) }, { apiDir: '.', storage });
  let status;
  const corpo = await new Promise((resolve, reject) => {
    rotas.get('/api/export')({ praxisOwner: 'legacy', praxisAuth: { type: 'session' } }, {
      set() { return this; }, status(valor) { status = valor; return this; }, json: resolve,
    }, reject);
  });
  assert.equal(status, 500);
  assert.match(corpo.error, /exportação/i);
  assert.doesNotMatch(JSON.stringify(corpo), /detalhe privado/);
});
