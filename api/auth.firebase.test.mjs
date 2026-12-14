/**
 * Identidade Firebase (FROZEN 4, 5.2, 12.1, 12.7 e 12.11).
 * Parte 1: verificação do ID token com par de chaves gerado no teste e JWKS falso (nada de rede).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import {
  createFirebaseTokenVerifier,
  FirebaseTokenError,
  publicFirebaseConfig,
  resolveFirebaseConfig,
} from './lib/firebaseToken.js';
import { TERMS_VERSION } from './lib/legal.js';
import { buildAccountApp, EMULATOR_CONFIG, emulatorToken, OFF_CONFIG, PASSWORDS } from './test-support/accountApp.mjs';
import { startSandboxApi } from './test-support/sandboxApi.mjs';

const PROJECT = 'praxis-teste-real';
const NOW_MS = Date.UTC(2026, 11, 14, 12, 0, 0);
const NOW = Math.floor(NOW_MS / 1000);

const keys = await generateKeyPair('RS256', { extractable: true });
const otherKeys = await generateKeyPair('RS256', { extractable: true });
const publicJwk = { ...(await exportJWK(keys.publicKey)), kid: 'chave-boa', alg: 'RS256', use: 'sig' };

function claims(overrides = {}) {
  return {
    iss: `https://securetoken.google.com/${PROJECT}`,
    aud: PROJECT,
    sub: 'uid-google-0001',
    iat: NOW - 30,
    exp: NOW + 3600,
    auth_time: NOW - 30,
    email: 'maria@example.com',
    email_verified: true,
    firebase: { sign_in_provider: 'google.com', identities: {} },
    ...overrides,
  };
}

async function sign(payload = claims(), { key = keys.privateKey, kid = 'chave-boa', alg = 'RS256' } = {}) {
  return new SignJWT(payload).setProtectedHeader({ alg, kid, typ: 'JWT' }).sign(key);
}

function unsigned(payload = claims(), header = { alg: 'none', typ: 'JWT' }) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part(header)}.${part(payload)}.`;
}

function verifier({ mode = 'google', projectId = PROJECT, fetchKeys, now = () => NOW_MS } = {}) {
  const calls = { count: 0 };
  const fetcher = fetchKeys ?? (async () => { calls.count += 1; return { keys: [publicJwk], maxAgeSeconds: 3600 }; });
  const config = { mode, projectId, apiKey: 'chave-web', authDomain: `${projectId}.firebaseapp.com`, emulatorHost: mode === 'emulator' ? '127.0.0.1:9099' : null };
  return { calls, verify: createFirebaseTokenVerifier({ config, fetchKeys: fetcher, now }).verify };
}

async function refused(promise, status, code) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof FirebaseTokenError, String(error));
    assert.equal(error.status, status);
    assert.equal(error.code, code);
    return true;
  });
}

test('token RS256 válido devolve uid, provedor, e-mail e horário de login', async () => {
  const { verify } = verifier();
  const result = await verify(await sign());
  assert.equal(result.sub, 'uid-google-0001');
  assert.equal(result.signInProvider, 'google.com');
  assert.equal(result.email, 'maria@example.com');
  assert.equal(result.authTime, NOW - 30);
});

test('assinatura forjada, kid desconhecido e alg none fora do emulador: 401 invalid_token', async () => {
  const { verify } = verifier();
  await refused(verify(await sign(claims(), { key: otherKeys.privateKey })), 401, 'invalid_token');
  await refused(verify(await sign(claims(), { kid: 'kid-que-nao-existe' })), 401, 'invalid_token');
  await refused(verify(unsigned()), 401, 'invalid_token');
  await refused(verify(unsigned(claims(), { alg: 'none', kid: 'chave-boa' })), 401, 'invalid_token');
  for (const junk of ['', 'abc', 'a.b.c', null, 42, 'x'.repeat(10_000)]) await refused(verify(junk), 401, 'invalid_token');
});

test('HS256 assinado com a chave pública como segredo é recusado (algoritmo fixo em RS256)', async () => {
  const { verify } = verifier();
  const secret = new TextEncoder().encode(JSON.stringify(publicJwk));
  const forged = await new SignJWT(claims()).setProtectedHeader({ alg: 'HS256', kid: 'chave-boa' }).sign(secret);
  await refused(verify(forged), 401, 'invalid_token');
});

test('claims errados são recusados com invalid_token', async () => {
  const { verify } = verifier();
  const cases = {
    'aud errado': { aud: 'outro-projeto' },
    'iss errado': { iss: 'https://securetoken.google.com/outro-projeto' },
    vencido: { exp: NOW - 1 },
    'iat no futuro': { iat: NOW + 120 },
    'auth_time no futuro': { auth_time: NOW + 120 },
    'sub vazio': { sub: '' },
    'sub longo': { sub: 'u'.repeat(129) },
    'sub não texto': { sub: 1234 },
  };
  for (const [label, override] of Object.entries(cases)) {
    await refused(verify(await sign(claims(override))), 401, 'invalid_token').catch((error) => {
      throw new Error(label + ': ' + error.message);
    });
  }
  // Folga de 60 s para relógio adiantado do cliente.
  assert.equal((await verify(await sign(claims({ iat: NOW + 50, auth_time: NOW + 50 })))).sub, 'uid-google-0001');
});

test('e-mail não verificado dá 403 email_unverified; provedor fora de google.com e password dá 403 provider_not_allowed', async () => {
  const { verify } = verifier();
  await refused(verify(await sign(claims({ email_verified: false }))), 403, 'email_unverified');
  const { email_verified: _drop, ...withoutFlag } = claims();
  await refused(verify(await sign(withoutFlag)), 403, 'email_unverified');
  await refused(verify(await sign(claims({ email_verified: 'true' }))), 403, 'email_unverified');
  await refused(verify(await sign(claims({ firebase: { sign_in_provider: 'anonymous' } }))), 403, 'provider_not_allowed');
  await refused(verify(await sign(claims({ firebase: { sign_in_provider: 'phone' } }))), 403, 'provider_not_allowed');
  const password = await verify(await sign(claims({ firebase: { sign_in_provider: 'password' } })));
  assert.equal(password.signInProvider, 'password');
});

test('as chaves ficam em cache pelo max-age e são buscadas de novo quando vencem', async () => {
  let clock = NOW_MS;
  const { verify, calls } = verifier({ now: () => clock });
  const token = await sign();
  await verify(token);
  await verify(token);
  assert.equal(calls.count, 1);
  clock += 3601 * 1000;
  await refused(verify(token), 401, 'invalid_token'); // o token venceu junto, mas a busca acontece
  assert.equal(calls.count, 2);
});

test('50 kids aleatórios em 1 s geram no máximo 1 busca no JWKS', async () => {
  let clock = NOW_MS;
  const { verify, calls } = verifier({ now: () => clock });
  const attempts = [];
  for (let i = 0; i < 50; i += 1) {
    clock = NOW_MS + i * 20;
    attempts.push(refused(verify(await sign(claims(), { kid: 'aleatorio-' + i })), 401, 'invalid_token'));
  }
  await Promise.all(attempts);
  assert.ok(calls.count <= 1, `buscas: ${calls.count}`);
  clock = NOW_MS + 31_000;
  await refused(verify(await sign(claims(), { kid: 'mais-um' })), 401, 'invalid_token');
  assert.ok(calls.count <= 2, `buscas depois de 30 s: ${calls.count}`);
});

test('falha ao buscar as chaves dá 503 firebase_unavailable e nunca aceita o token', async () => {
  const { verify } = verifier({ fetchKeys: async () => { throw new Error('sem rede'); } });
  await refused(verify(await sign()), 503, 'firebase_unavailable');
});

test('emulador: token sem assinatura passa pelos mesmos claims; assinado ou com claims errados é recusado', async () => {
  const project = 'demo-praxis-auth';
  const { verify, calls } = verifier({ mode: 'emulator', projectId: project });
  const emulatorClaims = (o = {}) => claims({ iss: `https://securetoken.google.com/${project}`, aud: project, ...o });
  assert.equal((await verify(unsigned(emulatorClaims()))).sub, 'uid-google-0001');
  await refused(verify(unsigned(emulatorClaims({ aud: 'outro' }))), 401, 'invalid_token');
  await refused(verify(unsigned(emulatorClaims({ exp: NOW - 1 }))), 401, 'invalid_token');
  await refused(verify(unsigned(emulatorClaims({ email_verified: false }))), 403, 'email_unverified');
  await refused(verify(unsigned(emulatorClaims(), { alg: 'HS256', typ: 'JWT' })), 401, 'invalid_token');
  assert.equal(calls.count, 0, 'o emulador nunca busca chaves do Google');
});

test('config: sem projeto, projeto inválido ou emulador fora das guardas desliga o Firebase', () => {
  const quiet = { error() {} };
  const base = { PRAXIS_ENV_ONLY: '1' };
  assert.equal(resolveFirebaseConfig({ ...base }, { log: quiet }).mode, 'off');
  assert.equal(resolveFirebaseConfig({ ...base, PRAXIS_FIREBASE_PROJECT_ID: 'Projeto Errado!' }, { log: quiet }).mode, 'off');

  const google = resolveFirebaseConfig({ PRAXIS_FIREBASE_PROJECT_ID: 'praxis-real-01', PRAXIS_FIREBASE_API_KEY: 'chave-web' }, { log: quiet });
  assert.equal(google.mode, 'google');
  assert.deepEqual(publicFirebaseConfig(google), { apiKey: 'chave-web', authDomain: 'praxis-real-01.firebaseapp.com', projectId: 'praxis-real-01' });

  const emulatorEnv = { ...base, PRAXIS_FIREBASE_PROJECT_ID: 'demo-praxis-auth', PRAXIS_FIREBASE_API_KEY: 'fake-api-key', PRAXIS_FIREBASE_AUTH_EMULATOR: '127.0.0.1:9099' };
  const emulator = resolveFirebaseConfig(emulatorEnv, { log: quiet });
  assert.equal(emulator.mode, 'emulator');
  assert.deepEqual(publicFirebaseConfig(emulator), {
    apiKey: 'fake-api-key', authDomain: 'demo-praxis-auth.firebaseapp.com', projectId: 'demo-praxis-auth', emulatorHost: '127.0.0.1:9099',
  });
  assert.equal(resolveFirebaseConfig({ ...emulatorEnv, PRAXIS_FIREBASE_AUTH_EMULATOR: 'localhost:9099' }, { log: quiet }).mode, 'emulator');

  const errors = [];
  const log = { error: (...args) => errors.push(args.join(' ')) };
  const off = (env) => resolveFirebaseConfig(env, { log });
  for (const host of ['127.0.0.1.x:9099', 'localhost.x:9099', '10.0.0.5:9099', '127.0.0.1', 'http://127.0.0.1:9099', '127.0.0.1:9099/x', ' 127.0.0.1:9099']) {
    const result = off({ ...emulatorEnv, PRAXIS_FIREBASE_AUTH_EMULATOR: host });
    assert.equal(result.mode, 'off', host);
    assert.equal(publicFirebaseConfig(result), null, host);
  }
  assert.equal(off({ ...emulatorEnv, PRAXIS_FIREBASE_PROJECT_ID: 'praxis-real-01' }).mode, 'off', 'projeto sem demo-');
  const { PRAXIS_ENV_ONLY: _e, ...withoutEnvOnly } = emulatorEnv;
  assert.equal(off(withoutEnvOnly).mode, 'off', 'sem PRAXIS_ENV_ONLY nem NODE_TEST_CONTEXT');
  assert.equal(off({ ...withoutEnvOnly, NODE_TEST_CONTEXT: 'child-v8' }).mode, 'emulator');
  assert.ok(errors.length >= 9, 'cada recusa do emulador vira log de erro');
});

// ---------------------------------------------------------------------------------------------
// Parte 2: POST /api/auth/firebase e /api/auth/config (5.1, 5.2, 12.11), app com a ordem do server.js.
// ---------------------------------------------------------------------------------------------

const ACCEPT = { version: TERMS_VERSION };

test('config: Firebase desligado dá firebase null e o login Firebase responde 503 firebase_disabled', async (t) => {
  const app = await buildAccountApp(t, { firebase: OFF_CONFIG });
  const config = await app.call('GET', '/api/auth/config');
  assert.equal(config.json.firebase, null);
  assert.equal(config.json.signupMode, 'invite');
  assert.equal(config.json.termsVersion, TERMS_VERSION);
  const login = await app.call('POST', '/api/auth/firebase', { body: { id_token: emulatorToken() } });
  assert.equal(login.status, 503);
  assert.equal(login.json.code, 'firebase_disabled');
});

test('config: modo emulador repassa apiKey, authDomain, projectId e emulatorHost', async (t) => {
  const app = await buildAccountApp(t);
  const config = await app.call('GET', '/api/auth/config');
  assert.deepEqual(config.json.firebase, {
    apiKey: 'fake-api-key', authDomain: 'demo-praxis-auth.firebaseapp.com', projectId: 'demo-praxis-auth', emulatorHost: '127.0.0.1:9099',
  });
});

test('token inválido dá 401 invalid_token; e-mail não verificado 403; identidade desconhecida sem convite 404', async (t) => {
  const app = await buildAccountApp(t);
  const bad = await app.call('POST', '/api/auth/firebase', { body: { id_token: 'nao-e-token' } });
  assert.deepEqual([bad.status, bad.json.code], [401, 'invalid_token']);
  const unverified = await app.call('POST', '/api/auth/firebase', { body: { id_token: emulatorToken({ email_verified: false }) } });
  assert.deepEqual([unverified.status, unverified.json.code], [403, 'email_unverified']);
  const unknown = await app.call('POST', '/api/auth/firebase', { body: { id_token: emulatorToken() } });
  assert.deepEqual([unknown.status, unknown.json.code], [404, 'identity_not_linked']);
  assert.equal(app.controlDb.prepare('SELECT count(*) FROM praxis_users').pluck().get(), 3);
});

test('convite sem aceite dos termos dá 400 terms_required e o convite continua aberto', async (t) => {
  const app = await buildAccountApp(t);
  const invite = await app.newInvite();
  for (const accept of [undefined, { version: 'versao-velha' }, true]) {
    const res = await app.call('POST', '/api/auth/firebase', { body: { id_token: emulatorToken(), invite_token: invite, accept_terms: accept } });
    assert.deepEqual([res.status, res.json.code], [400, 'terms_required']);
  }
  assert.equal((await app.call('GET', `/api/auth/invite/${invite}`)).status, 200);
});

test('convite com termos cria conta sem senha, identidade mascarada e sessão; o login seguinte não precisa de convite', async (t) => {
  const app = await buildAccountApp(t);
  const invite = await app.newInvite('Maria Teste');
  const created = await app.call('POST', '/api/auth/firebase', { body: { id_token: emulatorToken(), invite_token: invite, accept_terms: ACCEPT } });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  assert.equal(created.json.auth, 'session');
  assert.match(created.json.user.username, /^conta-[0-9a-f]{8,}$/);
  assert.equal(created.json.user.display_name, 'Maria Teste');
  assert.equal(created.json.user.onboarding.status, 'pending');
  assert.equal(created.json.terms.accepted_version, TERMS_VERSION);
  assert.equal(created.json.terms.needs_acceptance, false);
  assert.match(created.cookie, /^praxis_sid=/);

  const id = created.json.user.id;
  const row = app.controlDb.prepare('SELECT password_login, terms_version, legacy_owner, is_demo FROM praxis_users WHERE id = ?').get(id);
  assert.deepEqual(row, { password_login: 0, terms_version: TERMS_VERSION, legacy_owner: 0, is_demo: 0 });
  const identity = app.controlDb.prepare('SELECT provider, subject, email_hint, email_verified, sign_in_provider FROM praxis_identities WHERE user_id = ?').get(id);
  assert.deepEqual(identity, { provider: 'firebase', subject: 'uid-teste-0001', email_hint: 'm***@example.com', email_verified: 1, sign_in_provider: 'google.com' });
  for (const table of ['praxis_users', 'praxis_identities', 'praxis_invites', 'praxis_sessions']) {
    const dump = JSON.stringify(app.controlDb.prepare(`SELECT * FROM ${table}`).all());
    assert.ok(!dump.includes('maria.teste@example.com'), `e-mail inteiro gravado em ${table}`);
  }
  assert.equal((await app.call('GET', `/api/auth/invite/${invite}`)).status, 404, 'convite gasto');
  assert.ok(fs.existsSync(app.userDbs.fileFor(id)), 'banco da conta provisionado');
  assert.equal((await app.call('GET', '/api/tasks', { cookie: created.cookie })).json.owner, id);

  const again = await app.call('POST', '/api/auth/firebase', { body: { id_token: emulatorToken() } });
  assert.equal(again.status, 200);
  assert.equal(again.json.user.id, id);
  assert.equal(again.json.terms.needs_acceptance, false);
  assert.ok(app.controlDb.prepare('SELECT last_login_at FROM praxis_identities WHERE user_id = ?').pluck().get(id));
});

test('conta criada pelo Firebase não entra por usuário e senha (mesma resposta de senha errada)', async (t) => {
  const app = await buildAccountApp(t);
  const created = await app.call('POST', '/api/auth/firebase', { body: { id_token: emulatorToken(), invite_token: await app.newInvite(), accept_terms: ACCEPT } });
  const username = created.json.user.username;
  const viaPassword = await app.call('POST', '/api/auth/login', { body: { username, password: 'qualquer-senha-longa' } });
  const wrong = await app.call('POST', '/api/auth/login', { body: { username: 'bia', password: 'senha-errada-longa' } });
  assert.deepEqual([viaPassword.status, viaPassword.json], [wrong.status, wrong.json]);
  assert.equal(viaPassword.status, 401);

  // A trava é password_login, não só o hash aleatório: mesmo com a senha certa gravada, 0 recusa igual.
  app.controlDb.prepare("UPDATE praxis_users SET password_login = 0 WHERE id = 'u-beta'").run();
  const rightButOff = await app.call('POST', '/api/auth/login', { body: { username: 'bia', password: PASSWORDS.beta } });
  assert.deepEqual([rightButOff.status, rightButOff.json], [wrong.status, wrong.json]);
  assert.equal(rightButOff.cookie, '', 'nenhuma sessão aberta');
});

test('identidade já ligada + invite_token = login normal e o convite fica intacto (12.11)', async (t) => {
  const app = await buildAccountApp(t);
  await app.call('POST', '/api/auth/firebase', { body: { id_token: emulatorToken(), invite_token: await app.newInvite(), accept_terms: ACCEPT } });
  const second = await app.newInvite('Outra pessoa');
  const res = await app.call('POST', '/api/auth/firebase', { body: { id_token: emulatorToken(), invite_token: second, accept_terms: ACCEPT } });
  assert.equal(res.status, 200);
  assert.equal((await app.call('GET', `/api/auth/invite/${second}`)).status, 200);
});

test('mesmo uid com dois convites em paralelo cria 1 conta e gasta 1 convite; o outro recebe 409 identity_in_use', async (t) => {
  const app = await buildAccountApp(t);
  const [a, b] = [await app.newInvite('A'), await app.newInvite('B')];
  const results = await Promise.all([a, b].map((invite) => app.call('POST', '/api/auth/firebase', {
    body: { id_token: emulatorToken({ sub: 'uid-paralelo' }), invite_token: invite, accept_terms: ACCEPT },
  })));
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  assert.equal(results.find((r) => r.status === 409).json.code, 'identity_in_use');
  assert.equal(app.controlDb.prepare("SELECT count(*) FROM praxis_users WHERE username LIKE 'conta-%'").pluck().get(), 1);
  assert.equal(app.controlDb.prepare('SELECT count(*) FROM praxis_invites WHERE used_at IS NOT NULL').pluck().get(), 1);
});

test('convite inválido, gasto ou revogado responde como o aceite por senha; signup closed dá 403', async (t) => {
  const app = await buildAccountApp(t);
  const garbage = await app.call('POST', '/api/auth/firebase', { body: { id_token: emulatorToken(), invite_token: 'convite-falso', accept_terms: ACCEPT } });
  const viaPassword = await app.call('POST', '/api/auth/invite/convite-falso/accept', { body: { display_name: 'X', username: 'xxx', password: 'senha-longa-xx', accept_terms: ACCEPT } });
  assert.deepEqual([garbage.status, garbage.json], [viaPassword.status, viaPassword.json]);
  assert.equal(garbage.json.code, 'invite_invalid');

  const previous = process.env.PRAXIS_SIGNUP_MODE;
  process.env.PRAXIS_SIGNUP_MODE = 'closed';
  t.after(() => { if (previous === undefined) delete process.env.PRAXIS_SIGNUP_MODE; else process.env.PRAXIS_SIGNUP_MODE = previous; });
  const invite = await app.newInvite();
  const closed = await app.call('POST', '/api/auth/firebase', { body: { id_token: emulatorToken({ sub: 'uid-fechado' }), invite_token: invite, accept_terms: ACCEPT } });
  assert.deepEqual([closed.status, closed.json.code], [403, 'signup_closed']);
  const closedPassword = await app.call('POST', `/api/auth/invite/${invite}/accept`, { body: { display_name: 'X', username: 'xxx', password: 'senha-longa-xx', accept_terms: ACCEPT } });
  assert.deepEqual([closedPassword.status, closedPassword.json.code], [403, 'signup_closed']);
  assert.equal((await app.call('GET', '/api/auth/config')).json.signupMode, 'closed');
  assert.equal((await app.call('GET', `/api/auth/invite/${invite}`)).status, 200, 'convite segue aberto');
});

test('identidade ligada a conta demo ou inconsistente dá 403 account_unavailable', async (t) => {
  const app = await buildAccountApp(t);
  const link = app.controlDb.prepare(`INSERT INTO praxis_identities (id, provider, subject, user_id, email_verified, created_at)
    VALUES (?, 'firebase', ?, ?, 1, ?)`);
  link.run('i-demo', 'uid-demo', 'u-demo', new Date().toISOString());
  const demo = await app.call('POST', '/api/auth/firebase', { body: { id_token: emulatorToken({ sub: 'uid-demo' }) } });
  assert.deepEqual([demo.status, demo.json.code], [403, 'account_unavailable']);
  app.controlDb.prepare("UPDATE praxis_users SET is_demo = 1 WHERE id = 'u-owner'").run();
  link.run('i-owner', 'uid-dono', 'u-owner', new Date().toISOString());
  const flags = await app.call('POST', '/api/auth/firebase', { body: { id_token: emulatorToken({ sub: 'uid-dono' }) } });
  assert.deepEqual([flags.status, flags.json.code], [403, 'account_unavailable']);
});

test('limites 5.2 (N1): 10 por uid para token válido; cliente 30 e global 600 contam e recusam só token inválido', async (t) => {
  const app = await buildAccountApp(t);
  const send = (idToken, ip) => app.call('POST', '/api/auth/firebase', { body: { id_token: idToken }, headers: { 'x-forwarded-for': ip } });
  for (let i = 0; i < 10; i += 1) assert.equal((await send(emulatorToken({ sub: 'uid-limite' }), `10.0.0.${i}`)).status, 404);
  const perSub = await send(emulatorToken({ sub: 'uid-limite' }), '10.0.1.1');
  assert.deepEqual([perSub.status, perSub.json.code], [429, 'rate_limited']);
  assert.ok(Number(perSub.headers.get('retry-after')) > 0);

  for (let i = 0; i < 30; i += 1) assert.equal((await send('lixo-' + i, '10.9.9.9')).status, 401);
  const perClient = await send('lixo-extra', '10.9.9.9');
  assert.deepEqual([perClient.status, perClient.json.code], [429, 'rate_limited']);
  assert.ok(Number(perClient.headers.get('retry-after')) > 0);
  assert.equal((await send(emulatorToken({ sub: 'uid-cliente-cheio' }), '10.9.9.9')).status, 404, 'token válido não é recusado pelo balde do cliente');

  let i = 0;
  while (i < 600) {
    const res = await send('lixo-global-' + i, `172.16.${Math.floor(i / 250)}.${i % 250}`);
    if (res.status === 429) break;
    i += 1;
  }
  const global = await send('lixo-final', '192.168.50.50');
  assert.deepEqual([global.status, global.json.code], [429, 'rate_limited']);
  assert.equal((await send(emulatorToken({ sub: 'uid-global-cheio' }), '192.168.50.51')).status, 404, 'token válido não é recusado pelo global');
});

/** Conta comum (bia) com identidade Google ligada pela rota real. */
async function linkBia(app, sub = 'uid-bia-ligada') {
  const linked = await app.call('POST', '/api/auth/identities/firebase', {
    cookie: app.cookieFor('u-beta'), body: { password: PASSWORDS.beta, id_token: emulatorToken({ sub }) },
  });
  assert.equal(linked.status, 201, JSON.stringify(linked.json));
  return sub;
}

test('N1 repro 1: 620 tokens lixo com X-Vercel-Forwarded-For rotativo não trancam o login Google válido de cliente novo', async (t) => {
  const app = await buildAccountApp(t);
  const sub = await linkBia(app);
  const send = (idToken, ip) => app.call('POST', '/api/auth/firebase', { body: { id_token: idToken }, headers: { 'x-vercel-forwarded-for': ip } });
  const statuses = [];
  for (let i = 0; i < 620; i += 1) statuses.push((await send('lixo', `198.18.${i >> 8}.${i & 255}`)).status);
  assert.deepEqual([...new Set(statuses.slice(0, 600))], [401]);
  assert.deepEqual([...new Set(statuses.slice(600))], [429], 'global cheio de lixo');
  const valid = await send(emulatorToken({ sub }), '203.0.113.77');
  assert.equal(valid.status, 200, JSON.stringify(valid.json));
  assert.equal(valid.json.user.id, 'u-beta');
  assert.equal((await send('lixo', '203.0.113.78')).status, 429, 'lixo seguinte segue recusado');
});

test('N1 repro 1b: 20 clientes × 30 lixos; o token válido ligado entra', async (t) => {
  const app = await buildAccountApp(t);
  const sub = await linkBia(app);
  const send = (idToken, ip) => app.call('POST', '/api/auth/firebase', { body: { id_token: idToken }, headers: { 'x-forwarded-for': ip } });
  for (let c = 0; c < 20; c += 1) {
    for (let i = 0; i < 30; i += 1) assert.equal((await send('lixo', `10.20.0.${c}`)).status, 401);
  }
  assert.equal((await send('lixo', '10.20.0.0')).status, 429, 'cliente cheio recusa lixo');
  assert.equal((await send(emulatorToken({ sub }), '10.20.0.0')).status, 200, 'mesmo cliente cheio, token válido entra');
  assert.equal((await send(emulatorToken({ sub }), '10.20.9.9')).status, 200, 'cliente novo com global cheio entra');
});

test('N1: JWKS fora do ar (503) não conta em balde nenhum', async (t) => {
  let down = true;
  const real = createFirebaseTokenVerifier({ config: EMULATOR_CONFIG, fetchKeys: async () => { throw new Error('sem rede nos testes'); } });
  const verifier = {
    verify: async (token) => {
      if (down) throw new FirebaseTokenError(503, 'firebase_unavailable', 'O login com Google está indisponível agora.');
      return real.verify(token);
    },
  };
  const app = await buildAccountApp(t, { routeOptions: { firebaseLogin: { firebase: { config: EMULATOR_CONFIG, verifier } } } });
  const send = (idToken) => app.call('POST', '/api/auth/firebase', { body: { id_token: idToken }, headers: { 'x-forwarded-for': '10.30.0.1' } });
  for (let i = 0; i < 40; i += 1) {
    const res = await send(emulatorToken({ sub: 'uid-sem-jwks' }));
    assert.deepEqual([res.status, res.json.code], [503, 'firebase_unavailable']);
  }
  down = false;
  assert.equal((await send('lixo')).status, 401, 'balde do cliente intacto');
  assert.equal((await send(emulatorToken({ sub: 'uid-sem-jwks' }))).status, 404, 'balde do uid intacto');
});

test('servidor real com emulador válido: config, health firebase_mode e convite pelo Firebase até ler /api/tasks', async (t) => {
  const api = await startSandboxApi({
    apiKey: 'chave-firebase-teste', password: 'senha-firebase-teste',
    env: { PRAXIS_ENV_ONLY: '1', PRAXIS_FIREBASE_PROJECT_ID: 'demo-praxis-auth', PRAXIS_FIREBASE_API_KEY: 'fake-api-key', PRAXIS_FIREBASE_AUTH_EMULATOR: '127.0.0.1:9099' },
  });
  t.after(api.stop);
  const json = (route, init) => fetch(api.base + route, init).then(async (r) => ({ status: r.status, json: await r.json(), cookie: (r.headers.get('set-cookie') || '').split(';')[0] }));
  assert.equal((await json('/api/health')).json.firebase_mode, 'emulator');
  assert.equal((await json('/api/auth/config')).json.firebase.emulatorHost, '127.0.0.1:9099');
  const owner = await json('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'senha-firebase-teste' }) });
  assert.equal(owner.status, 200);
  assert.equal(owner.json.terms.needs_acceptance, false, 'titular não passa pelo aceite');
  const invite = await json('/api/access/invites', { method: 'POST', headers: { 'content-type': 'application/json', cookie: owner.cookie }, body: JSON.stringify({ name_hint: 'Ana' }) });
  const created = await json('/api/auth/firebase', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id_token: emulatorToken({ sub: 'uid-servidor' }), invite_token: invite.json.token, accept_terms: ACCEPT }),
  });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const tasks = await fetch(api.base + '/api/tasks', { headers: { cookie: created.cookie } });
  assert.equal(tasks.status, 200);
  assert.equal(tasks.headers.get('x-praxis-account'), created.json.user.id);
});

test('servidor real com emulador fora das guardas: firebase null, health off e token alg none dá 503', async (t) => {
  const api = await startSandboxApi({
    apiKey: 'chave-firebase-off', password: 'senha-firebase-off',
    env: { PRAXIS_ENV_ONLY: '1', PRAXIS_FIREBASE_PROJECT_ID: 'demo-praxis-auth', PRAXIS_FIREBASE_AUTH_EMULATOR: '127.0.0.1.x:9099' },
  });
  t.after(api.stop);
  assert.equal((await (await fetch(api.base + '/api/health')).json()).firebase_mode, 'off');
  assert.equal((await (await fetch(api.base + '/api/auth/config')).json()).firebase, null);
  const res = await fetch(api.base + '/api/auth/firebase', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id_token: emulatorToken() }) });
  assert.equal(res.status, 503);
  assert.equal((await res.json()).code, 'firebase_disabled');
  assert.match(api.log(), /PRAXIS_FIREBASE_AUTH_EMULATOR recusado/);
});
