/**
 * App de teste da cobrança (FROZEN LF2/3 seção 6): auth de verdade (sessão e chave dos agentes), banco de controle
 * em memória, Asaas falso (fetch injetado), env e relógio mutáveis, log capturado. Nada sai para a rede.
 */
import Database from 'better-sqlite3';
import express from 'express';
import { createApiAuthMiddleware, createSession, initAuthSchema } from '../praxisAuth.js';
import { TERMS_VERSION } from '../lib/legal.js';
import { billingConfig } from '../lib/billing/config.js';
import { createBillingRouter } from '../routes/billing.js';
import { createAsaasWebhook, WEBHOOK_PATH, webhookBodyParser } from '../lib/billing/webhook.js';
import { createFakeAsaas, FAKE_KEY } from './fakeAsaas.mjs';
import { startTestServer } from './helpers.mjs';

export const API_KEY = 'chave-dos-agentes-cobranca';
export const WEBHOOK_TOKEN = 'token-do-webhook-falso';
export const CPF = '52998224725';
export const CNPJ = '11222333000181';

export const ENV_LIGADO = Object.freeze({
  PRAXIS_BILLING: '1',
  PRAXIS_ASAAS_API_KEY: FAKE_KEY,
  PRAXIS_ASAAS_WEBHOOK_TOKEN: WEBHOOK_TOKEN,
  PRAXIS_ASAAS_ENV: 'sandbox',
});

export async function montarCobranca(t, { env = { ...ENV_LIGADO }, now = Date.parse('2027-03-10T15:00:00.000Z'), extra = {} } = {}) {
  const db = new Database(':memory:');
  initAuthSchema(db);
  const insert = db.prepare(`INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo,
    onboarding_status, demo_expires_at, terms_version, terms_accepted_at) VALUES (?, ?, 'x', ?, ?, ?, ?, ?, ?, ?)`);
  const aceite = [TERMS_VERSION, new Date(now).toISOString()];
  insert.run('u-owner', 'jota', 'Jota', 1, 0, 'legacy', null, null, null);
  insert.run('u-bia', 'bia', 'Bia Teste', 0, 0, 'done', null, ...aceite);
  insert.run('u-caio', 'caio', 'Caio', 0, 0, 'done', null, ...aceite);
  insert.run('u-demo', 'visita-1', 'Visita', 0, 1, 'demo', '2099-01-01T00:00:00.000Z', null, null);

  const fake = createFakeAsaas();
  const state = { env, now };
  const logs = [];
  const log = {
    log: (...args) => logs.push(args.map(String).join(' ')),
    warn: (...args) => logs.push(args.map(String).join(' ')),
    error: (...args) => logs.push(args.map(String).join(' ')),
  };
  const router = createBillingRouter({
    controlDb: db,
    fetch: fake.fetch,
    config: () => billingConfig(state.env),
    enforcement: () => state.env.PRAXIS_PLAN_ENFORCEMENT === '1',
    now: () => state.now,
    log,
    ...extra,
  });
  const webhook = createAsaasWebhook({
    controlDb: db,
    fetch: fake.fetch,
    config: () => billingConfig(state.env),
    now: () => state.now,
    log,
  });
  // Mesma ordem do server.js: parser de 64 KB do webhook antes do express.json global (12.17).
  const app = express();
  app.use(WEBHOOK_PATH, ...webhookBodyParser());
  app.use(express.json());
  app.use(createApiAuthMiddleware({ db, apiKey: API_KEY }));
  app.post(WEBHOOK_PATH, webhook.handler);
  app.use('/api/billing', router);
  const server = await startTestServer(app);
  t.after(async () => { await server.close(); db.close(); });

  const cookies = {};
  const cookieFor = (userId) => {
    if (!cookies[userId]) {
      createSession(db, userId, { setHeader: (_k, v) => { cookies[userId] = v.split(';')[0]; } }, { secureCookie: false });
    }
    return cookies[userId];
  };
  async function call(who, method, url, body, extraHeaders = {}) {
    const headers = { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...extraHeaders };
    if (who === 'chave') headers.authorization = `Bearer ${API_KEY}`;
    else if (who) headers.cookie = cookieFor(who);
    const res = await fetch(server.base + url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* não JSON */ }
    return { status: res.status, json, text, headers: res.headers };
  }
  const conta = (id) => db.prepare('SELECT * FROM praxis_users WHERE id = ?').get(id);
  /** POST do webhook como o Asaas manda (token no cabeçalho asaas-access-token). */
  async function webhookCall(body, { token = WEBHOOK_TOKEN, raw = null } = {}) {
    const headers = { 'content-type': 'application/json' };
    if (token !== null) headers['asaas-access-token'] = token;
    const res = await fetch(server.base + WEBHOOK_PATH, { method: 'POST', headers, body: raw ?? JSON.stringify(body) });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* não JSON */ }
    return { status: res.status, json, text };
  }
  const evento = (id) => db.prepare('SELECT * FROM praxis_billing_events WHERE event_id = ?').get(id);
  return { db, fake, state, logs, call, conta, base: server.base, router, webhook, webhookCall, evento };
}
