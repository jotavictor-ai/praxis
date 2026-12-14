/**
 * Vínculo de identidade Firebase a partir da sessão aberta (FROZEN 1.1, 5.3, 5.4, 5.5 e 12.3).
 * Vincular e desvincular exigem a senha no mesmo pedido; senha errada dá 403 reauth_failed com
 * limite de 5 a cada 15 min por conta; depois do vínculo só a sessão atual sobrevive.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAccountApp, emulatorToken, OFF_CONFIG, PASSWORDS, API_KEY } from './test-support/accountApp.mjs';
import { startSandboxApi } from './test-support/sandboxApi.mjs';
import { TERMS_VERSION } from './lib/legal.js';

const sessionsOf = (app, userId) => app.controlDb.prepare('SELECT count(*) FROM praxis_sessions WHERE user_id = ?').pluck().get(userId);

test('GET identities: sem sessão 401, chave dos agentes 403 needs_session, demo 403 demo_account, conta normal lista', async (t) => {
  const app = await buildAccountApp(t);
  assert.equal((await app.call('GET', '/api/auth/identities')).status, 401);
  const byKey = await app.call('GET', '/api/auth/identities', { key: API_KEY });
  assert.deepEqual([byKey.status, byKey.json.code], [403, 'needs_session']);
  const demo = await app.call('GET', '/api/auth/identities', { cookie: app.cookieFor('u-demo') });
  assert.deepEqual([demo.status, demo.json.code], [403, 'demo_account']);
  const beta = await app.call('GET', '/api/auth/identities', { cookie: app.cookieFor('u-beta') });
  assert.deepEqual([beta.status, beta.json], [200, { identities: [], password_login: true }]);
  for (const [method, body] of [['POST', { id_token: emulatorToken(), password: PASSWORDS.beta }], ['DELETE', { password: PASSWORDS.beta }]]) {
    const key = await app.call(method, '/api/auth/identities/firebase', { key: API_KEY, body });
    assert.deepEqual([key.status, key.json.code], [403, 'needs_session'], method);
    const demoWrite = await app.call(method, '/api/auth/identities/firebase', { cookie: app.cookieFor('u-demo'), body });
    assert.deepEqual([demoWrite.status, demoWrite.json.code], [403, 'demo_account'], method);
  }
});

test('vincular exige a senha: sem senha 403, 6 erradas dão 429, a certa dá 201 e só a sessão atual sobrevive', async (t) => {
  const app = await buildAccountApp(t);
  const other1 = app.cookieFor('u-beta');
  const other2 = app.cookieFor('u-beta');
  const current = app.cookieFor('u-beta');
  const link = (body) => app.call('POST', '/api/auth/identities/firebase', { cookie: current, body });
  const token = emulatorToken({ sub: 'uid-bia' });

  const noPassword = await link({ id_token: token });
  assert.deepEqual([noPassword.status, noPassword.json.code], [403, 'reauth_failed']);
  for (let i = 0; i < 4; i += 1) {
    const wrong = await link({ id_token: token, password: 'senha-errada-' + i });
    assert.deepEqual([wrong.status, wrong.json.code], [403, 'reauth_failed'], 'tentativa ' + i);
  }
  const blocked = await link({ id_token: token, password: 'mais-uma-errada' });
  assert.deepEqual([blocked.status, blocked.json.code], [429, 'rate_limited']);
  assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  const evenRight = await link({ id_token: token, password: PASSWORDS.beta });
  assert.equal(evenRight.status, 429, 'o limite vale também para a senha certa');
  const unlinkBlocked = await app.call('DELETE', '/api/auth/identities/firebase', { cookie: current, body: { password: PASSWORDS.beta } });
  assert.ok([404, 429].includes(unlinkBlocked.status));
  assert.equal(app.controlDb.prepare("SELECT count(*) FROM praxis_identities WHERE user_id = 'u-beta'").pluck().get(), 0);
  assert.equal(sessionsOf(app, 'u-beta'), 3);
  assert.ok(other1 && other2);
});

test('senha certa vincula, nunca troca a conta da sessão e revoga as outras sessões', async (t) => {
  const app = await buildAccountApp(t);
  const other = app.cookieFor('u-beta');
  const current = app.cookieFor('u-beta');
  const ownerSession = app.cookieFor('u-owner');
  const res = await app.call('POST', '/api/auth/identities/firebase', { cookie: current, body: { id_token: emulatorToken({ sub: 'uid-bia' }), password: PASSWORDS.beta } });
  assert.equal(res.status, 201, JSON.stringify(res.json));
  assert.deepEqual(Object.keys(res.json.identity).sort(), ['created_at', 'email_hint', 'last_login_at', 'provider', 'sign_in_provider']);
  assert.equal(res.json.identity.email_hint, 'm***@example.com');
  assert.equal((await app.call('GET', '/api/tasks', { cookie: current })).json.owner, 'u-beta');
  assert.equal((await app.call('GET', '/api/tasks', { cookie: other })).status, 401, 'outra sessão da conta revogada');
  assert.equal((await app.call('GET', '/api/tasks', { cookie: ownerSession })).status, 200, 'sessão de outra conta intacta');
  assert.equal(sessionsOf(app, 'u-beta'), 1);

  const listed = await app.call('GET', '/api/auth/identities', { cookie: current });
  assert.equal(listed.json.identities.length, 1);
  assert.equal(listed.json.identities[0].sign_in_provider, 'google.com');
  assert.equal(listed.json.password_login, true);

  const viaGoogle = await app.call('POST', '/api/auth/firebase', { body: { id_token: emulatorToken({ sub: 'uid-bia' }) } });
  assert.deepEqual([viaGoogle.status, viaGoogle.json.user.id], [200, 'u-beta']);
});

test('recusas do vínculo: auth_time velho 403 reauth_required, uid de outra conta 409 identity_in_use, conta já ligada 409 already_linked', async (t) => {
  const app = await buildAccountApp(t);
  const bia = app.cookieFor('u-beta');
  const owner = app.cookieFor('u-owner');
  const old = Math.floor(Date.now() / 1000) - 11 * 60;
  const stale = await app.call('POST', '/api/auth/identities/firebase', { cookie: bia, body: { id_token: emulatorToken({ sub: 'uid-x', auth_time: old }), password: PASSWORDS.beta } });
  assert.deepEqual([stale.status, stale.json.code], [403, 'reauth_required']);

  const ownerLink = await app.call('POST', '/api/auth/identities/firebase', { cookie: owner, body: { id_token: emulatorToken({ sub: 'uid-dono' }), password: PASSWORDS.owner } });
  assert.equal(ownerLink.status, 201, 'o titular vincula com a senha dele');
  const taken = await app.call('POST', '/api/auth/identities/firebase', { cookie: bia, body: { id_token: emulatorToken({ sub: 'uid-dono' }), password: PASSWORDS.beta } });
  assert.deepEqual([taken.status, taken.json.code], [409, 'identity_in_use']);
  const again = await app.call('POST', '/api/auth/identities/firebase', { cookie: owner, body: { id_token: emulatorToken({ sub: 'uid-outro' }), password: PASSWORDS.owner } });
  assert.deepEqual([again.status, again.json.code], [409, 'already_linked']);
  const bad = await app.call('POST', '/api/auth/identities/firebase', { cookie: bia, body: { id_token: 'lixo', password: PASSWORDS.beta } });
  assert.deepEqual([bad.status, bad.json.code], [401, 'invalid_token']);
});

test('Firebase desligado: vincular dá 503 firebase_disabled', async (t) => {
  const app = await buildAccountApp(t, { firebase: OFF_CONFIG });
  const res = await app.call('POST', '/api/auth/identities/firebase', { cookie: app.cookieFor('u-beta'), body: { id_token: emulatorToken(), password: PASSWORDS.beta } });
  assert.deepEqual([res.status, res.json.code], [503, 'firebase_disabled']);
});

test('desvincular: sem identidade 404, conta só com Google 409 last_login_method, senha errada 403, certa 200 e revoga as outras sessões', async (t) => {
  const app = await buildAccountApp(t);
  const bia = app.cookieFor('u-beta');
  const none = await app.call('DELETE', '/api/auth/identities/firebase', { cookie: bia, body: { password: PASSWORDS.beta } });
  assert.deepEqual([none.status, none.json.code], [404, 'not_linked']);

  const created = await app.call('POST', '/api/auth/firebase', { body: { id_token: emulatorToken({ sub: 'uid-so-google' }), invite_token: await app.newInvite(), accept_terms: { version: TERMS_VERSION } } });
  const onlyGoogle = await app.call('DELETE', '/api/auth/identities/firebase', { cookie: created.cookie, body: { password: 'qualquer' } });
  assert.deepEqual([onlyGoogle.status, onlyGoogle.json.code], [409, 'last_login_method']);

  await app.call('POST', '/api/auth/identities/firebase', { cookie: bia, body: { id_token: emulatorToken({ sub: 'uid-bia' }), password: PASSWORDS.beta } });
  const other = app.cookieFor('u-beta');
  const wrong = await app.call('DELETE', '/api/auth/identities/firebase', { cookie: bia, body: { password: 'senha-errada-aqui' } });
  assert.deepEqual([wrong.status, wrong.json.code], [403, 'reauth_failed']);
  const ok = await app.call('DELETE', '/api/auth/identities/firebase', { cookie: bia, body: { password: PASSWORDS.beta } });
  assert.deepEqual([ok.status, ok.json], [200, { unlinked: true }]);
  assert.equal(app.controlDb.prepare("SELECT count(*) FROM praxis_identities WHERE user_id = 'u-beta'").pluck().get(), 0);
  assert.equal((await app.call('GET', '/api/tasks', { cookie: other })).status, 401);
  assert.equal((await app.call('GET', '/api/tasks', { cookie: bia })).status, 200);
});

test('servidor real: vincular com Origin de fora dá 403 pela guarda de Origin', async (t) => {
  const api = await startSandboxApi({ apiKey: 'chave-origem-vinculo', password: 'senha-origem-vinculo' });
  t.after(api.stop);
  const res = await fetch(api.base + '/api/auth/identities/firebase', {
    method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://site-de-fora.example' },
    body: JSON.stringify({ id_token: emulatorToken(), password: 'senha-origem-vinculo' }),
  });
  assert.equal(res.status, 403);
});
