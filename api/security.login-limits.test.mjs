/**
 * M1 (FROZEN 6) e 12.5: login por senha com quatro baldes de falhas em 15 min, conta+cliente 10, conta 100,
 * cliente entre contas 30 e global 600. O global vale só para nome inexistente (chave nome:*, N1 do Argos):
 * conta existente, comum ou titular, nunca é trancada por ele. Aparelho conhecido
 * (cookie praxis_dev, só o hash no banco) só responde ao balde conta+cliente (decisão da A.N.A. sobre a 12.5,
 * QA r1 Q3): cliente entre contas, conta e global não trancam quem já entrou neste aparelho.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import bcrypt from 'bcryptjs';
import { createLoginLimiter } from './lib/loginLimits.js';
import { hashSessionToken } from './praxisAuth.js';
import { buildAccountApp, PASSWORDS } from './test-support/accountApp.mjs';

const WINDOW = 15 * 60 * 1000;

function clock(start = Date.parse('2026-12-14T12:00:00Z')) {
  let current = start;
  return { now: () => current, advance: (ms) => { current += ms; } };
}

test('limitador: conta+cliente 10, conta 100, cliente entre contas 30, global 600, só falhas, janela de 15 min', () => {
  const c = clock();
  const limiter = createLoginLimiter({ now: c.now });
  const fail = (account, client, extra = {}) => limiter.fail({ account, client, ...extra });
  const allowed = (account, client, extra = {}) => limiter.check({ account, client, ...extra }).allowed;

  for (let i = 0; i < 10; i += 1) fail('conta:b', 'x');
  assert.equal(allowed('conta:b', 'x'), false, 'conta+cliente');
  assert.equal(allowed('conta:b', 'y'), true, 'outro cliente segue');
  assert.ok(limiter.check({ account: 'conta:b', client: 'x' }).retryAfterSeconds > 0);

  for (let i = 0; i < 90; i += 1) fail('conta:b', `rot-${i}`);
  assert.equal(allowed('conta:b', 'novo'), false, 'conta: 100 falhas de clientes diferentes');
  assert.equal(allowed('conta:b', 'novo', { knownDevice: true }), true, 'aparelho conhecido pula o balde conta');
  assert.equal(allowed('conta:b', 'x', { knownDevice: true }), false, 'aparelho conhecido mantém conta+cliente');

  for (let i = 0; i < 30; i += 1) fail(`conta:c${i}`, 'z');
  assert.equal(allowed('conta:outra', 'z'), false, 'cliente entre contas');
  assert.equal(allowed('conta:outra', 'z', { knownDevice: true }), true, 'aparelho conhecido pula o balde do cliente (QA r1 Q3)');

  c.advance(WINDOW + 1);
  for (const [account, client] of [['conta:b', 'x'], ['conta:b', 'novo'], ['conta:outra', 'z']]) {
    assert.equal(allowed(account, client), true, 'janela venceu');
  }
});

test('limitador (N1): global 600 conta e recusa só nome inexistente; conta existente, titular e aparelho conhecido ficam fora', () => {
  const limiter = createLoginLimiter({ now: clock().now });
  for (let i = 0; i < 300; i += 1) limiter.fail({ account: 'conta:titular', client: `t-${i}`, owner: true });
  for (let i = 0; i < 300; i += 1) limiter.fail({ account: `conta:${i % 50}`, client: `c-${i}` });
  for (let i = 0; i < 599; i += 1) limiter.fail({ account: `nome:fantasma.${i}`, client: `g-${i}` });
  assert.equal(limiter.check({ account: 'nome:fantasma.novo', client: 'livre' }).allowed, true, 'falhas de contas existentes não entram no global');
  limiter.fail({ account: 'nome:fantasma.final', client: 'g-final' });
  assert.equal(limiter.check({ account: 'nome:fantasma.novo', client: 'livre' }).allowed, false, 'global cheio para nome inexistente');
  assert.equal(limiter.check({ account: 'conta:nova', client: 'livre' }).allowed, true, 'conta existente não usa o global');
  assert.equal(limiter.check({ account: 'conta:titular2', client: 'livre', owner: true }).allowed, true, 'titular não usa o global');
});

async function seedAccounts(app, count) {
  const hash = bcrypt.hashSync('senha-certa-das-contas', 4);
  const insert = app.controlDb.prepare("INSERT INTO praxis_users (id, username, password_hash, display_name, terms_version) VALUES (?, ?, ?, ?, 'x')");
  for (let i = 0; i < count; i += 1) insert.run(`u-lote-${i}`, `lote.${i}`, hash, `Lote ${i}`);
}

const login = (app, body, client, cookie) => app.call('POST', '/api/auth/login', { body, headers: { 'x-forwarded-for': client, ...(cookie ? { cookie } : {}) } });

test('M1 pela rota: 30 erros na conta B pelo cliente X; a senha certa de B pelo cliente Y entra; pelo X fica em 429', async (t) => {
  const app = await buildAccountApp(t);
  for (let i = 0; i < 30; i += 1) {
    const res = await login(app, { username: 'bia', password: 'senha-errada-' + i }, '10.0.0.1');
    assert.equal(res.status, i < 10 ? 401 : 429, 'tentativa ' + i);
  }
  const blocked = await login(app, { username: 'bia', password: PASSWORDS.beta }, '10.0.0.1');
  assert.deepEqual([blocked.status, blocked.json.code], [429, 'rate_limited']);
  assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  assert.equal((await login(app, { username: 'bia', password: PASSWORDS.beta }, '10.0.0.2')).status, 200);
});

test('M1 pela rota: 31 erros em contas diferentes pelo mesmo cliente dão 429', async (t) => {
  const app = await buildAccountApp(t);
  await seedAccounts(app, 31);
  for (let i = 0; i < 30; i += 1) assert.equal((await login(app, { username: `lote.${i}`, password: 'errada-xx-' + i }, '10.9.9.9')).status, 401);
  const res = await login(app, { username: 'lote.30', password: 'errada-final' }, '10.9.9.9');
  assert.deepEqual([res.status, res.json.code], [429, 'rate_limited']);
  assert.equal((await login(app, { username: 'lote.30', password: 'senha-certa-das-contas' }, '10.9.9.10')).status, 200, 'outro cliente entra');
});

test('N1 repro 2: 600 falhas em nomes aleatórios; a conta comum B com a senha certa, cliente novo e sem praxis_dev entra', async (t) => {
  const app = await buildAccountApp(t);
  for (let i = 0; i < 600; i += 1) {
    const res = await login(app, { username: `fantasma.${i}.${Math.random().toString(36).slice(2, 8)}`, password: 'errada-' + i }, `172.16.${Math.floor(i / 250)}.${i % 250}`);
    assert.equal(res.status, 401, 'falha ' + i);
  }
  const common = await login(app, { username: 'bia', password: PASSWORDS.beta }, '192.168.1.1');
  assert.equal(common.status, 200, JSON.stringify(common.json));
  const owner = await login(app, { password: PASSWORDS.owner }, '192.168.1.2');
  assert.equal(owner.status, 200, 'o titular não entra no balde global');
  const ghost = await login(app, { username: 'fantasma.seguinte', password: 'errada' }, '192.168.1.3');
  // N3: o global segue barrando o nome inexistente, mas responde como senha errada (401), não 429.
  assert.deepEqual([ghost.status, ghost.json], [401, { error: 'Invalid password' }], 'nome inexistente: 401 igual a senha errada');
});

test('limitador (N3): globalOnly só quando o global é o único balde que recusa', () => {
  const limiter = createLoginLimiter({ now: clock().now, globalMax: 2 });
  limiter.fail({ account: 'nome:a', client: 'g1' });
  limiter.fail({ account: 'nome:b', client: 'g2' });
  assert.deepEqual(
    { ...limiter.check({ account: 'nome:c', client: 'livre' }), retryAfterSeconds: 0 },
    { allowed: false, retryAfterSeconds: 0, globalOnly: true },
  );
  for (let i = 0; i < 30; i += 1) limiter.fail({ account: `conta:${i}`, client: 'cheio' });
  assert.equal(limiter.check({ account: 'nome:c', client: 'cheio' }).globalOnly, false, 'balde do cliente também recusou: segue 429');
  assert.equal(limiter.check({ account: 'conta:x', client: 'livre' }).allowed, true);
});

test('N3 (Argos): com o global cheio, conta existente com senha errada e nome inexistente dão mesmo status, corpo e tempo (< 100 ms)', async (t) => {
  const app = await buildAccountApp(t, { routeOptions: { auth: { loginLimiter: createLoginLimiter({ globalMax: 3 }) } } });
  // Conta real usa bcrypt custo 12 (praxisAuth e invites); a de teste também, para comparar tempo de verdade.
  app.controlDb.prepare("INSERT INTO praxis_users (id, username, password_hash, display_name, terms_version) VALUES ('u-doze', 'doze', ?, 'Doze', 'x')")
    .run(bcrypt.hashSync('senha-certa-doze', 12));
  for (let i = 0; i < 3; i += 1) {
    assert.equal((await login(app, { username: `fantasma.${i}`, password: 'errada' }, `172.20.0.${i}`)).status, 401);
  }
  const timed = async (body, client) => {
    const started = process.hrtime.bigint();
    const res = await login(app, body, client);
    return { status: res.status, json: res.json, retry: res.headers.get('retry-after'), ms: Number(process.hrtime.bigint() - started) / 1e6 };
  };
  await timed({ username: 'fantasma.aquece', password: 'errada' }, '172.21.0.1'); // mede o bcrypt uma vez
  const samples = [];
  for (let i = 0; i < 4; i += 1) {
    const existing = await timed({ username: 'doze', password: 'errada-' + i }, `172.22.0.${i}`);
    const ghost = await timed({ username: `fantasma.novo.${i}`, password: 'errada-' + i }, `172.23.0.${i}`);
    assert.deepEqual([ghost.status, ghost.json, ghost.retry], [existing.status, existing.json, existing.retry], 'mesmo status, corpo e sem Retry-After');
    assert.equal(ghost.status, 401);
    samples.push(Math.abs(existing.ms - ghost.ms));
  }
  samples.sort((a, b) => a - b);
  const median = (samples[1] + samples[2]) / 2;
  assert.ok(median < 100, `diferença mediana de tempo ${median.toFixed(1)} ms (amostras ${samples.map((v) => v.toFixed(0)).join(', ')})`);
  // A espera não conta como falha nova: a senha certa da conta existente segue entrando.
  assert.equal((await login(app, { username: 'doze', password: 'senha-certa-doze' }, '172.24.0.1')).status, 200);
});

test('N1: falhas em contas existentes por clientes rotativos não enchem o global', async (t) => {
  const app = await buildAccountApp(t);
  await seedAccounts(app, 20);
  for (let i = 0; i < 600; i += 1) {
    const res = await login(app, { username: `lote.${i % 20}`, password: 'errada-' + i }, `172.17.${Math.floor(i / 250)}.${i % 250}`);
    assert.equal(res.status, 401, 'falha ' + i);
  }
  assert.equal((await login(app, { username: 'fantasma.livre', password: 'errada' }, '192.168.2.1')).status, 401, 'global vazio');
  assert.equal((await login(app, { username: 'bia', password: PASSWORDS.beta }, '192.168.2.2')).status, 200);
});

test('12.5: com 100 erros na conta do titular e XFF rotativo, sem praxis_dev 429 e com praxis_dev 200', async (t) => {
  const app = await buildAccountApp(t);
  const first = await login(app, { password: PASSWORDS.owner }, '10.1.1.1');
  assert.equal(first.status, 200);
  const cookies = first.headers.getSetCookie();
  const device = cookies.find((value) => value.startsWith('praxis_dev='));
  assert.ok(device, 'login certo grava praxis_dev');
  assert.match(device, /HttpOnly/);
  assert.match(device, /SameSite=Lax/);
  assert.match(device, /Path=\/api\/auth/);
  assert.match(device, new RegExp(`Max-Age=${180 * 24 * 60 * 60}`));
  assert.ok(cookies.some((value) => value.startsWith('praxis_sid=')), 'a sessão continua no mesmo pedido');
  const deviceCookie = device.split(';')[0];
  const token = decodeURIComponent(deviceCookie.slice('praxis_dev='.length));
  const rows = app.controlDb.prepare('SELECT * FROM praxis_devices').all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].user_id, 'u-owner');
  assert.equal(rows[0].token_hash, hashSessionToken(token));
  assert.ok(!JSON.stringify(rows).includes(token), 'o banco guarda só o hash');
  assert.ok(Date.parse(rows[0].expires_at) - Date.now() > 179 * 24 * 3600e3);

  for (let i = 0; i < 100; i += 1) {
    assert.equal((await login(app, { password: 'senha-errada-' + i }, `10.2.${Math.floor(i / 50)}.${i % 50}`)).status, 401, 'falha ' + i);
  }
  const without = await login(app, { password: PASSWORDS.owner }, '10.3.0.1');
  assert.deepEqual([without.status, without.json.code], [429, 'rate_limited']);
  const withDevice = await login(app, { password: PASSWORDS.owner }, '10.3.0.2', deviceCookie);
  assert.equal(withDevice.status, 200);
  assert.equal(withDevice.headers.getSetCookie().some((value) => value.startsWith('praxis_dev=')), false, 'aparelho já conhecido não ganha outro');
  assert.equal(app.controlDb.prepare('SELECT count(*) FROM praxis_devices').pluck().get(), 1);

  // Cookie de aparelho de outra conta, inventado ou vencido não pula nada.
  const bia = await login(app, { username: 'bia', password: PASSWORDS.beta }, '10.4.0.1');
  const biaDevice = bia.headers.getSetCookie().find((value) => value.startsWith('praxis_dev=')).split(';')[0];
  assert.equal((await login(app, { password: PASSWORDS.owner }, '10.3.0.3', biaDevice)).status, 429);
  assert.equal((await login(app, { password: PASSWORDS.owner }, '10.3.0.4', 'praxis_dev=inventado')).status, 429);
  app.controlDb.prepare("UPDATE praxis_devices SET expires_at = '2000-01-01T00:00:00.000Z' WHERE user_id = 'u-owner'").run();
  assert.equal((await login(app, { password: PASSWORDS.owner }, '10.3.0.5', deviceCookie)).status, 429);
});

test('QA r1 Q3: 30 erros em contas alheias pelo mesmo cliente não trancam o titular com praxis_dev', async (t) => {
  const app = await buildAccountApp(t);
  const client = '203.0.113.50'; // mesmo NAT, ou XFF forjado com o IP do João enquanto a B4 está desligada
  const first = await login(app, { password: PASSWORDS.owner }, client);
  assert.equal(first.status, 200);
  const device = first.headers.getSetCookie().find((value) => value.startsWith('praxis_dev=')).split(';')[0];
  for (let i = 0; i < 30; i += 1) {
    const res = await login(app, { username: `ficticio.${i}`, password: 'qualquer' }, client);
    assert.equal(res.status, 401);
  }
  assert.equal((await login(app, { password: PASSWORDS.owner }, client)).status, 429, 'sem praxis_dev o balde cliente vale');
  const withDevice = await login(app, { password: PASSWORDS.owner }, client, device);
  assert.equal(withDevice.status, 200, JSON.stringify(withDevice.json));
  // Conta+cliente (10) continua valendo mesmo com o aparelho.
  for (let i = 0; i < 10; i += 1) assert.equal((await login(app, { password: 'errada' }, client, device)).status, 401);
  assert.equal((await login(app, { password: PASSWORDS.owner }, client, device)).status, 429);
});

test('12.5: login errado não grava aparelho; exclusão da conta apaga os aparelhos dela', async (t) => {
  const app = await buildAccountApp(t);
  const a = await app.newPasswordAccount('ana.teste');
  assert.equal((await login(app, { username: 'ana.teste', password: 'errada-errada' }, '10.5.0.1')).headers.getSetCookie().length, 0);
  assert.equal(app.controlDb.prepare('SELECT count(*) FROM praxis_devices').pluck().get(), 0);
  const ok = await login(app, { username: 'ana.teste', password: a.password }, '10.5.0.1');
  assert.equal(ok.status, 200);
  assert.equal(app.controlDb.prepare('SELECT count(*) FROM praxis_devices WHERE user_id = ?').pluck().get(a.id), 1);
  const del = await app.call('DELETE', '/api/auth/account', { cookie: ok.cookie, body: { confirm: 'EXCLUIR', password: a.password } });
  assert.equal(del.status, 200);
  assert.equal(app.controlDb.prepare('SELECT count(*) FROM praxis_devices WHERE user_id = ?').pluck().get(a.id), 0);
});
