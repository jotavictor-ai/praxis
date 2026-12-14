/**
 * B3 (FROZEN 5.10): GET /api/ops/backup-meta de conta não titular devolve só os backups com o próprio
 * prefixo praxis-user-<id> ou { last: null }; nunca nome, data, tamanho, contagem ou motivo do titular.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import { readBackupMeta, registerOpsRoutes } from './routes/ops.js';
import { startTestServer } from './test-support/helpers.mjs';

const OWNER_DAILY = 'praxis-20261213_031500.db.gz';
const A = 'a'.repeat(32);
const B = 'b'.repeat(32);

function backupDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-backup-meta-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'daily'));
  fs.writeFileSync(path.join(dir, 'daily', OWNER_DAILY), 'titular-1234567');
  for (const sub of ['', 'weekly', 'monthly']) fs.mkdirSync(path.join(dir, 'users', sub), { recursive: true });
  const write = (sub, name, body) => fs.writeFileSync(path.join(dir, 'users', sub, name), body);
  write('', `praxis-user-${A}-20261212_031500.db.gz`, 'aa');
  write('', `praxis-user-${A}-20261213_031500.db.gz`, 'aaaa');
  write('weekly', `praxis-user-${A}-20261206_031500.db.gz`, 'a');
  write('', `praxis-user-${A}ff-20261214_031500.db.gz`, 'gemeo-com-prefixo');
  write('', `praxis-user-${B}-20261214_031500.db.gz`, 'bbbbbbbb');
  fs.writeFileSync(path.join(dir, 'last-backup.json'), JSON.stringify({
    at: '2026-12-13T03:15:00-03:00', daily: OWNER_DAILY, bytes: 15, verified: true, last_success_at: '2026-12-13T03:15:00-03:00',
    backup_dir: dir, source: '/srv/praxis.db', counts: { tasks: 42 }, user_databases: 2,
    user_counts: { [A]: { tasks: 1 }, [B]: { tasks: 2 } },
  }));
  return dir;
}

test('conta não titular vê só os próprios backups (diários do prefixo exato), nunca os do titular', (t) => {
  const dir = backupDir(t);
  const now = Date.parse('2026-12-13T12:00:00Z');
  const mine = readBackupMeta(dir, { owner: A, now });
  assert.equal(mine.daily_snapshots, 2);
  assert.equal(mine.last.daily, `praxis-user-${A}-20261213_031500.db.gz`);
  assert.equal(mine.last.bytes, 4);
  assert.equal(mine.last.verified, true);
  assert.equal(typeof mine.last.at, 'string');
  assert.equal(mine.last.stale, false);
  const text = JSON.stringify(mine);
  for (const leak of [OWNER_DAILY, 'tasks', '/srv/praxis.db', dir, B, `${A}ff`]) {
    assert.ok(!text.includes(leak), `vazou ${leak}`);
  }
  assert.equal(Object.hasOwn(mine, 'backup_dir'), false);
});

test('conta sem backup próprio recebe last null e zero cópias; dono ausente também', (t) => {
  const dir = backupDir(t);
  for (const owner of ['c'.repeat(32), undefined, '../daily']) {
    const meta = readBackupMeta(dir, { owner });
    assert.equal(meta.last, null, String(owner));
    assert.equal(meta.daily_snapshots, 0);
    assert.ok(!JSON.stringify(meta).includes(OWNER_DAILY));
  }
});

test('titular segue vendo o registro completo do banco principal', (t) => {
  const dir = backupDir(t);
  const owner = readBackupMeta(dir, { owner: 'legacy', now: Date.parse('2026-12-13T12:00:00Z') });
  assert.equal(owner.last.daily, OWNER_DAILY);
  assert.deepEqual(owner.last.counts, { tasks: 42 });
  assert.equal(owner.backup_dir, dir);
  assert.equal(owner.daily_snapshots, 1);
  assert.equal(Object.hasOwn(owner.last, 'user_counts'), false);
});

test('pela rota: conta não titular não recebe nome, data nem tamanho do titular', async (t) => {
  const dir = backupDir(t);
  const previous = process.env.BACKUP_DIR;
  process.env.BACKUP_DIR = dir;
  t.after(() => { if (previous === undefined) delete process.env.BACKUP_DIR; else process.env.BACKUP_DIR = previous; });
  const app = express();
  app.use((req, _res, next) => { req.praxisOwner = req.headers['x-teste-dono']; next(); });
  registerOpsRoutes(app, { apiDir: dir, storage: {} });
  const server = await startTestServer(app);
  t.after(() => server.close());
  const get = async (owner) => (await fetch(server.base + '/api/ops/backup-meta', { headers: { 'x-teste-dono': owner } })).json();
  const guest = await get('d'.repeat(32));
  assert.deepEqual([guest.last, guest.daily_snapshots], [null, 0]);
  assert.ok(!JSON.stringify(guest).includes(OWNER_DAILY));
  assert.equal((await get(A)).last.daily, `praxis-user-${A}-20261213_031500.db.gz`);
  assert.equal((await get('legacy')).last.daily, OWNER_DAILY);
});
