/**
 * FROZEN LF2/3 seção 5 com a revisão do Argos (12.1, 12.2, 12.14): portão de plano no servidor.
 * Aqui o portão roda montado por roteador como em server.js (roteadores falsos): matriz plano × rota ligada e
 * desligada, maiúscula e barra final, titular e chave nunca 402, só leitura, falha aberta, MCP por ferramenta pelo
 * router de verdade e a cota da PraxIA. As montagens do server.js de verdade: planGate.server.test.mjs.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import express from 'express';
import { createApiAuthMiddleware, createSession, initAuthSchema } from './praxisAuth.js';
import { TERMS_VERSION } from './lib/legal.js';
import { MCP_TOOL_ENTITLEMENTS, PLAN_GATE_MAP, createPlanGate, mcpEntitlementsFor } from './lib/planGate.js';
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
  ['POST /api/captures', 'voice'],
  ['POST /api/captures/:id/retry', 'voice'],
  ['/api/transcribe', 'voice'],
  ['/api/parse-voice', 'voice'],
  ['/api/finance/ingest', 'finance_full'],
  ['/api/insights/weekly', 'reviews_smart'],
  ['/api/insights/avoidance', 'reviews_smart'],
  ['POST /api/oauth/requests/:id/decision (approve)', 'mcp'],
  ['/api/mcp', 'mcp'],
];
// 12.1: ferramentas do MCP com direito de domínio (as demais exigem só `mcp`).
const FERRAMENTAS_FIXAS = {
  'praxis.crm.radar': 'crm',
  'praxis.business.overview': 'business',
  'praxis.business.events.create': 'business',
  'praxis.governance.status': 'governance',
  'praxis.business.clients.list': 'business',
  'praxis.business.deals.list': 'business',
  'praxis.content.list': 'content',
  'praxis.content.create': 'content',
  'praxis.content.move': 'content',
};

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
  // 12.2 (F23-2): o Express casa sem diferenciar maiúscula e aceita barra final; o portão tem de casar igual.
  ['POST', '/API/CRM/accounts', 'crm'],
  ['GET', '/api/Business/', 'business'],
  ['POST', '/api/crm/accounts/', 'crm'],
  ['GET', '/Api/Ops/Governance/', 'governance'],
  ['POST', '/API/CAPTURES/c1/RETRY', 'voice'],
  ['POST', '/api/Parse-Voice/', 'voice'],
  ['POST', '/API/OAUTH/requests/pedido-1/DECISION', 'mcp', { approve: true }],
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

const responder = (req, res) => res.json({ ok: true, plan: req.praxisAccess?.effective_plan ?? null });
const roteador = () => { const router = express.Router(); router.use(responder); return router; };

/** Mesmas montagens de server.js (12.2), com roteadores falsos no lugar dos de domínio. */
function montarComoOServidor(app, gate) {
  const { requireEntitlement } = gate;
  app.use(gate.attach);
  app.use('/api/oauth/requests/:id/decision', requireEntitlement('mcp', { when: (req) => req.method === 'POST' && req.body?.approve === true }));
  app.use('/api/oauth', roteador());
  app.use(['/api/ops/governance', '/api/ops/agent-board'], requireEntitlement('governance'));
  app.use('/api/business/money', requireEntitlement('business'), roteador());
  app.use('/api/business', requireEntitlement('business'), roteador());
  app.use('/api/content', requireEntitlement('content'), roteador());
  app.use('/api/crm', requireEntitlement('crm'), roteador());
  app.use('/api/infra', requireEntitlement('business'), roteador());
  app.use('/api/finance/ingest', requireEntitlement('finance_full'));
  app.post(['/api/captures', '/api/captures/:id/retry'], requireEntitlement('voice'));
  app.use(['/api/transcribe', '/api/parse-voice'], requireEntitlement('voice'));
  app.use(['/api/insights/weekly', '/api/insights/avoidance'], requireEntitlement('reviews_smart'));
  app.use(responder);
}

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
  montarComoOServidor(app, gate);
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

test('mutação: a lista do contrato e as ferramentas do MCP são exatamente as listas fixas do teste', () => {
  assert.deepEqual(PLAN_GATE_MAP.map((row) => [...row]), MAPA_FIXO);
  assert.deepEqual({ ...MCP_TOOL_ENTITLEMENTS }, FERRAMENTAS_FIXAS);
  assert.deepEqual(mcpEntitlementsFor({ method: 'tools/call', params: { name: 'praxis.tasks.list' } }), ['mcp']);
  assert.deepEqual(mcpEntitlementsFor([
    { method: 'tools/call', params: { name: 'praxis.tasks.list' } },
    { method: 'tools/call', params: { name: 'praxis.crm.radar' } },
    { method: 'tools/call', params: { name: 'praxis.business.events.create' } },
  ]), ['mcp', 'crm', 'business']);
  assert.deepEqual(mcpEntitlementsFor({ method: 'tools/call', params: { name: 'praxis.finance.overview' } }), ['mcp']);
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

test('A234-2 falha fechada: erro ao ler a conta dá 503 plan_check_unavailable na rota com portão; isentos passam', async (t) => {
  let leituras = 0;
  const quebrado = () => { leituras += 1; throw new Error('banco fora'); };
  const { call } = await servir(t, { enforcement: true, findAccount: quebrado });
  for (const [metodo, rota] of [['GET', '/api/crm/summary'], ['POST', '/api/captures'], ['GET', '/API/Business/'], ['POST', '/api/oauth/requests/r1/decision']]) {
    const res = await call('free', metodo, rota, metodo === 'POST' ? { approve: true } : undefined);
    assert.equal(res.status, 503, `${metodo} ${rota}`);
    assert.equal(res.json.code, 'plan_check_unavailable', `${metodo} ${rota}`);
  }
  // Rota sem portão e decisão que recusa não dependem da leitura.
  assert.equal((await call('free', 'GET', '/api/tasks')).status, 200);
  assert.equal((await call('free', 'POST', '/api/oauth/requests/r1/decision', { approve: false })).status, 200);
  // Titular, chave e demo são isentos antes da leitura.
  const antes = leituras;
  for (const ator of ['interno', 'chave', 'demo']) {
    assert.equal((await call(ator, 'GET', '/api/crm/summary')).status, 200, ator);
    assert.equal((await call(ator, 'POST', '/api/captures')).status, 200, ator);
  }
  assert.equal(leituras, antes, 'isento não lê a conta');
});

test('A234-2 com enforcement desligado a falha de leitura não muda nada', async (t) => {
  const { call } = await servir(t, { enforcement: false, findAccount: () => { throw new Error('banco fora'); } });
  assert.equal((await call('free', 'GET', '/api/crm/summary')).status, 200);
  assert.equal((await call('free', 'POST', '/api/captures')).status, 200);
});

test('MCP sem enforcement: a decisão do portão nem consulta a conta', () => {
  let consultas = 0;
  const gate = createPlanGate({ findAccount: () => { consultas += 1; return { id: 'u-free' }; }, enforcement: () => false });
  assert.equal(gate.mcpDenial({ id: 'u-free' }, { method: 'tools/call', params: { name: 'praxis.crm.radar' } }), null);
  assert.equal(consultas, 0);
});

test('cota da PraxIA por plano entra no modelRequestBudget só com enforcement', () => {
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

test('12.1 (F23-1) MCP de verdade, por ferramenta e a cada chamada: Free barrado; Pro abre rotina mas não CRM/negócios; titular abre tudo', async (t) => {
  const { ensureOAuthTables } = await import('./lib/oauth/schema.js');
  const { issueTokenPair } = await import('./lib/oauth/tokens.js');
  const { createMcpRouter } = await import('./routes/mcp.js');
  const origem = 'https://onepraxis.app';
  const anteriores = {};
  for (const [k, v] of Object.entries({ PRAXIS_MCP: '1', PRAXIS_MCP_ACCOUNTS: 'all', PRAXIS_PUBLIC_ORIGIN: origem })) {
    anteriores[k] = process.env[k];
    process.env[k] = v;
  }
  t.after(() => { for (const [k, v] of Object.entries(anteriores)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  let ligado = true;
  const db = new Database(':memory:');
  initAuthSchema(db);
  ensureOAuthTables(db);
  const insert = db.prepare(`INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, onboarding_status,
    terms_version, terms_accepted_at, plan, plan_status, paid_until, had_paid_plan) VALUES (?, ?, 'x', ?, ?, 'done', ?, ?, ?, ?, ?, ?)`);
  const aceite = [TERMS_VERSION, new Date(NOW).toISOString()];
  insert.run('u-owner', 'jota', 'Jota', 1, ...aceite, 'free', 'canceled', vencidoHa30, 1);
  insert.run('u-free', 'livre', 'Livre', 0, ...aceite, null, null, null, 0);
  insert.run('u-pro', 'pro', 'Pro', 0, ...aceite, 'pro', 'active', futuro, 1);
  let quebrado = false;
  const lerConta = db.prepare('SELECT * FROM praxis_users WHERE id = ?');
  const findAccount = (id) => { if (quebrado) throw new Error('banco fora'); return lerConta.get(id); };
  const gate = createPlanGate({ findAccount, enforcement: () => ligado, now: () => NOW });
  let chegou = 0;
  const app = express();
  app.use(express.json());
  app.use('/api/mcp', createMcpRouter({
    controlDb: db, tenant: null, services: {}, now: () => NOW, planGate: gate,
    handlePost: (_req, res) => { chegou += 1; res.json({ ok: true }); },
  }));
  const server = await startTestServer(app);
  t.after(async () => { await server.close(); db.close(); });
  // Token emitido ANTES de qualquer mudança de plano: o portão confere a conta a cada chamada.
  const tokens = {};
  for (const userId of ['u-owner', 'u-free', 'u-pro']) {
    tokens[userId] = issueTokenPair(db, { userId, clientId: 'https://ia.exemplo/client.json',
      scope: 'routine:read routine:write business:read business:write crm:read governance:read finance:read', resource: `${origem}/api/mcp`, now: NOW }).access_token;
  }
  const ferramenta = async (userId, nome) => {
    const res = await fetch(server.base + '/api/mcp', {
      method: 'POST',
      headers: { authorization: `Bearer ${tokens[userId]}`, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: nome, arguments: {} } }),
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const livre = await ferramenta('u-free', 'praxis.tasks.list');
  assert.equal(livre.status, 402);
  assert.equal(livre.json.entitlement, 'mcp');
  assert.equal(livre.json.required_plan, 'pro');
  assert.equal((await ferramenta('u-pro', 'praxis.tasks.list')).status, 200);
  assert.equal((await ferramenta('u-pro', 'praxis.finance.overview')).status, 200, 'finanças básicas são livres');
  for (const [nome, direito] of Object.entries(FERRAMENTAS_FIXAS)) {
    const barrada = await ferramenta('u-pro', nome);
    assert.equal(barrada.status, 402, nome);
    assert.equal(barrada.json.entitlement, direito, nome);
    assert.equal(barrada.json.required_plan, 'business', nome);
  }
  // Lote com uma ferramenta proibida é barrado inteiro.
  const lote = await fetch(server.base + '/api/mcp', {
    method: 'POST',
    headers: { authorization: `Bearer ${tokens['u-pro']}`, 'content-type': 'application/json' },
    body: JSON.stringify([
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'praxis.tasks.list', arguments: {} } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'praxis.crm.radar', arguments: {} } },
    ]),
  });
  assert.equal(lote.status, 402);
  for (const nome of ['praxis.tasks.list', ...Object.keys(FERRAMENTAS_FIXAS)]) {
    assert.equal((await ferramenta('u-owner', nome)).status, 200, `titular ${nome}`);
  }
  // A conta perde o plano depois de o token ser emitido: a próxima chamada já é barrada.
  db.prepare("UPDATE praxis_users SET plan = 'free', paid_until = NULL WHERE id = 'u-pro'").run();
  assert.equal((await ferramenta('u-pro', 'praxis.tasks.list')).status, 402);
  // A234-2: leitura da conta falhou: 503 plan_check_unavailable para a conta comum; o titular segue.
  quebrado = true;
  const semLeitura = await ferramenta('u-pro', 'praxis.tasks.list');
  assert.equal(semLeitura.status, 503);
  assert.equal(semLeitura.json.code, 'plan_check_unavailable');
  assert.equal((await ferramenta('u-owner', 'praxis.crm.radar')).status, 200);
  quebrado = false;
  // Sem enforcement: tudo passa.
  ligado = false;
  assert.equal((await ferramenta('u-free', 'praxis.crm.radar')).status, 200);
  assert.ok(chegou > 0);
});
