/**
 * App em processo com a mesma ordem de montagem do server.js para as rotas de conta da Fase 1:
 * rotas públicas (auth, porta, login Firebase) → middleware de auth → rotas de conta → rotas de dados.
 * Banco de controle em pasta temporária, contas com senha de custo baixo, Firebase pelo modo emulador
 * (token sem assinatura, nada de rede). Os testes de servidor real usam startSandboxApi.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import express from 'express';
import {
  createApiAuthMiddleware,
  createSession,
  initAuthSchema,
  LEGACY_OWNER,
  registerAuthRoutes,
} from '../praxisAuth.js';
import { createUserDbs } from '../lib/userDbs.js';
import { createTenantDb } from '../lib/tenantDb.js';
import { initializeDatabase } from '../lib/dbInit.js';
import { ensureOAuthTables } from '../lib/oauth/schema.js';
import { createFirebaseTokenVerifier } from '../lib/firebaseToken.js';
import { TERMS_VERSION } from '../lib/legal.js';
import { registerPortaPublicRoutes } from '../routes/portaPublic.js';
import { registerAccountRoutes, registerFirebaseLoginRoute } from '../routes/account.js';
import { createAccessRouter } from '../routes/access.js';
import { removeUserDbFiles } from '../lib/demoAccounts.js';
import { startTestServer } from './helpers.mjs';

export const EMULATOR_PROJECT = 'demo-praxis-auth';
export const EMULATOR_CONFIG = Object.freeze({
  mode: 'emulator',
  projectId: EMULATOR_PROJECT,
  apiKey: 'fake-api-key',
  authDomain: `${EMULATOR_PROJECT}.firebaseapp.com`,
  emulatorHost: '127.0.0.1:9099',
});
export const OFF_CONFIG = Object.freeze({ mode: 'off', projectId: null, apiKey: null, authDomain: null, emulatorHost: null });
export const PASSWORDS = Object.freeze({ owner: 'senha-do-titular-teste', beta: 'senha-da-bia-teste', demo: 'senha-da-demo-teste' });
export const API_KEY = 'chave-dos-agentes-teste';

/** Token do Auth Emulator (alg none, sem assinatura) com os claims padrão de um login Google. */
export function emulatorToken(overrides = {}, { project = EMULATOR_PROJECT, nowMs = Date.now() } = {}) {
  const now = Math.floor(nowMs / 1000);
  const payload = {
    iss: `https://securetoken.google.com/${project}`,
    aud: project,
    sub: 'uid-teste-0001',
    iat: now - 5,
    exp: now + 3600,
    auth_time: now - 5,
    email: 'maria.teste@example.com',
    email_verified: true,
    firebase: { sign_in_provider: 'google.com', identities: {} },
    ...overrides,
  };
  const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'none', typ: 'JWT' })}.${part(payload)}.`;
}

export async function buildAccountApp(t, { firebase = EMULATOR_CONFIG, now = () => Date.now(), routeOptions = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-conta-'));
  const dataDir = path.join(dir, 'data');
  const controlDb = new Database(path.join(dir, 'praxis.db'));
  initializeDatabase(controlDb);
  initAuthSchema(controlDb);
  ensureOAuthTables(controlDb);

  const insert = controlDb.prepare(`
    INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo, onboarding_status,
      demo_expires_at, terms_version, terms_accepted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const acceptedAt = new Date(now()).toISOString();
  insert.run('u-owner', 'jota', bcrypt.hashSync(PASSWORDS.owner, 4), 'João Victor', 1, 0, 'legacy', null, null, null);
  insert.run('u-beta', 'bia', bcrypt.hashSync(PASSWORDS.beta, 4), 'Bia', 0, 0, 'done', null, TERMS_VERSION, acceptedAt);
  insert.run('u-demo', 'visita-1234abcd', bcrypt.hashSync(PASSWORDS.demo, 4), 'Visita', 0, 1, 'demo', '2099-01-01T00:00:00.000Z', null, null);

  const userDbs = createUserDbs({ controlDb, dataDir, prepare: (target) => initializeDatabase(target), log: { log() {}, warn() {} } });
  const tenant = createTenantDb({ bootDb: controlDb, open: userDbs.open });
  const closeConnections = (userId) => {
    if (userId && userId !== LEGACY_OWNER) tenant.closeUser(userId);
  };
  const provisionUserDb = (userId, displayName) => {
    tenant.dbFor(userId).prepare("UPDATE user_settings SET full_name = ? WHERE id = 'default'").run(displayName);
  };
  const cleanupFailedProvision = (userId) => {
    try { closeConnections(userId); } catch { /* melhor esforço */ }
    removeUserDbFiles(dataDir, userId);
  };
  const verifier = createFirebaseTokenVerifier({ config: firebase, now, fetchKeys: async () => { throw new Error('sem rede nos testes'); } });
  const firebaseContext = { config: firebase, verifier };

  const app = express();
  app.use(express.json());
  registerAuthRoutes(app, controlDb, { secureCookie: false, firebaseConfig: firebase });
  registerPortaPublicRoutes(app, { controlDb, dataDir, secureCookie: false, closeConnections, provisionUserDb, now });
  registerFirebaseLoginRoute(app, {
    controlDb, firebase: firebaseContext, secureCookie: false, provisionUserDb, cleanupFailedProvision, now,
    ...routeOptions.firebaseLogin,
  });
  app.use(createApiAuthMiddleware({ db: controlDb, apiKey: API_KEY, runAs: tenant.runAs, ...routeOptions.middleware }));
  registerAccountRoutes(app, { controlDb, firebase: firebaseContext, secureCookie: false, now, ...routeOptions.account });
  app.use('/api/access', createAccessRouter({ controlDb, now }));
  app.get('/api/tasks', (req, res) => res.json({ owner: req.praxisOwner }));
  app.get('/api/export', (req, res) => res.json({ owner: req.praxisOwner }));

  const server = await startTestServer(app);
  t.after(async () => {
    await server.close();
    tenant.closeAll();
    if (controlDb.open) controlDb.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function call(method, url, { cookie, key, body, headers = {} } = {}) {
    const res = await fetch(server.base + url, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
        ...(key ? { authorization: `Bearer ${key}` } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => null);
    return { status: res.status, json, headers: res.headers, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
  }

  const cookieFor = (userId) => {
    let raw = '';
    createSession(controlDb, userId, { setHeader: (_k, v) => { raw = v.split(';')[0]; } }, { secureCookie: false });
    return raw;
  };

  /** Convite novo criado pelo titular (token em claro, só no teste). */
  async function newInvite(nameHint = 'Maria') {
    const created = await call('POST', '/api/access/invites', { cookie: cookieFor('u-owner'), body: { name_hint: nameHint } });
    if (created.status !== 201) throw new Error('convite não criado: ' + JSON.stringify(created.json));
    return created.json.token;
  }

  return { base: server.base, controlDb, dataDir, userDbs, tenant, call, cookieFor, newInvite, firebase: firebaseContext };
}
