import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import { initAuthSchema } from './praxisAuth.js';
import { createUserDbs } from './lib/userDbs.js';

test('abrir banco existente de outra conta fecha permissões antigas do arquivo e da pasta', t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-conta-antiga-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const usersDir = path.join(dataDir, 'users');
  fs.mkdirSync(usersDir, { mode: 0o755 });
  fs.chmodSync(usersDir, 0o755);
  const file = path.join(usersDir, 'conta_antiga.db');
  const existing = new Database(file);
  existing.exec('CREATE TABLE notes (id TEXT PRIMARY KEY, body TEXT); INSERT INTO notes VALUES (\'um\', \'dado privado\')');
  existing.close();
  fs.chmodSync(file, 0o644);

  const controlDb = new Database(':memory:');
  t.after(() => controlDb.close());
  initAuthSchema(controlDb);
  controlDb.prepare('INSERT INTO praxis_users (id, username, password_hash) VALUES (?, ?, ?)')
    .run('conta_antiga', 'conta.antiga', 'hash-de-teste');
  const users = createUserDbs({ controlDb, dataDir, prepare: () => {} });
  const db = users.open('conta_antiga');
  t.after(() => db.close());

  assert.equal(db.prepare('SELECT body FROM notes WHERE id = ?').pluck().get('um'), 'dado privado');
  assert.equal(fs.statSync(usersDir).mode & 0o077, 0, 'a pasta não deve permitir travessia por terceiros');
  assert.equal(fs.statSync(file).mode & 0o077, 0, 'o SQLite existente deve ficar privado');
});

test('tabelas de controle da Fase 1 nunca viram tabela vazia dentro do banco de uma conta', t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-conta-controle-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const controlDb = new Database(':memory:');
  t.after(() => controlDb.close());
  initAuthSchema(controlDb);
  controlDb.prepare('INSERT INTO praxis_users (id, username, password_hash) VALUES (?, ?, ?)').run('conta_nova', 'conta.nova', 'hash');
  const users = createUserDbs({ controlDb, dataDir, prepare: () => {} });
  const db = users.open('conta_nova');
  t.after(() => db.close());
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all();
  for (const control of ['praxis_users', 'praxis_sessions', 'praxis_identities', 'praxis_account_deletions', 'praxis_pending_purges', 'praxis_devices']) {
    assert.ok(controlDb.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(control), control);
    assert.equal(tables.includes(control), false, control);
  }
});
