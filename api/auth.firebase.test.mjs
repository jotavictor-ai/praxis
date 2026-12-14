/**
 * Identidade Firebase (FROZEN 4, 5.2, 12.1, 12.7 e 12.11).
 * Parte 1: verificação do ID token com par de chaves gerado no teste e JWKS falso (nada de rede).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import {
  createFirebaseTokenVerifier,
  FirebaseTokenError,
  publicFirebaseConfig,
  resolveFirebaseConfig,
} from './lib/firebaseToken.js';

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
