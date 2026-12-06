import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import { initAuthSchema } from './praxisAuth.js';
import { createUserDbs } from './lib/userDbs.js';

test('abertura de conta antiga acrescenta coluna e índice sem apagar os dados dela', t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-migracao-conta-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const control = new Database(':memory:');
  t.after(() => control.close());
  initAuthSchema(control);
  control.exec("CREATE TABLE notes (id TEXT PRIMARY KEY, body TEXT, label TEXT DEFAULT 'novo')");
  control.exec('CREATE INDEX notes_label_idx ON notes(label)');
  control.prepare('INSERT INTO praxis_users (id, username, password_hash) VALUES (?, ?, ?)')
    .run('pessoa_antiga', 'pessoa.antiga', 'hash-de-teste');

  const usersDir = path.join(dataDir, 'users');
  fs.mkdirSync(usersDir);
  const file = path.join(usersDir, 'pessoa_antiga.db');
  const old = new Database(file);
  old.exec("CREATE TABLE notes (id TEXT PRIMARY KEY, body TEXT); INSERT INTO notes VALUES ('um', 'registro antigo')");
  old.close();

  const users = createUserDbs({ controlDb: control, dataDir, prepare: () => {} });
  const migrated = users.open('pessoa_antiga');
  t.after(() => migrated.close());
  assert.deepEqual(migrated.prepare('SELECT id, body, label FROM notes').all(),
    [{ id: 'um', body: 'registro antigo', label: 'novo' }]);
  assert.equal(migrated.prepare("SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = 'notes_label_idx'").pluck().get(), 1);
  assert.equal(migrated.prepare("SELECT COUNT(*) FROM sqlite_master WHERE name IN ('praxis_users', 'praxis_sessions')").pluck().get(), 0);
});
