/**
 * FROZEN LF2/3 seção 5: portão de plano no servidor. Matriz plano × rota com enforcement ligado e desligado,
 * titular e chave dos agentes nunca 402, só leitura, mutação do mapa (lista fixa no próprio teste),
 * MCP por portador de token, falha aberta e o gancho da cota diária da praxIA por plano.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import express from 'express';
import { createApiAuthMiddleware, createSession, initAuthSchema } from './praxisAuth.js';
import { TERMS_VERSION } from './lib/legal.js';
import { PLAN_GATE_MAP, createPlanGate, entitlementForRequest } from './lib/planGate.js';
import { createDailyQuota, reserveModelCall } from './lib/modelRequestBudget.js';
import { resolveAccess } from './lib/entitlements.js';
import { startTestServer } from './test-support/helpers.mjs';

const KEY = 'chave-dos-agentes-portao';
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2027-03-10T12:00:00.000Z');
const futuro = new Date(NOW + 20 * DAY).toISOString();
const vencidoHa30 = new Date(NOW - 30 * DAY).toISOString();

// Lista fixa (mutação): tirar ou mudar uma linha do mapa do código derruba este teste.
const MAPA_FIXO = [
  ['/api/crm', 'crm'],
  ['/api/content', 'content'],
  ['/api/business', 'business'],
  ['/api/infra', 'business'],
  ['/api/ops/governance', 'governance'],
  ['/api/ops/agent-board', 'governance'],
  ['/api/captures', 'voice'],
  ['/api/transcribe', 'voice'],
  ['/api/parse-voice', 'voice'],
  ['/api/finance/ingest', 'finance_full'],
  ['/api/insights/weekly', 'reviews_smart'],
  ['/api/insights/avoidance', 'reviews_smart'],
  ['/api/oauth/requests', 'mcp'],
  ['/api/mcp', 'mcp'],
];

// Uma chamada por linha da tabela da seção 5 (o MCP tem teste próprio, pelo portador do token).
const ROTAS = [
  ['GET', '/api/crm/summary', 'crm'],
  ['POST', '/api/crm/accounts', 'crm'],
  ['GET', '/api/content/cards', 'content'],
  ['GET', '/api/business/deals', 'business'],
  ['GET', '/api/business/money/summary', 'business'],
  ['GET', '/api/infra/overview', 'business'],
  ['GET', '/api/ops/governance', 'governance'],
  ['GET', '/api/ops/agent-board', 'governance'],
  ['POST', '/api/captures', 'voice'],
  ['POST', '/api/captures/c1/retry', 'voice'],
  ['POST', '/api/transcribe', 'voice'],
  ['POST', '/api/parse-voice', 'voice'],
  ['POST', '/api/finance/ingest/pluggy', 'finance_full'],
  ['GET', '/api/insights/weekly', 'reviews_smart'],
  ['GET', '/api/insights/avoidance', 'reviews_smart'],
  ['POST', '/api/oauth/requests/pedido-1/decision', 'mcp', { approve: true }],
];

// Nunca barradas por plano.
const LIVRES = [
  ['GET', '/api/tasks'],
  ['GET', '/api/captures'],
  ['GET', '/api/captures/pending-count'],
  ['POST', '/api/captures/text'],
  ['PATCH', '/api/captures/c1'],
  ['GET', '/api/finance/overview'],
  ['GET', '/api/insights/day-streak'],
  ['GET', '/api/contents'],
  ['GET', '/api/businesses'],
  ['POST', '/api/praxia/ask'],
  ['POST', '/api/oauth/requests/pedido-1/decision', { approve: false }],
  ['GET', '/api/oauth/requests/pedido-1'],
];

// Direitos liberados por ator, escritos à mão.
const PODE = {
  free: new Set(),
  pro: new Set(['voice', 'mcp', 'finance_full', 'reviews_smart']),
  business: new Set(['voice', 'mcp', 'finance_full', 'reviews_smart', 'crm', 'content', 'business', 'governance']),
  interno: 'tudo',
  demo: 'tudo',
  chave: 'tudo',
};
const NOME_DO_PLANO = { crm: 'Business', content: 'Business', business: 'Business', governance: 'Business',
  voice: 'Pro', mcp: 'Pro', finance_full: 'Pro', reviews_smart: 'Pro' };

function montar(t, { enforcement, findAccount = null, now = () => NOW } = {}) {
  const db = new Database(':memory:');
  initAuthSchema(db);
  const insert = db.prepare(`INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo,
    onboarding_status, demo_expires_at, terms_version, terms_accepted_at, plan, plan_status, paid_until, had_paid_plan, billing_cycle)
    VALUES (@id, @username, 'x', @username, @legacy, @demo, @onb, @demo_exp, @terms, @terms_at, @plan, @status, @paid, @had, @cycle)`);
  const base = { legacy: 0, demo: 0, onb: 'done', demo_exp: null, terms: TERMS_VERSION, terms_at: new Date(NOW).toISOString(),
    plan: null, status: null, paid: null, had: 0, cycle: null };
  // Titular com dados de cobrança "ruins" de propósito: nada disso pode trancá-lo.
  insert.run({ ...base, id: 'u-owner', username: 'jota', legacy: 1, onb: 'legacy', terms: null, terms_at: null,
    plan: 'free', status: 'canceled', paid: vencidoHa30, had: 1 });
  insert.run({ ...base, id: 'u-free', username: 'livre' });
  insert.run({ ...base, id: 'u-pro', username: 'pro', plan: 'pro', status: 'active', paid: futuro, had: 1, cycle: 'monthly' });
  insert.run({ ...base, id: 'u-biz', username: 'negocio', plan: 'business', status: 'active', paid: futuro, had: 1, cycle: 'yearly' });
  insert.run({ ...base, id: 'u-demo', username: 'visita-1', demo: 1, onb: 'demo', demo_exp: '2099-01-01T00:00:00.000Z', terms: null, terms_at: null });
  insert.run({ ...base, id: 'u-pro-caiu', username: 'procaiu', plan: 'pro', status: 'past_due', paid: vencidoHa30, had: 1 });
  insert.run({ ...base, id: 'u-biz-caiu', username: 'bizcaiu', plan: 'business', status: 'past_due', paid: vencidoHa30, had: 1 });

  const app = express();
  app.use(express.json());
  app.use(createApiAuthMiddleware({ db, apiKey: KEY }));
  const gate = createPlanGate({ controlDb: db, findAccount, enforcement: () => enforcement, now });
  app.use(gate.middleware);
  app.use((req, res) => res.json({ ok: true, plan: req.praxisAccess?.effective_plan ?? null }));
  const cookieFor = (userId) => {
    let raw = '';
    createSession(db, userId, { setHeader: (_k, v) => { raw = v.split(';')[0]; } }, { secureCookie: false });
    return raw;
  };
  return { db, app, gate, cookieFor };
}

async function servir(t, opts) {
  const ctx = montar(t, opts);
  const server = await startTestServer(ctx.app);
  t.after(async () => { await server.close(); ctx.db.close(); });
  const atores = {
    free: { cookie: ctx.cookieFor('u-free') },
    pro: { cookie: ctx.cookieFor('u-pro') },
    business: { cookie: ctx.cookieFor('u-biz') },
    interno: { cookie: ctx.cookieFor('u-owner') },
    demo: { cookie: ctx.cookieFor('u-demo') },
    chave: { key: KEY },
    pro_caiu: { cookie: ctx.cookieFor('u-pro-caiu') },
    biz_caiu: { cookie: ctx.cookieFor('u-biz-caiu') },
  };
  async function call(ator, method, url, body) {
    const who = atores[ator];
    const res = await fetch(server.base + url, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(who.cookie ? { cookie: who.cookie } : {}),
        ...(who.key ? { authorization: `Bearer ${who.key}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  }
  return { ...ctx, call };
}

test('mutação: o mapa do código é exatamente a lista fixa do teste', () => {
  assert.deepEqual(PLAN_GATE_MAP.map((row) => [row.prefix, row.entitlement]), MAPA_FIXO);
});

test('cada linha do mapa é alcançada por uma chamada da matriz', () => {
  const vistas = new Set(ROTAS.map(([method, url, , body]) => entitlementForRequest(method, url, body)?.prefix));
  for (const [prefix] of MAPA_FIXO.filter(([p]) => p !== '/api/mcp')) assert.ok(vistas.has(prefix), prefix);
});

test('matriz com enforcement LIGADO: 402 só onde o plano não tem o direito', async (t) => {
  const { call } = await servir(t, { enforcement: true });
  for (const ator of ['free', 'pro', 'business', 'interno', 'demo', 'chave']) {
    for (const [method, url, entitlement, body] of ROTAS) {
      const permitido = PODE[ator] === 'tudo' || PODE[ator].has(entitlement);
      const res = await call(ator, method, url, body);
      if (permitido) {
        assert.equal(res.status, 200, `${ator} ${method} ${url}: ${JSON.stringify(res.json)}`);
      } else {
        assert.equal(res.status, 402, `${ator} ${method} ${url}`);
        assert.deepEqual(res.json, {
          error: `Este recurso faz parte do plano ${NOME_DO_PLANO[entitlement]}.`,
          code: 'plan_required',
          entitlement,
          required_plan: NOME_DO_PLANO[entitlement].toLowerCase(),
        });
      }
    }
    for (const [method, url, body] of LIVRES) {
      const res = await call(ator, method, url, typeof body === 'object' ? body : undefined);
      assert.equal(res.status, 200, `${ator} livre ${method} ${url}`);
    }
  }
});

test('matriz com enforcement DESLIGADO: nenhum 402 para ninguém', async (t) => {
  const { call } = await servir(t, { enforcement: false });
  for (const ator of ['free', 'pro', 'business', 'interno', 'demo', 'chave', 'pro_caiu', 'biz_caiu']) {
    for (const [method, url, , body] of ROTAS) {
      const res = await call(ator, method, url, body);
      assert.equal(res.status, 200, `${ator} ${method} ${url}`);
      assert.equal(res.json.plan, null, 'sem enforcement o portão nem consulta a conta');
    }
  }
});

test('titular e chave dos agentes nunca 402, mesmo com cobrança vencida gravada no titular', async (t) => {
  const { call } = await servir(t, { enforcement: true });
  for (const ator of ['interno', 'chave']) {
    for (const [method, url, , body] of ROTAS) {
      for (const metodo of [method, 'GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
        const res = await call(ator, metodo, url, metodo === 'GET' ? undefined : body);
        assert.notEqual(res.status, 402, `${ator} ${metodo} ${url}`);
        assert.equal(res.status, 200, `${ator} ${metodo} ${url}`);
      }
    }
  }
});

test('só leitura: depois da carência, GET/HEAD passam e escrita dá 402 com read_only', async (t) => {
  const { call } = await servir(t, { enforcement: true });
  assert.equal((await call('pro_caiu', 'GET', '/api/insights/weekly')).status, 200);
  const voz = await call('pro_caiu', 'POST', '/api/parse-voice');
  assert.equal(voz.status, 402);
  assert.equal(voz.json.read_only, true);
  assert.equal(voz.json.code, 'plan_required');
  assert.equal((await call('biz_caiu', 'GET', '/api/crm/summary')).status, 200);
  const crm = await call('biz_caiu', 'POST', '/api/crm/accounts');
  assert.equal(crm.status, 402);
  assert.equal(crm.json.read_only, true);
  assert.equal(crm.json.required_plan, 'business');
  // Free que nunca pagou não tem só leitura: GET também é 402.
  assert.equal((await call('free', 'GET', '/api/crm/summary')).status, 402);
});

test('falha aberta: erro ao ler a conta não barra ninguém', async (t) => {
  const { call } = await servir(t, { enforcement: true, findAccount: () => { throw new Error('banco fora'); } });
  assert.equal((await call('free', 'GET', '/api/crm/summary')).status, 200);
});

test('MCP: portador de token de conta sem o direito recebe 402; titular e Pro passam', async (t) => {
  const { gate, db } = montar(t, { enforcement: true });
  t.after(() => db.close());
  const app = express();
  app.use((req, _res, next) => {
    const id = req.get('x-conta');
    req.praxisAuth = { type: 'mcp', user: { id, legacy_owner: id === 'u-owner' } };
    req.mcpAuth = { user: req.praxisAuth.user };
    next();
  });
  app.post('/api/mcp', gate.mcpGuard, (_req, res) => res.json({ ok: true }));
  const server = await startTestServer(app);
  t.after(() => server.close());
  const chamar = (id) => fetch(server.base + '/api/mcp', { method: 'POST', headers: { 'x-conta': id } });
  const barrada = await chamar('u-free');
  assert.equal(barrada.status, 402);
  assert.equal((await barrada.json()).required_plan, 'pro');
  assert.equal((await chamar('u-pro')).status, 200);
  assert.equal((await chamar('u-owner')).status, 200);
});

test('MCP sem enforcement: guarda passa direto', async (t) => {
  const { gate, db } = montar(t, { enforcement: false });
  t.after(() => db.close());
  let passou = false;
  gate.mcpGuard({ praxisAuth: { type: 'mcp', user: { id: 'u-free' } } }, {}, () => { passou = true; });
  assert.equal(passou, true);
});

test('cota da praxIA por plano entra no modelRequestBudget só com enforcement', () => {
  const quota = createDailyQuota({ now: () => NOW, limits: { model: 60, transcribe: 20 } });
  let usados = 0;
  while (quota.consume('u-free', 'model', 10).allowed) usados += 1;
  assert.equal(usados, 10);
  let semPlano = 0;
  while (quota.consume('u-outra', 'model').allowed) semPlano += 1;
  assert.equal(semPlano, 60, 'sem teto do plano vale a cota de env de hoje');
  assert.equal(quota.consume('legacy', 'model', 0).allowed, true, 'titular sem cota diária');
});

test('reserveModelCall usa o teto do plano efetivo quando o portão está ligado', () => {
  const free = resolveAccess({ id: 'u-free', plan: 'free' }, { now: NOW, enforcement: true });
  const desligado = resolveAccess({ id: 'u-free2', plan: 'free' }, { now: NOW, enforcement: false });
  const app = {};
  const respostas = [];
  const fakeRes = () => ({ set() { return this; }, status(code) { respostas.push(code); return this; }, json() { return this; } });
  let liberadas = 0;
  for (let i = 0; i < 12; i += 1) {
    const release = reserveModelCall(app, { praxisOwner: 'u-free', praxisAccess: free }, fakeRes());
    if (release) { liberadas += 1; release(); }
  }
  assert.equal(liberadas, 10);
  let semEnforcement = 0;
  for (let i = 0; i < 12; i += 1) {
    const release = reserveModelCall(app, { praxisOwner: 'u-free2', praxisAccess: desligado }, fakeRes());
    if (release) { semEnforcement += 1; release(); }
  }
  assert.equal(semEnforcement, 12, 'acesso não enforced não aplica teto do plano');
});

test('MCP de verdade: o router aplica a guarda depois do Bearer (token de conta Free = 402; titular e Pro passam)', async (t) => {
  const { ensureOAuthTables } = await import('./lib/oauth/schema.js');
  const { issueTokenPair } = await import('./lib/oauth/tokens.js');
  const { createMcpRouter } = await import('./routes/mcp.js');
  const origem = 'https://dopraxis.vercel.app';
  const anteriores = {};
  for (const [k, v] of Object.entries({ PRAXIS_MCP: '1', PRAXIS_MCP_ACCOUNTS: 'all', PRAXIS_PUBLIC_ORIGIN: origem })) {
    anteriores[k] = process.env[k];
    process.env[k] = v;
  }
  t.after(() => { for (const [k, v] of Object.entries(anteriores)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  const { db, gate } = montar(t, { enforcement: true });
  ensureOAuthTables(db);
  const app = express();
  app.use(express.json());
  app.use('/api/mcp', createMcpRouter({
    controlDb: db, tenant: null, services: {}, now: () => NOW, planGuard: gate.mcpGuard,
    handlePost: (_req, res) => res.json({ ok: true }),
  }));
  const server = await startTestServer(app);
  t.after(async () => { await server.close(); db.close(); });
  const chamar = async (userId) => {
    const { access_token: token } = issueTokenPair(db, { userId, clientId: 'https://ia.exemplo/client.json', scope: 'routine:read', resource: `${origem}/api/mcp`, now: NOW });
    return fetch(server.base + '/api/mcp', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{}' });
  };
  const livre = await chamar('u-free');
  assert.equal(livre.status, 402);
  assert.equal((await livre.json()).code, 'plan_required');
  assert.equal((await chamar('u-pro')).status, 200);
  assert.equal((await chamar('u-owner')).status, 200);
});
