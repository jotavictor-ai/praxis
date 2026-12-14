/**
 * Exclusão de conta (FROZEN 5.9, 9 prova A1, 12.4 e 12.6).
 * - Recusas: chave dos agentes, titular, demo, confirm errado, reautenticação errada (403, nunca 401), limite.
 * - Prova A1: A some por inteiro (controle, arquivos, uploads, backups, user_counts); B e titular intactos.
 * - 12.4: conta marcada como "apagando" recusa pedidos novos; com o flock do backup preso, a resposta sai com
 *   files_pending e a purga termina depois; upload em voo não recria a pasta.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { buildAccountApp, emulatorToken, PASSWORDS, API_KEY } from './test-support/accountApp.mjs';
import { createAccountActivity, deleteAccountRecords, processPendingPurges } from './lib/accountDeletion.js';
import { issueTokenPair, verifyAccessToken } from './lib/oauth/tokens.js';
import { initFinanceSchema } from './finance.js';

const CONFIRM = 'EXCLUIR';
const MCP_RESOURCE = 'https://dopraxis.vercel.app/api/mcp';
const STAMP = '20261213_031500';
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

function seedBackups(app, ids) {
  const users = path.join(app.backupDir, 'users');
  for (const sub of ['', 'weekly', 'monthly']) fs.mkdirSync(path.join(users, sub), { recursive: true });
  for (const id of ids) {
    for (const sub of ['', 'weekly', 'monthly']) fs.writeFileSync(path.join(users, sub, `praxis-user-${id}-${STAMP}.db.gz`), 'x');
  }
  fs.writeFileSync(path.join(app.backupDir, 'last-backup.json'), JSON.stringify({
    at: '2026-12-13T03:15:00-03:00', daily: `praxis-${STAMP}.db.gz`, verified: true,
    user_counts: Object.fromEntries(ids.map((id) => [id, { tasks: 1, habits: 0, finance_transactions: 0 }])),
  }));
}

/** Contagem por tabela de dados (o banco do titular é o praxis.db, que também guarda as tabelas de controle). */
function countsOf(db) {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'praxis_%' ORDER BY name").pluck().all();
  return Object.fromEntries(tables.map((name) => [name, db.prepare(`SELECT count(*) FROM "${name}"`).pluck().get()]));
}

function controlDump(controlDb) {
  const tables = controlDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'praxis_%'").pluck().all();
  return JSON.stringify(Object.fromEntries(tables.map((name) => [name, controlDb.prepare(`SELECT * FROM "${name}"`).all()])));
}

function holdBackupLock(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const child = spawn('flock', ['-x', dir, 'sh', '-c', 'echo preso; read _'], { stdio: ['pipe', 'pipe', 'ignore'] });
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.stdout.once('data', () => resolve({
      release: () => new Promise((done) => { child.once('exit', done); child.stdin.end(); }),
    }));
  });
}

test('recusas: sem sessão 401, chave 403 needs_session, titular 403 owner_cannot_delete, demo 403 demo_account, confirm errado 400', async (t) => {
  const app = await buildAccountApp(t);
  const body = { confirm: CONFIRM, password: PASSWORDS.owner };
  assert.equal((await app.call('DELETE', '/api/auth/account', { body })).status, 401);
  const key = await app.call('DELETE', '/api/auth/account', { key: API_KEY, body });
  assert.deepEqual([key.status, key.json.code], [403, 'needs_session']);
  const owner = await app.call('DELETE', '/api/auth/account', { cookie: app.cookieFor('u-owner'), body });
  assert.deepEqual([owner.status, owner.json.code], [403, 'owner_cannot_delete']);
  const demo = await app.call('DELETE', '/api/auth/account', { cookie: app.cookieFor('u-demo'), body: { confirm: CONFIRM, password: PASSWORDS.demo } });
  assert.deepEqual([demo.status, demo.json.code], [403, 'demo_account']);
  const a = await app.newPasswordAccount('ana.teste');
  for (const confirm of [undefined, 'excluir', 'EXCLUIR ']) {
    const res = await app.call('DELETE', '/api/auth/account', { cookie: a.cookie, body: { confirm, password: a.password } });
    assert.deepEqual([res.status, res.json.code], [400, 'confirm_required']);
  }
  assert.equal(app.controlDb.prepare('SELECT count(*) FROM praxis_users WHERE legacy_owner = 1').pluck().get(), 1);
  assert.ok(app.controlDb.prepare('SELECT 1 FROM praxis_users WHERE id = ?').get(a.id));
});

test('senha errada dá 403 reauth_failed (nunca 401) e o limite de 5 é o mesmo do vínculo', async (t) => {
  const app = await buildAccountApp(t);
  const a = await app.newPasswordAccount('ana.teste');
  for (let i = 0; i < 3; i += 1) {
    const link = await app.call('POST', '/api/auth/identities/firebase', { cookie: a.cookie, body: { id_token: emulatorToken(), password: 'errada-' + i } });
    assert.equal(link.status, 403);
  }
  for (let i = 0; i < 2; i += 1) {
    const res = await app.call('DELETE', '/api/auth/account', { cookie: a.cookie, body: { confirm: CONFIRM, password: 'errada-del-' + i } });
    assert.deepEqual([res.status, res.json.code], [403, 'reauth_failed']);
  }
  const blocked = await app.call('DELETE', '/api/auth/account', { cookie: a.cookie, body: { confirm: CONFIRM, password: a.password } });
  assert.deepEqual([blocked.status, blocked.json.code], [429, 'rate_limited']);
  assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  assert.ok(app.controlDb.prepare('SELECT 1 FROM praxis_users WHERE id = ?').get(a.id), 'conta segue viva');
});

test('prova A1: A some por inteiro; B e titular intactos; sessão, token MCP e login de A recusados', async (t) => {
  const app = await buildAccountApp(t);
  const { controlDb } = app;
  // Pedido de acesso com nome e contato de A, convite ligado a ele, conta A por esse convite.
  controlDb.prepare(`INSERT INTO praxis_access_requests (id, name, contact, contact_key, interests, created_at, status)
    VALUES ('req-ana', 'Ana Pedido Teste', 'ana.contato@example.com', 'ana.contato@example.com', '[]', ?, 'new')`).run(new Date().toISOString());
  const invite = await app.call('POST', '/api/access/invites', { cookie: app.cookieFor('u-owner'), body: { name_hint: 'Ana Convite Teste', request_id: 'req-ana' } });
  assert.equal(invite.status, 201);
  const accepted = await app.call('POST', `/api/auth/invite/${invite.json.token}/accept`, {
    body: { display_name: 'Ana Nome Teste', username: 'ana.teste', password: 'senha-da-ana-teste', accept_terms: { version: (await import('./lib/legal.js')).TERMS_VERSION } },
  });
  assert.equal(accepted.status, 201);
  const A = { id: accepted.json.user.id, cookie: accepted.cookie, password: 'senha-da-ana-teste' };
  const B = await app.newPasswordAccount('bruno.teste');
  const linked = await app.call('POST', '/api/auth/identities/firebase', { cookie: A.cookie, body: { id_token: emulatorToken({ sub: 'uid-ana' }), password: A.password } });
  assert.equal(linked.status, 201);
  const otherA = app.cookieFor(A.id);

  // Dados nas três contas, OAuth/MCP de A e de B, auditoria, arquivo de áudio e backups.
  for (const [owner, title] of [['legacy', 'tarefa do titular'], [A.id, 'tarefa da ana'], [B.id, 'tarefa do bruno']]) {
    app.tenant.runAs(owner, () => app.tenant.db.prepare("INSERT INTO tasks (id, title, status) VALUES (?, ?, 'todo')").run('t-' + owner.slice(0, 6), title));
  }
  const nowIso = new Date().toISOString();
  const later = new Date(Date.now() + 3600e3).toISOString();
  for (const id of [A.id, B.id]) {
    controlDb.prepare(`INSERT INTO praxis_oauth_requests (id, client_id, user_id, redirect_uri, scope, state, code_challenge, resource, csrf, status, created_at, expires_at)
      VALUES (?, 'cli', ?, 'https://x/cb', 'routine:read', 's', 'c', ?, 'csrf', 'approved', ?, ?)`).run('req-' + id, id, MCP_RESOURCE, nowIso, later);
    controlDb.prepare(`INSERT INTO praxis_oauth_codes (code_hash, client_id, user_id, redirect_uri, scope, code_challenge, resource, family_id, expires_at)
      VALUES (?, 'cli', ?, 'https://x/cb', 'routine:read', 'c', ?, 'fam', ?)`).run('code-' + id, id, MCP_RESOURCE, later);
    controlDb.prepare(`INSERT INTO praxis_oauth_grants (user_id, client_id, scope, redirect_uri, created_at, updated_at)
      VALUES (?, 'cli', 'routine:read', 'https://x/cb', ?, ?)`).run(id, nowIso, nowIso);
    controlDb.prepare(`INSERT INTO praxis_mcp_audit (id, ts, user_id, client_id, tool, status, ms, rid) VALUES (?, ?, ?, 'cli', 'praxis.tasks.list', 'ok', 1, 'r')`)
      .run(id === A.id ? 'aud-a' : 'aud-b', nowIso, id);
  }
  const tokenA = issueTokenPair(controlDb, { userId: A.id, clientId: 'cli', scope: 'routine:read', resource: MCP_RESOURCE }).access_token;
  issueTokenPair(controlDb, { userId: B.id, clientId: 'cli', scope: 'routine:read', resource: MCP_RESOURCE });
  for (const id of [A.id, B.id]) {
    fs.mkdirSync(path.join(app.uploadsDir, 'users', id), { recursive: true });
    fs.writeFileSync(path.join(app.uploadsDir, 'users', id, 'audio.webm'), 'som');
  }
  const prefixTwin = A.id + 'ff';
  seedBackups(app, [A.id, B.id, prefixTwin]);
  const ownerBefore = countsOf(app.tenant.dbFor('legacy'));
  const bBefore = countsOf(app.tenant.dbFor(B.id));

  const res = await app.call('DELETE', '/api/auth/account', { cookie: A.cookie, body: { confirm: CONFIRM, password: A.password } });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.deepEqual(res.json, { deleted: true, firebase_delete: true });
  assert.match(res.headers.get('set-cookie'), /praxis_sid=;.*Max-Age=0/);

  // A: sessão, outra sessão, token MCP e login recusados.
  assert.equal((await app.call('GET', '/api/tasks', { cookie: A.cookie })).status, 401);
  assert.equal((await app.call('GET', '/api/tasks', { cookie: otherA })).status, 401);
  assert.equal(verifyAccessToken(controlDb, tokenA, { resource: MCP_RESOURCE }), null);
  assert.equal((await app.call('POST', '/api/auth/login', { body: { username: 'ana.teste', password: A.password } })).status, 401);
  assert.equal((await app.call('POST', '/api/auth/firebase', { body: { id_token: emulatorToken({ sub: 'uid-ana' }) } })).json.code, 'identity_not_linked');

  // Controle: nada de A sobra (id, nome, usuário, contato, pedido), só o recibo pelo hash.
  for (const table of ['praxis_oauth_tokens', 'praxis_oauth_codes', 'praxis_oauth_grants', 'praxis_oauth_requests', 'praxis_identities', 'praxis_sessions']) {
    assert.equal(controlDb.prepare(`SELECT count(*) FROM ${table} WHERE user_id = ?`).pluck().get(A.id), 0, table);
    assert.ok(controlDb.prepare(`SELECT count(*) FROM ${table} WHERE user_id = ?`).pluck().get(B.id) >= (table === 'praxis_identities' ? 0 : 1), table + ' de B');
  }
  const dump = controlDump(controlDb);
  for (const secret of [A.id, 'ana.teste', 'Ana Nome Teste', 'Ana Convite Teste', 'Ana Pedido Teste', 'ana.contato@example.com', 'uid-ana']) {
    assert.ok(!dump.includes(secret), `sobrou ${secret} no banco de controle: ${dump.slice(Math.max(0, dump.indexOf(secret) - 300), dump.indexOf(secret) + 40)}`);
  }
  assert.equal(controlDb.prepare("SELECT user_id FROM praxis_mcp_audit WHERE id = 'aud-a'").pluck().get(), 'conta-apagada');
  assert.equal(controlDb.prepare('SELECT used_by FROM praxis_invites WHERE id = ?').pluck().get(invite.json.invite.id), 'conta-apagada');
  const receipt = controlDb.prepare('SELECT * FROM praxis_account_deletions').all();
  assert.equal(receipt.length, 1);
  assert.equal(receipt[0].account_hash, sha256(A.id));
  assert.equal(receipt[0].backup_policy, 'purge');
  assert.equal(receipt[0].backups_removed, 3);
  assert.ok(receipt[0].files_removed >= 2, 'banco e áudio');
  assert.equal(controlDb.prepare('SELECT count(*) FROM praxis_pending_purges').pluck().get(), 0);

  // Arquivos: banco, áudio e backups de A sumiram; os de B, do titular e do id "gêmeo" ficaram.
  assert.equal(fs.existsSync(app.userDbs.fileFor(A.id)), false);
  for (const suffix of ['-wal', '-shm']) assert.equal(fs.existsSync(app.userDbs.fileFor(A.id) + suffix), false);
  assert.equal(fs.existsSync(path.join(app.uploadsDir, 'users', A.id)), false);
  assert.ok(fs.existsSync(path.join(app.uploadsDir, 'users', B.id, 'audio.webm')));
  for (const sub of ['', 'weekly', 'monthly']) {
    const names = fs.readdirSync(path.join(app.backupDir, 'users', sub)).filter((name) => name.endsWith('.db.gz'));
    assert.deepEqual(names.sort(), [`praxis-user-${B.id}-${STAMP}.db.gz`, `praxis-user-${prefixTwin}-${STAMP}.db.gz`].sort(), sub || 'users');
  }
  const meta = JSON.parse(fs.readFileSync(path.join(app.backupDir, 'last-backup.json'), 'utf8'));
  assert.deepEqual(Object.keys(meta.user_counts).sort(), [B.id, prefixTwin].sort());
  assert.equal(meta.daily, `praxis-${STAMP}.db.gz`, 'o resto do metadado fica igual');

  // B e titular intactos, com as mesmas contagens por tabela.
  assert.deepEqual(countsOf(app.tenant.dbFor(B.id)), bBefore);
  assert.deepEqual(countsOf(app.tenant.dbFor('legacy')), ownerBefore);
  assert.equal((await app.call('GET', '/api/tasks', { cookie: B.cookie })).json.owner, B.id);
  assert.equal((await app.call('GET', '/api/tasks', { cookie: app.cookieFor('u-owner') })).status, 200);
  assert.equal((await app.call('GET', '/api/tasks', { key: API_KEY })).status, 200);
});

test('conta só com Google: exclusão pelo id_token do mesmo uid com login de até 5 min', async (t) => {
  const app = await buildAccountApp(t);
  const created = await app.call('POST', '/api/auth/firebase', {
    body: { id_token: emulatorToken({ sub: 'uid-gina' }), invite_token: await app.newInvite('Gina'), accept_terms: { version: (await import('./lib/legal.js')).TERMS_VERSION } },
  });
  assert.equal(created.status, 201);
  const id = created.json.user.id;
  const del = (body) => app.call('DELETE', '/api/auth/account', { cookie: created.cookie, body: { confirm: CONFIRM, ...body } });
  assert.equal((await del({ password: 'qualquer-senha' })).json.code, 'reauth_failed');
  assert.equal((await del({ id_token: emulatorToken({ sub: 'uid-outra' }) })).json.code, 'reauth_failed');
  const stale = await del({ id_token: emulatorToken({ sub: 'uid-gina', auth_time: Math.floor(Date.now() / 1000) - 6 * 60 }) });
  assert.deepEqual([stale.status, stale.json.code], [403, 'reauth_required']);
  const ok = await del({ id_token: emulatorToken({ sub: 'uid-gina' }) });
  assert.deepEqual([ok.status, ok.json], [200, { deleted: true, firebase_delete: true }]);
  assert.equal(app.controlDb.prepare('SELECT count(*) FROM praxis_users WHERE id = ?').pluck().get(id), 0);
});

test('conta sem identidade Firebase: firebase_delete false', async (t) => {
  const app = await buildAccountApp(t);
  const a = await app.newPasswordAccount('ana.teste');
  const res = await app.call('DELETE', '/api/auth/account', { cookie: a.cookie, body: { confirm: CONFIRM, password: a.password } });
  assert.deepEqual([res.status, res.json], [200, { deleted: true, firebase_delete: false }]);
});

test('12.4: com o flock do backup preso, A sai na hora, arquivos ficam pendentes e a purga termina depois; o backup seguinte sai sem A', async (t) => {
  const app = await buildAccountApp(t);
  const A = await app.newPasswordAccount('ana.teste');
  const B = await app.newPasswordAccount('bruno.teste');
  seedBackups(app, [A.id, B.id]);
  const lock = await holdBackupLock(app.backupDir);
  let released = false;
  t.after(async () => { if (!released) await lock.release(); });

  const res = await app.call('DELETE', '/api/auth/account', { cookie: A.cookie, body: { confirm: CONFIRM, password: A.password } });
  assert.deepEqual([res.status, res.json], [200, { deleted: true, firebase_delete: false, files_pending: true }]);
  assert.equal((await app.call('POST', '/api/auth/login', { body: { username: 'ana.teste', password: A.password } })).status, 401);
  assert.ok(fs.existsSync(app.userDbs.fileFor(A.id)), 'arquivos esperam a trava');
  assert.deepEqual(app.controlDb.prepare('SELECT id FROM praxis_pending_purges').pluck().all(), [A.id]);
  assert.equal(await processPendingPurges(app.controlDb, app.account.deletionDeps), 0, 'trava ainda presa: nada concluído');

  await lock.release();
  released = true;
  assert.equal(await processPendingPurges(app.controlDb, app.account.deletionDeps), 1);
  assert.equal(fs.existsSync(app.userDbs.fileFor(A.id)), false);
  assert.equal(app.controlDb.prepare('SELECT count(*) FROM praxis_pending_purges').pluck().get(), 0);
  const receipt = app.controlDb.prepare('SELECT * FROM praxis_account_deletions').get();
  assert.equal(receipt.backups_removed, 3);
  assert.ok(receipt.files_removed >= 1);
  assert.ok(!fs.readdirSync(path.join(app.backupDir, 'users')).some((name) => name.includes(A.id)));

  // O backup real (scripts/backup.sh) roda em seguida e não leva A. As três tabelas centrais que ele
  // confere vêm do esquema completo do servidor (finance_transactions sai do initFinanceSchema).
  initFinanceSchema(app.controlDb);
  initFinanceSchema(app.tenant.dbFor(B.id));
  app.tenant.closeAll();
  const run = spawnSync('bash', [path.join(process.cwd(), 'scripts', 'backup.sh')], {
    env: { ...process.env, BACKUP_DIR: app.backupDir, PRAXIS_DB: path.join(app.dir, 'praxis.db'), PRAXIS_DATA_DIR: app.dataDir, RCLONE_REMOTE: '' },
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr);
  const users = fs.readdirSync(path.join(app.backupDir, 'users'));
  assert.ok(users.some((name) => name.startsWith(`praxis-user-${B.id}-`) && !name.includes(STAMP)), 'backup novo de B');
  assert.ok(!users.some((name) => name.includes(A.id)), 'nenhum backup de A');
  const meta = JSON.parse(fs.readFileSync(path.join(app.backupDir, 'last-backup.json'), 'utf8'));
  assert.equal(Object.hasOwn(meta.user_counts, A.id), false);
});

test('12.4: conta apagando recusa pedidos novos com 401; upload lento em voo não recria a pasta de áudio', async (t) => {
  const app = await buildAccountApp(t, { captures: true });
  const A = await app.newPasswordAccount('ana.teste');
  const other = app.cookieFor(A.id);
  const url = new URL(app.base + '/api/captures');
  const boundary = '----praxis-teste';
  const head = `--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="a.webm"\r\nContent-Type: audio/webm\r\n\r\n`;
  const tail = `\r\n--${boundary}--\r\n`;
  const audio = Buffer.alloc(4096, 1);
  const upload = http.request(url, {
    method: 'POST',
    headers: { cookie: A.cookie, 'content-type': `multipart/form-data; boundary=${boundary}`, 'content-length': Buffer.byteLength(head) + audio.length + Buffer.byteLength(tail) },
  });
  t.after(() => upload.destroy());
  const uploadDone = new Promise((resolve) => upload.on('response', (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); }));
  upload.write(head);
  upload.write(audio.subarray(0, 1024));
  await new Promise((resolve) => setTimeout(resolve, 100));

  const deletion = app.call('DELETE', '/api/auth/account', { cookie: A.cookie, body: { confirm: CONFIRM, password: A.password } });
  // A exclusão marca a conta depois da senha (bcrypt) e segura até o prazo do pedido em voo (300 ms no teste).
  for (let i = 0; i < 200 && !app.accountActivity.isDeleting(A.id); i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(app.accountActivity.isDeleting(A.id), true);
  assert.equal(app.accountActivity.inflight(A.id), 2, 'upload e exclusão em voo');
  const during = await app.call('GET', '/api/tasks', { cookie: other });
  const done = await deletion;
  upload.write(audio.subarray(1024));
  upload.end(tail);
  const status = await uploadDone;
  // Asserções só depois de tudo terminar: uma falha não deixa pedido pendurado no servidor.
  assert.equal(during.status, 401, 'pedido novo durante a exclusão');
  assert.equal(done.status, 200, JSON.stringify(done.json));
  assert.ok(status >= 400, 'upload da conta apagada não é aceito: ' + status);
  assert.equal(fs.existsSync(path.join(app.uploadsDir, 'users', A.id)), false, 'pasta de áudio não renasce');
});

test('createAccountActivity: espera os pedidos em voo até o prazo e recusa a conta marcada', async () => {
  const activity = createAccountActivity();
  const res1 = new EventEmitter();
  const res2 = new EventEmitter();
  activity.track('conta', res1);
  activity.track('conta', res2);
  activity.markDeleting('conta');
  assert.equal(activity.isDeleting('conta'), true);
  setTimeout(() => res2.emit('finish'), 50);
  const started = Date.now();
  // res1 é o próprio DELETE: a espera é pelos outros pedidos, pelo objeto (QA r1 Q1).
  assert.equal(await activity.waitIdle('conta', { self: res1, timeoutMs: 2000 }), true);
  assert.ok(Date.now() - started >= 40, 'esperou o pedido em voo');
  assert.equal(await activity.waitIdle('conta', { timeoutMs: 60 }), false, 'prazo vence com 1 em voo');
  // O close do próprio DELETE não conta como fim dos outros.
  const res3 = new EventEmitter();
  activity.track('conta', res3);
  res1.emit('close');
  assert.equal(await activity.waitIdle('conta', { self: res1, timeoutMs: 60 }), false, 'res3 ainda em voo');
  res3.emit('finish');
  assert.equal(await activity.waitIdle('conta', { self: res1, timeoutMs: 60 }), true);
  assert.equal(activity.inflight('conta'), 0);
});

test('guarda no SQL: titular e demo nunca saem, mesmo chamando a exclusão direto', async (t) => {
  const app = await buildAccountApp(t);
  const ownerId = 'f'.repeat(32);
  const demoId = 'e'.repeat(32);
  app.controlDb.prepare("UPDATE praxis_users SET id = ? WHERE id = 'u-owner'").run(ownerId);
  app.controlDb.prepare("UPDATE praxis_users SET id = ? WHERE id = 'u-demo'").run(demoId);
  for (const id of [ownerId, demoId, 'd'.repeat(32)]) {
    assert.equal(deleteAccountRecords(app.controlDb, id), null, id);
  }
  assert.throws(() => deleteAccountRecords(app.controlDb, '../legacy'), /padrão/);
  assert.equal(app.controlDb.prepare('SELECT count(*) FROM praxis_users WHERE id IN (?, ?)').pluck().get(ownerId, demoId), 2);
  assert.equal(app.controlDb.prepare('SELECT count(*) FROM praxis_account_deletions').pluck().get(), 0);
});
