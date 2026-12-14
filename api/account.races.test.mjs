/**
 * QA r1 · Q1, Q2 e Q4: corridas nas rotas de conta.
 * Q1: rota async sem asyncRoute derrubava o processo; exclusão com o próprio socket caído não esperava o
 *     vínculo em voo (except: 1) e o insert da identidade estourava a FK; dois DELETE da mesma conta
 *     travavam até o prazo.
 * Q2: rajada paralela furava o limite de 5 reautenticações (check antes do bcrypt, hit depois).
 * Q4: falha do JWKS na exclusão virava 403 reauth_failed e gastava tentativa.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { buildAccountApp, EMULATOR_CONFIG, emulatorToken } from './test-support/accountApp.mjs';
import { createFirebaseTokenVerifier, FirebaseTokenError } from './lib/firebaseToken.js';

const CONFIRM = 'EXCLUIR';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const identitiesOf = (app, userId) => app.controlDb.prepare('SELECT count(*) FROM praxis_identities WHERE user_id = ?').pluck().get(userId);
const userExists = (app, userId) => Boolean(app.controlDb.prepare('SELECT 1 FROM praxis_users WHERE id = ?').get(userId));

/** Verificador trocável: cada teste escolhe o comportamento de verify (o padrão é o emulador de verdade). */
function swappableFirebase() {
  const real = createFirebaseTokenVerifier({ config: EMULATOR_CONFIG, fetchKeys: async () => { throw new Error('sem rede nos testes'); } });
  const state = { impl: (token) => real.verify(token) };
  return { state, real, context: { config: EMULATOR_CONFIG, verifier: { verify: (token) => state.impl(token) } } };
}

async function waitFor(predicate, { tries = 1500, everyMs = 2 } = {}) {
  for (let i = 0; i < tries && !predicate(); i += 1) await sleep(everyMs);
  return predicate();
}

test('Q1: vínculo em voo + exclusão com o socket caído no bcrypt: a exclusão espera, o vínculo recusa com código e nada sobra', async (t) => {
  const fb = swappableFirebase();
  const app = await buildAccountApp(t, { routeOptions: { account: { firebase: fb.context } } });
  const A = await app.newPasswordAccount('ana.corrida', 'senha-da-ana-corrida');
  let reached = null;
  const reachedP = new Promise((resolve) => { reached = resolve; });
  let release = null;
  const gate = new Promise((resolve) => { release = resolve; });
  fb.state.impl = async (token) => { reached(); await gate; return fb.real.verify(token); };
  t.after(() => release()); // falha no meio não deixa o vínculo pendurado no fechamento do servidor

  const link = app.call('POST', '/api/auth/identities/firebase', { cookie: A.cookie, body: { password: A.password, id_token: emulatorToken({ sub: 'uid-corrida' }) } });
  await reachedP; // senha conferida, vínculo parado no verifyIdToken
  assert.equal(app.accountActivity.inflight(A.id), 1);

  const payload = JSON.stringify({ confirm: CONFIRM, password: A.password });
  // DELETE no cliente do Node não usa chunked: sem content-length o corpo não chega.
  const del = http.request(app.base + '/api/auth/account', {
    method: 'DELETE', headers: { cookie: A.cookie, 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) },
  });
  del.on('error', () => {});
  del.end(payload);
  assert.equal(await waitFor(() => app.accountActivity.inflight(A.id) === 2), true, 'exclusão entrou (bcrypt em curso)');
  del.destroy(); // o close do próprio DELETE não pode liberar a espera
  assert.equal(await waitFor(() => app.accountActivity.isDeleting(A.id), { tries: 3000 }), true, 'exclusão passou da senha');
  await sleep(60);
  const stillThere = userExists(app, A.id);
  release();
  const linked = await link;
  assert.equal(await waitFor(() => !userExists(app, A.id), { tries: 1500 }), true, 'conta saiu depois do vínculo');
  const alive = await app.call('GET', '/api/auth/config');

  assert.equal(stillThere, true, 'a exclusão esperou o vínculo em voo');
  assert.equal(linked.status, 409, JSON.stringify(linked.json));
  assert.equal(linked.json.code, 'deletion_in_progress');
  assert.equal(identitiesOf(app, A.id), 0, 'nenhuma identidade órfã');
  assert.equal(app.controlDb.prepare("SELECT count(*) FROM praxis_identities WHERE subject = 'uid-corrida'").pluck().get(), 0);
  assert.equal(alive.status, 200, 'processo vivo');
});

test('Q1: conta que sumiu no meio do vínculo dá 401 com código, nunca FK nem 500', async (t) => {
  const fb = swappableFirebase();
  const app = await buildAccountApp(t, { routeOptions: { account: { firebase: fb.context } } });
  const A = await app.newPasswordAccount('ana.sumiu', 'senha-da-ana-sumiu');
  fb.state.impl = async (token) => {
    // A conta sai do banco enquanto o vínculo espera o Google (ex.: prazo de 30 s da exclusão vencido).
    app.controlDb.pragma('foreign_keys = OFF');
    app.controlDb.prepare('DELETE FROM praxis_users WHERE id = ?').run(A.id);
    app.controlDb.pragma('foreign_keys = ON');
    return fb.real.verify(token);
  };
  const linked = await app.call('POST', '/api/auth/identities/firebase', { cookie: A.cookie, body: { password: A.password, id_token: emulatorToken({ sub: 'uid-sumiu' }) } });
  assert.equal(linked.status, 401, JSON.stringify(linked.json));
  assert.equal(linked.json.code, 'auth_required');
  assert.equal(identitiesOf(app, A.id), 0);
});

test('Q1: erro inesperado numa rota async vira resposta de erro e o processo segue', async (t) => {
  const fb = swappableFirebase();
  const app = await buildAccountApp(t, { routeOptions: { account: { firebase: fb.context } } });
  const A = await app.newPasswordAccount('ana.erro', 'senha-da-ana-erro');
  // sub não string: o SQLite lança TypeError dentro da transação (não é InviteFlowError).
  fb.state.impl = async () => ({ sub: { quebrado: true }, authTime: Math.floor(Date.now() / 1000), email: 'x@example.com', emailVerified: true });
  const res = await fetch(app.base + '/api/auth/identities/firebase', {
    method: 'POST', headers: { cookie: A.cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ password: A.password, id_token: 'qualquer' }), signal: AbortSignal.timeout(3000),
  });
  assert.equal(res.status, 500);
  assert.equal((await app.call('GET', '/api/auth/config')).status, 200);
});

test('Q1: dois DELETE paralelos da mesma conta: um exclui, o outro recebe 409 deletion_in_progress sem esperar o prazo', async (t) => {
  const app = await buildAccountApp(t);
  const A = await app.newPasswordAccount('ana.dupla', 'senha-da-ana-dupla');
  const started = Date.now();
  const both = await Promise.all([0, 1].map(() => app.call('DELETE', '/api/auth/account', { cookie: A.cookie, body: { confirm: CONFIRM, password: A.password } })));
  const elapsed = Date.now() - started;
  const statuses = both.map((r) => r.status).sort();
  assert.deepEqual(statuses, [200, 409], JSON.stringify(both.map((r) => r.json)));
  assert.equal(both.find((r) => r.status === 409).json.code, 'deletion_in_progress');
  assert.equal(userExists(app, A.id), false);
  assert.ok(elapsed < 5000, `sem trava: ${elapsed} ms`);
});

async function burst(app, A, { send, wrong = 9 }) {
  const errors = Array.from({ length: wrong }, () => send('senha-errada'));
  // O limite fica cheio com as 5 primeiras reservas, antes de qualquer bcrypt terminar.
  await waitFor(() => !app.account.reauthLimiter.check(A.id).allowed, { tries: 2000 });
  const right = send(A.password);
  return Promise.all([...errors, right]);
}

test('Q2: 9 senhas erradas + 1 certa em paralelo no vínculo: no máximo 5 403, o resto 429, nenhuma identidade', async (t) => {
  const app = await buildAccountApp(t);
  const A = await app.newPasswordAccount('ana.rajada', 'senha-da-ana-rajada'); // bcrypt custo 12, como em produção
  const token = emulatorToken({ sub: 'uid-rajada' });
  const all = await burst(app, A, {
    send: (password) => app.call('POST', '/api/auth/identities/firebase', { cookie: A.cookie, body: { password, id_token: token } }),
  });
  const statuses = all.map((r) => r.status);
  assert.ok(statuses.filter((s) => s === 403).length <= 5, statuses.join(','));
  assert.deepEqual([...new Set(statuses)].sort(), [403, 429], statuses.join(','));
  assert.equal(all.at(-1).status, 429, 'a certa chega com o limite cheio');
  assert.equal(identitiesOf(app, A.id), 0);
});

test('Q2: mesma rajada na exclusão: no máximo 5 403, o resto 429, a conta fica', async (t) => {
  const app = await buildAccountApp(t);
  const A = await app.newPasswordAccount('ana.rajada.exclusao', 'senha-da-ana-rajada-exclusao');
  const all = await burst(app, A, {
    send: (password) => app.call('DELETE', '/api/auth/account', { cookie: A.cookie, body: { confirm: CONFIRM, password } }),
  });
  const statuses = all.map((r) => r.status);
  assert.ok(statuses.filter((s) => s === 403).length <= 5, statuses.join(','));
  assert.deepEqual([...new Set(statuses)].sort(), [403, 429], statuses.join(','));
  assert.equal(userExists(app, A.id), true);
});

test('Q2: senha certa devolve a reserva (5 certas seguidas não enchem o limite)', async (t) => {
  const app = await buildAccountApp(t);
  const A = await app.newPasswordAccount('ana.certa', 'senha-da-ana-certa');
  for (let i = 0; i < 6; i += 1) {
    const res = await app.call('DELETE', '/api/auth/identities/firebase', { cookie: A.cookie, body: { password: A.password } });
    assert.equal(res.status, 404, 'sem identidade: para antes da senha');
  }
  // Vínculo com senha certa e token de auth_time velho: a senha passa (reserva devolvida), o token recusa.
  const stale = emulatorToken({ sub: 'uid-velho', auth_time: Math.floor(Date.now() / 1000) - 3600 });
  for (let i = 0; i < 6; i += 1) {
    const res = await app.call('POST', '/api/auth/identities/firebase', { cookie: A.cookie, body: { password: A.password, id_token: stale } });
    assert.equal(res.status, 403);
    assert.equal(res.json.code, 'reauth_required');
  }
  assert.equal(app.account.reauthLimiter.check(A.id).allowed, true);
});

test('Q4: JWKS fora do ar na exclusão e no vínculo dá 503 firebase_unavailable e não gasta tentativa', async (t) => {
  const fb = swappableFirebase();
  const app = await buildAccountApp(t, { routeOptions: { account: { firebase: fb.context } } });
  const A = await app.newPasswordAccount('ana.jwks', 'senha-da-ana-jwks');
  fb.state.impl = async () => { throw new FirebaseTokenError(503, 'firebase_unavailable', 'O login com Google está indisponível agora.'); };
  for (let i = 0; i < 6; i += 1) {
    const res = await app.call('DELETE', '/api/auth/account', { cookie: A.cookie, body: { confirm: CONFIRM, id_token: emulatorToken({ sub: 'uid-jwks' }) } });
    assert.equal(res.status, 503, JSON.stringify(res.json));
    assert.equal(res.json.code, 'firebase_unavailable');
  }
  for (let i = 0; i < 6; i += 1) {
    const res = await app.call('POST', '/api/auth/identities/firebase', { cookie: A.cookie, body: { password: A.password, id_token: 'x' } });
    assert.equal(res.status, 503, JSON.stringify(res.json));
    assert.equal(res.json.code, 'firebase_unavailable');
  }
  assert.equal(app.account.reauthLimiter.check(A.id).allowed, true, 'limitador intacto');
  assert.equal(userExists(app, A.id), true);
});

test('Q5: conta apagando recebe 401 também em me, onboarding, login e login Firebase', async (t) => {
  const app = await buildAccountApp(t);
  const A = await app.newPasswordAccount('ana.apagando', 'senha-da-ana-apagando');
  const linked = await app.call('POST', '/api/auth/identities/firebase', { cookie: A.cookie, body: { password: A.password, id_token: emulatorToken({ sub: 'uid-apagando' }) } });
  assert.equal(linked.status, 201);
  const cookie = linked.cookie || A.cookie;
  const sessions = () => app.controlDb.prepare('SELECT count(*) FROM praxis_sessions WHERE user_id = ?').pluck().get(A.id);
  app.accountActivity.markDeleting(A.id);
  const before = sessions();
  const results = {
    me: await app.call('GET', '/api/auth/me', { cookie }),
    onboarding: await app.call('POST', '/api/auth/onboarding', { cookie, body: { action: 'dismiss_first_steps' } }),
    login: await app.call('POST', '/api/auth/login', { body: { username: A.username, password: A.password } }),
    firebase: await app.call('POST', '/api/auth/firebase', { body: { id_token: emulatorToken({ sub: 'uid-apagando' }) } }),
  };
  const after = sessions();
  app.accountActivity.unmark(A.id);
  const meLater = await app.call('GET', '/api/auth/me', { cookie });
  for (const [route, res] of Object.entries(results)) {
    assert.equal(res.status, 401, `${route}: ${JSON.stringify(res.json)}`);
    assert.equal(res.json.reason, 'conta_apagando', route);
  }
  assert.equal(after, before, 'nenhuma sessão nova para a conta apagando');
  assert.equal(meLater.status, 200, 'fora da exclusão a sessão segue');
});
