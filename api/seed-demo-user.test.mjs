/**
 * Semente da demo não adota conta alheia nem usa senha fixa sem pedido (achados S-M1 e S-M2).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { initAuthSchema, createUser } from './praxisAuth.js';
import { resolveDbPath } from './lib/dbInit.js';
import { seedDemoUser } from './scripts/seed-demo-user.mjs';

const apiRoot = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(apiRoot, 'scripts', 'seed-demo-user.mjs');
const PASS = 'senha-de-teste-longa';

/** Conta "demo" de beta real (is_demo = 0) com banco próprio contendo um dado dela. */
function betaDemoAccount(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-seed-demo-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const control = new Database(resolveDbPath(dir));
  initAuthSchema(control);
  const user = createUser(control, { username: 'demo', password: 'senha-da-pessoa-real', displayName: 'Pessoa real' });
  const before = control.prepare('SELECT id, is_demo, password_hash, display_name FROM praxis_users WHERE id = ?').get(user.id);
  control.close();
  const usersDir = path.join(dir, 'data', 'users');
  fs.mkdirSync(usersDir, { recursive: true });
  const dbPath = path.join(usersDir, `${user.id}.db`);
  const own = new Database(dbPath);
  own.exec("CREATE TABLE marca (v TEXT); INSERT INTO marca VALUES ('dado da pessoa');");
  own.close();
  const read = () => {
    const c = new Database(resolveDbPath(dir), { readonly: true });
    const row = c.prepare('SELECT id, is_demo, password_hash, display_name FROM praxis_users WHERE id = ?').get(user.id);
    c.close();
    const o = new Database(dbPath, { readonly: true });
    const mark = o.prepare('SELECT v FROM marca').pluck().get();
    o.close();
    return { row, mark };
  };
  return { dir, dataDir: path.join(dir, 'data'), before, read };
}

function runCli(args, env) {
  const clean = { ...process.env };
  delete clean.PRAXIS_DEMO_PASSWORD;
  delete clean.NODE_ENV;
  return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { ...clean, ...env } });
}

for (const reset of [false, true]) {
  test(`usuário demo que não é demo faz a semente abortar e o banco dele fica intacto (reset=${reset})`, (t) => {
    const acc = betaDemoAccount(t);
    assert.throws(() => seedDemoUser({ controlDbDir: acc.dir, dataDir: acc.dataDir, password: PASS, reset }), /--adopt/);
    const cli = runCli(reset ? ['--reset'] : [], { PRAXIS_DB_DIR: acc.dir, PRAXIS_DATA_DIR: acc.dataDir, PRAXIS_DEMO_PASSWORD: PASS });
    assert.equal(cli.status, 1, cli.stdout);
    assert.match(cli.stderr, /--adopt/);
    const after = acc.read();
    assert.deepEqual(after.row, acc.before, 'conta intacta: is_demo, senha e nome');
    assert.equal(after.mark, 'dado da pessoa', 'banco da pessoa intacto');
  });
}

test('com --adopt a semente assume o usuário demo existente', (t) => {
  const acc = betaDemoAccount(t);
  const cli = runCli(['--adopt'], { PRAXIS_DB_DIR: acc.dir, PRAXIS_DATA_DIR: acc.dataDir, PRAXIS_DEMO_PASSWORD: PASS });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(acc.read().row.is_demo, 1);
});

test('sem PRAXIS_DEMO_PASSWORD e sem --dev a semente aborta; com --dev usa a senha de desenvolvimento', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-seed-demo-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = { PRAXIS_DB_DIR: dir, PRAXIS_DATA_DIR: path.join(dir, 'data') };
  const refused = runCli([], env);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /PRAXIS_DEMO_PASSWORD/);
  assert.equal(fs.existsSync(path.join(dir, 'data', 'users')), false, 'nada foi criado');
  const dev = runCli(['--dev'], env);
  assert.equal(dev.status, 0, dev.stderr);
});
