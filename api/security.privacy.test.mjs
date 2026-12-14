import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Firestore } from '@google-cloud/firestore';
import Database from 'better-sqlite3';
import { readBackupMeta } from './routes/ops.js';
import { dataExportDomain } from './storage/domains/dataExport.js';

test('a exportação preserva as métricas e retira chaves de API com ou sem separador', t => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE ops_readings (id TEXT PRIMARY KEY, metrics_json TEXT)');
  const metrics = { online: true, integracao: [{ apikey: true, 'x-api-key': true, latency_ms: 7 }] };
  db.prepare('INSERT INTO ops_readings VALUES (?, ?)').run('leitura', JSON.stringify(metrics));

  const [row] = dataExportDomain.sqlite(db).read().ops_readings;
  assert.deepEqual(JSON.parse(row.metrics_json), { online: true, integracao: [{ latency_ms: 7 }] });
});

test('o emulador exporta as métricas do titular e preserva a privacidade das capturas', {
  skip: !process.env.FIRESTORE_EMULATOR_HOST,
}, async t => {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  assert.match(host, /^(?:127\.0\.0\.1|localhost):\d+$/);
  const client = new Firestore({ projectId: 'demo-praxis-storage', host, ssl: false });
  t.after(() => client.terminate());
  const users = client.collection('auditoriaExportacao').doc(randomUUID()).collection('users');
  const batch = client.batch();
  for (const [name, latency] of [['titular', 7], ['vizinha', 19]]) {
    const user = users.doc(name);
    batch.set(user.collection('opsReadings').doc('leitura'), {
      id: 'leitura', metrics_json: { integracao: { apikey: true, latency_ms: latency } },
    });
    batch.set(user.collection('captureQueue').doc('captura'), {
      id: 'captura', transcript: name, audio_path: 'caminho-interno', error_message: 'diagnóstico interno',
    });
  }
  await batch.commit();
  const result = await dataExportDomain.firestore(users.doc('titular'), null, client).read();
  assert.deepEqual(result.ops_readings.map(row => row.metrics_json), [{ integracao: { latency_ms: 7 } }]);
  assert.deepEqual(result.capture_queue.map(row => row.transcript), ['titular']);
  assert.equal(Object.hasOwn(result.capture_queue[0], 'audio_path'), false);
  assert.equal(Object.hasOwn(result.capture_queue[0], 'error_message'), false);
});

test('o estado público do backup conserva a falha sem repassar o diagnóstico da outra conta', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-meta-privada-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const at = '2026-12-05T12:00:00Z';
  const meta = { at, verified: false, last_success_at: at,
    reason: 'Falha no banco de uma conta. Arquivo ausente: /dados/conta-ficticia.db.gz',
    user_counts: { 'conta-ficticia': {} }, diagnostic_file: '/dados/conta-ficticia.db.gz' };
  const file = path.join(dir, 'last-backup.json');
  fs.writeFileSync(file, JSON.stringify(meta));

  // B3 (FROZEN 5.10): outra conta não recebe nem a falha do registro principal; só os próprios backups.
  const meta2 = readBackupMeta(dir, { owner: 'outra-pessoa', now: Date.parse(at) });
  assert.equal(meta2.last, null);
  assert.doesNotMatch(JSON.stringify(meta2), /conta-ficticia|diagnostic_file|user_counts|Falha/);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), meta);
});
