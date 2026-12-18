/**
 * FROZEN LF2/3 seção 5 com a revisão do Argos (12.1, 12.2, 12.14) no server.js DE VERDADE: sobe a API numa cópia
 * isolada (banco novo, sem segredo, sem rede) duas vezes, com PRAXIS_PLAN_ENFORCEMENT=1 e sem ele.
 * Ligado: a conta Free recebe 402 em cada linha da seção 5 (inclusive com maiúscula e barra final), a conta Pro
 * passa na voz e não no CRM, o MCP barra por ferramenta. Titular (sessão) e chave dos agentes nunca 402.
 * Desligado: ninguém recebe 402 (produção sem a chave não muda).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { acceptTermsOver } from './test-support/terms.mjs';
import { issueTokenPair } from './lib/oauth/tokens.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const ORIGEM = 'https://onepraxis.app';
const PASS_A = `a-${Math.random().toString(36).slice(2)}-senha`;
const PASS_B = `b-${Math.random().toString(36).slice(2)}-senha`;
const API_KEY = `chave-${Math.random().toString(36).slice(2)}`;

// Rotas de plano para contas de clientes (CRM, Infra, Governance e Agent Board são exclusivas do titular: 404).
const ROTAS_DONO = [
  ['GET', '/api/crm/summary', 'crm'],
  ['POST', '/api/crm/accounts', 'crm'],
  ['POST', '/API/CRM/accounts', 'crm'],
  ['POST', '/api/crm/accounts/', 'crm'],
  ['GET', '/api/infra/overview', 'business'],
  ['GET', '/api/ops/governance', 'governance'],
  ['GET', '/API/OPS/GOVERNANCE/', 'governance'],
  ['GET', '/api/ops/agent-board', 'governance'],
];
const ROTAS = [
  ['GET', '/api/content/cards', 'content'],
  ['GET', '/api/business/clients', 'business'],
  ['GET', '/api/Business/', 'business'],
  ['GET', '/api/business/money/summary', 'business'],
  ['POST', '/api/captures', 'voice'],
  ['POST', '/api/captures/c1/retry', 'voice'],
  ['POST', '/Api/Captures/c1/Retry/', 'voice'],
  ['POST', '/api/transcribe', 'voice'],
  ['POST', '/api/parse-voice', 'voice', { text: 'comprar pão amanhã' }],
  ['POST', '/api/finance/ingest/pluggy', 'finance_full'],
  ['GET', '/api/insights/weekly', 'reviews_smart'],
  ['GET', '/API/Insights/Avoidance', 'reviews_smart'],
  ['POST', '/api/oauth/requests/pedido-1/decision', 'mcp', { approve: true }],
];
const PRO_TEM = new Set(['voice', 'mcp', 'finance_full', 'reviews_smart']);

let sandbox;
const servidores = {};

async function subir(nome, extraEnv) {
  const apiDir = path.join(sandbox, nome, 'api');
  fs.cpSync(here, apiDir, {
    recursive: true,
    filter: (src) => {
      const base = path.basename(src);
      return base !== 'node_modules' && base !== '.env' && base !== 'uploads' && base !== 'data' && !/\.db(-shm|-wal)?$/.test(base);
    },
  });
  fs.symlinkSync(fs.realpathSync(path.join(here, 'node_modules')), path.join(apiDir, 'node_modules'));
  // Faixa própria: os outros testes que sobem o server.js usam 19000-19900 e 20000-30000.
  const port = 31000 + Math.floor(Math.random() * 2000);
  const ctx = { apiDir, base: `http://127.0.0.1:${port}`, log: '' };
  ctx.proc = spawn(process.execPath, ['server.js'], {
    cwd: apiDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      PORT: String(port),
      HOST: '127.0.0.1',
      PRAXIS_WEB_AUTH: '1',
      PRAXIS_APP_PASSWORD: PASS_A,
      FORJA_APP_PASSWORD: PASS_A,
      PRAXIS_COOKIE_SECURE: '0',
      FORJA_CALENDAR_SYNC_ENABLED: '0',
      FORJA_API_KEY: API_KEY,
      PRAXIS_API_VERSION: 'teste-portao',
      FORJA_TRANSCRIBE_PYTHON: '/bin/false',
      PRAXIS_DATA_DIR: path.join(apiDir, 'data'),
      PRAXIS_MCP: '1',
      PRAXIS_MCP_ACCOUNTS: 'all',
      PRAXIS_PUBLIC_ORIGIN: ORIGEM,
      ...extraEnv,
      // Nunca abrir os arquivos de configuração da VPS (segredos, chave do Gemini): só o env acima. Depois do extraEnv
      // para nada sobrescrever.
      PRAXIS_ENV_ONLY: '1',
      GEMINI_API_KEY: '',
    },
  });
  ctx.proc.stdout.on('data', (chunk) => { ctx.log += chunk; });
  ctx.proc.stderr.on('data', (chunk) => { ctx.log += chunk; });
  for (let i = 0; i < 100; i += 1) {
    try { if ((await fetch(`${ctx.base}/api/health`)).ok) break; } catch { /* ainda subindo */ }
    await new Promise((resolve) => setTimeout(resolve, 150));
    if (i === 99) throw new Error(`API ${nome} não subiu:\n${ctx.log.slice(-1500)}`);
  }
  const made = spawnSync(process.execPath, ['scripts/create-user.mjs', 'Bia.Teste', 'Bia'], {
    cwd: apiDir, env: { PATH: process.env.PATH, PRAXIS_ENV_ONLY: '1', PRAXIS_DATA_DIR: path.join(apiDir, 'data'), PRAXIS_NEW_USER_PASSWORD: PASS_B }, encoding: 'utf8',
  });
  assert.equal(made.status, 0, made.stderr);
  ctx.owner = (await call(ctx, 'POST', '/api/auth/login', { body: { password: PASS_A } })).cookie;
  const bia = await call(ctx, 'POST', '/api/auth/login', { body: { username: 'bia.teste', password: PASS_B } });
  assert.equal(bia.status, 200, bia.text);
  ctx.bia = bia.cookie;
  ctx.biaId = bia.json.user.id;
  await acceptTermsOver(ctx.base, ctx.bia);
  return ctx;
}

async function call(ctx, method, url, { cookie, key, bearer, body } = {}) {
  const res = await fetch(ctx.base + url, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
      ...(key ? { authorization: `Bearer ${key}` } : {}),
      ...(bearer ? { authorization: `Bearer ${bearer}`, accept: 'application/json, text/event-stream' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* corpo não é JSON */ }
  return { status: res.status, json, text, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}

const corpo = (method, body) => (method === 'GET' ? undefined : (body ?? {}));

function gravarPlano(ctx, campos) {
  const db = new Database(path.join(ctx.apiDir, 'praxis.db'));
  try {
    const sets = Object.keys(campos).map((k) => `${k} = @${k}`).join(', ');
    db.prepare(`UPDATE praxis_users SET ${sets} WHERE id = @id`).run({ ...campos, id: ctx.biaId });
  } finally { db.close(); }
}

function tokenMcp(ctx, userId) {
  const db = new Database(path.join(ctx.apiDir, 'praxis.db'));
  try {
    return issueTokenPair(db, {
      userId, clientId: 'https://ia.exemplo/client.json', resource: `${ORIGEM}/api/mcp`, now: Date.now(),
      scope: 'routine:read routine:write business:read business:write crm:read governance:read finance:read',
    }).access_token;
  } finally { db.close(); }
}

async function ferramenta(ctx, token, nome) {
  return call(ctx, 'POST', '/api/mcp', {
    bearer: token,
    body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: nome, arguments: {} } },
  });
}

test('o servidor de teste sobe só com o env do teste (PRAXIS_ENV_ONLY=1), sem abrir arquivo da VPS', () => {
  const fonte = fs.readFileSync(new URL(import.meta.url), 'utf8');
  assert.match(fonte, /PRAXIS_ENV_ONLY: '1',\n      GEMINI_API_KEY: '',/);
});

test.before(async () => {
  sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-portao-'));
  const [ligado, desligado] = await Promise.all([
    subir('ligado', { PRAXIS_PLAN_ENFORCEMENT: '1' }),
    subir('desligado', {}),
  ]);
  servidores.ligado = ligado;
  servidores.desligado = desligado;
});

test.after(() => {
  for (const ctx of Object.values(servidores)) ctx.proc?.kill('SIGTERM');
  if (sandbox) fs.rmSync(sandbox, { recursive: true, force: true });
});

test('12.2 (F23-2) ligado: conta Free recebe 402 em cada rota da seção 5, com maiúscula e barra final', async () => {
  const ctx = servidores.ligado;
  for (const [method, url, entitlement, body] of ROTAS) {
    const res = await call(ctx, method, url, { cookie: ctx.bia, body: corpo(method, body) });
    assert.equal(res.status, 402, `${method} ${url}: ${res.status} ${res.text.slice(0, 160)}`);
    assert.equal(res.json.code, 'plan_required', url);
    assert.equal(res.json.entitlement, entitlement, url);
  }
  // Rotas exclusivas do dono respondem 404 (nunca 402) para qualquer conta não-legacy.
  for (const [method, url, , body] of ROTAS_DONO) {
    const res = await call(ctx, method, url, { cookie: ctx.bia, body: corpo(method, body) });
    assert.equal(res.status, 404, `${method} ${url}: ${res.status} ${res.text.slice(0, 160)}`);
  }
  // Livres continuam livres para a Free.
  for (const [method, url, body] of [['GET', '/api/tasks'], ['GET', '/api/captures'], ['POST', '/api/captures/text', { text: 'ideia' }],
    ['GET', '/api/finance/overview'], ['POST', '/api/oauth/requests/pedido-1/decision', { approve: false }]]) {
    const res = await call(ctx, method, url, { cookie: ctx.bia, body: corpo(method, body) });
    assert.notEqual(res.status, 402, `${method} ${url}`);
  }
});

test('ligado: titular (sessão) e chave dos agentes nunca 402, em qualquer método e caixa', async () => {
  const ctx = servidores.ligado;
  for (const [method, url, , body] of [...ROTAS, ...ROTAS_DONO]) {
    for (const metodo of [method, 'GET', 'POST', 'DELETE']) {
      for (const who of [{ cookie: ctx.owner }, { key: API_KEY }]) {
        const res = await call(ctx, metodo, url, { ...who, body: corpo(metodo, body) });
        assert.notEqual(res.status, 402, `${who.key ? 'chave' : 'titular'} ${metodo} ${url}`);
      }
    }
  }
  assert.equal((await call(ctx, 'GET', '/api/crm/summary', { key: API_KEY })).status, 200);
  assert.equal((await call(ctx, 'GET', '/api/tasks', { key: API_KEY })).status, 200);
});

test('ligado: conta Pro passa na voz, revisões, finanças completas e consentimento, e não no CRM nem negócios', async () => {
  const ctx = servidores.ligado;
  gravarPlano(ctx, { plan: 'pro', plan_status: 'active', paid_until: new Date(Date.now() + 20 * 864e5).toISOString(), had_paid_plan: 1 });
  try {
    for (const [method, url, entitlement, body] of ROTAS) {
      const res = await call(ctx, method, url, { cookie: ctx.bia, body: corpo(method, body) });
      if (PRO_TEM.has(entitlement)) assert.notEqual(res.status, 402, `${method} ${url}`);
      else assert.equal(res.status, 402, `${method} ${url}`);
    }
    for (const [method, url, , body] of ROTAS_DONO) {
      const res = await call(ctx, method, url, { cookie: ctx.bia, body: corpo(method, body) });
      assert.equal(res.status, 404, `Pro ${method} ${url}`);
    }
  } finally {
    gravarPlano(ctx, { plan: null, plan_status: null, paid_until: null, had_paid_plan: 0 });
  }
});

test('12.1 (F23-1) ligado: MCP do server.js barra por ferramenta; titular abre tudo', async () => {
  const ctx = servidores.ligado;
  const owner = (await call(ctx, 'GET', '/api/auth/me', { cookie: ctx.owner })).json.user.id;
  const daBia = tokenMcp(ctx, ctx.biaId);
  const doTitular = tokenMcp(ctx, owner);
  const free = await ferramenta(ctx, daBia, 'praxis.tasks.list');
  assert.equal(free.status, 402, free.text.slice(0, 200));
  assert.equal(free.json.entitlement, 'mcp');
  gravarPlano(ctx, { plan: 'pro', plan_status: 'active', paid_until: new Date(Date.now() + 20 * 864e5).toISOString(), had_paid_plan: 1 });
  try {
    assert.notEqual((await ferramenta(ctx, daBia, 'praxis.tasks.list')).status, 402);
    for (const nome of ['praxis.crm.radar', 'praxis.business.events.create', 'praxis.business.overview', 'praxis.governance.status']) {
      assert.equal((await ferramenta(ctx, daBia, nome)).status, 402, nome);
    }
    for (const nome of ['praxis.tasks.list', 'praxis.crm.radar', 'praxis.business.events.create', 'praxis.governance.status']) {
      assert.notEqual((await ferramenta(ctx, doTitular, nome)).status, 402, `titular ${nome}`);
    }
  } finally {
    gravarPlano(ctx, { plan: null, plan_status: null, paid_until: null, had_paid_plan: 0 });
  }
});

test('desligado (produção sem a chave): ninguém recebe 402, nem a Free nem o MCP', async () => {
  const ctx = servidores.desligado;
  for (const [method, url, , body] of ROTAS) {
    for (const who of [{ cookie: ctx.bia }, { cookie: ctx.owner }, { key: API_KEY }]) {
      const res = await call(ctx, method, url, { ...who, body: corpo(method, body) });
      assert.notEqual(res.status, 402, `${method} ${url}`);
    }
  }
  const token = tokenMcp(ctx, ctx.biaId);
  assert.notEqual((await ferramenta(ctx, token, 'praxis.crm.radar')).status, 402);
});

test('12.17 webhook do Asaas no server.js: público (sem sessão), 503 com a cobrança desligada, 413 acima de 64 KB', async () => {
  for (const ctx of Object.values(servidores)) {
    const pequeno = await call(ctx, 'POST', '/api/billing/webhook/asaas', { body: { id: 'evt_1', event: 'PAYMENT_CONFIRMED' } });
    assert.equal(pequeno.status, 503, pequeno.text.slice(0, 200));
    assert.equal(pequeno.json.code, 'billing_disabled');
    // 70 KB passa no express.json global (100 KB); só o parser de 64 KB montado antes dele recusa.
    const grande = await call(ctx, 'POST', '/API/Billing/Webhook/Asaas', { body: { id: 'evt_2', event: 'PAYMENT_CONFIRMED', lixo: 'x'.repeat(70 * 1024) } });
    assert.equal(grande.status, 413, grande.text.slice(0, 200));
  }
});

test('regressão com enforcement LIGADO: senha do titular entra; chave dos agentes e titular leem tarefas, CRM e negócios com 200', async () => {
  const ctx = servidores.ligado;
  const login = await call(ctx, 'POST', '/api/auth/login', { body: { password: PASS_A } });
  assert.equal(login.status, 200, login.text.slice(0, 200));
  assert.equal(login.json.user.legacy_owner, true);
  const me = await call(ctx, 'GET', '/api/auth/me', { cookie: login.cookie });
  assert.equal(me.json.user.access.plan, 'interno');
  assert.equal(me.json.user.access.enforced, true);
  for (const url of ['/api/tasks', '/api/crm/summary', '/api/business/overview', '/api/business/clients', '/api/content/cards', '/api/ops/governance']) {
    for (const who of [{ key: API_KEY }, { cookie: login.cookie }]) {
      const res = await call(ctx, 'GET', url, who);
      assert.equal(res.status, 200, `${who.key ? 'chave' : 'titular'} ${url}: ${res.status} ${res.text.slice(0, 160)}`);
    }
  }
});
