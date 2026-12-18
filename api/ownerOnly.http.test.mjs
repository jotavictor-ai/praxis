/**
 * Fase C — Unidade 1: separar o que é do João (só conta legacy).
 * Painel de agentes (/api/ops/agent-board, /api/ops/governance), Infra (/api/infra/*),
 * CRM da RCA e campanhas de WhatsApp (/api/crm/*): qualquer conta que não seja legacy
 * (incluindo Business ativa, Free e Demo) recebe 404 (nunca 402 nem 403).
 * Lista de rotas extraída diretamente dos routers Express de CRM e Infra.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import Database from 'better-sqlite3';
import { startSandboxApi } from './test-support/sandboxApi.mjs';
import { acceptTermsOver } from './test-support/terms.mjs';
import { createCrmRouter } from './routes/crm.js';
import { createInfraRouter } from './routes/infra.js';

const PASS_OWNER = 'senha-titular-fase-c-u1';
const PASS_BIZ = 'senha-convidada-biz-u1';
const PASS_FREE = 'senha-convidada-free-u1';
const API_KEY = 'chave-agentes-fase-c-u1';

/** Extrai todos os pares [method, path] de um router Express, trocando :param por valor concreto. */
function extractRouterRoutes(router, mountPrefix) {
  const routes = [];
  for (const layer of router.stack || []) {
    if (!layer.route) continue;
    const rawPaths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
    const methods = Object.entries(layer.route.methods || {})
      .filter(([, enabled]) => Boolean(enabled))
      .map(([m]) => m.toUpperCase());
    for (const rawPath of rawPaths) {
      const concrete = String(rawPath).replace(/:([A-Za-z0-9_]+)/g, 'item-teste');
      const fullPath = `${mountPrefix}${concrete === '/' ? '' : concrete}`;
      for (const method of methods) {
        routes.push([method, fullPath]);
      }
    }
  }
  return routes;
}

function collectOwnerOnlyRoutes() {
  const crmRouter = createCrmRouter({
    storage: {},
    channel: { mode: () => 'simulado', send: async () => ({ ok: true }) },
  });
  const infraRouter = createInfraRouter({ infra: {} });
  const crmRoutes = extractRouterRoutes(crmRouter, '/api/crm');
  const infraRoutes = extractRouterRoutes(infraRouter, '/api/infra');
  return {
    crmRoutes,
    infraRoutes,
    opsRoutes: [
      ['GET', '/api/ops/agent-board'],
      ['GET', '/api/ops/governance'],
    ],
    caseVariants: [
      ['GET', '/API/CRM/summary/'],
      ['POST', '/API/CRM/campaigns/'],
      ['GET', '/API/INFRA/overview/'],
      ['GET', '/API/OPS/AGENT-BOARD/'],
      ['GET', '/API/OPS/GOVERNANCE/'],
    ],
  };
}

async function call(base, method, url, { cookie, key, actor, body } = {}) {
  const sendBody = body !== undefined ? body : (['POST', 'PUT', 'PATCH'].includes(method) ? {} : undefined);
  const res = await fetch(base + url, {
    method,
    headers: {
      ...(sendBody !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
      ...(key ? { authorization: `Bearer ${key}` } : {}),
      ...(actor ? { 'x-praxis-actor': actor } : {}),
    },
    body: sendBody !== undefined ? JSON.stringify(sendBody) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* não JSON */ }
  return {
    status: res.status,
    json,
    text,
    cookie: (res.headers.get('set-cookie') || '').split(';')[0],
  };
}

function setAccountPlan(apiDir, userId, fields) {
  const db = new Database(path.join(apiDir, 'praxis.db'));
  try {
    const sets = Object.keys(fields).map((k) => `${k} = @${k}`).join(', ');
    db.prepare(`UPDATE praxis_users SET ${sets} WHERE id = @id`).run({ ...fields, id: userId });
  } finally {
    db.close();
  }
}

async function setupServer(t, { enforcement }) {
  const api = await startSandboxApi({
    apiKey: API_KEY,
    password: PASS_OWNER,
    prefix: `praxis-pc-c-u1-${enforcement ? 'on' : 'off'}-`,
    env: {
      GEMINI_API_KEY: '',
      PRAXIS_PLAN_ENFORCEMENT: enforcement ? '1' : '0',
      PRAXIS_PUBLIC_DEMO: '1',
    },
  });
  t.after(api.stop);

  for (const [username, displayName, password] of [
    ['cliente.biz', 'Cliente Business', PASS_BIZ],
    ['cliente.free', 'Cliente Free', PASS_FREE],
  ]) {
    const made = spawnSync(process.execPath, ['scripts/create-user.mjs', username, displayName], {
      cwd: api.apiDir,
      env: {
        PATH: process.env.PATH,
        PRAXIS_ENV_ONLY: '1',
        PRAXIS_DATA_DIR: path.join(api.apiDir, 'data'),
        PRAXIS_NEW_USER_PASSWORD: password,
      },
      encoding: 'utf8',
    });
    assert.equal(made.status, 0, made.stderr);
  }

  const ownerLogin = await call(api.base, 'POST', '/api/auth/login', { body: { password: PASS_OWNER } });
  assert.equal(ownerLogin.status, 200);
  const bizLogin = await call(api.base, 'POST', '/api/auth/login', { body: { username: 'cliente.biz', password: PASS_BIZ } });
  assert.equal(bizLogin.status, 200);
  const freeLogin = await call(api.base, 'POST', '/api/auth/login', { body: { username: 'cliente.free', password: PASS_FREE } });
  assert.equal(freeLogin.status, 200);
  const demoRes = await call(api.base, 'POST', '/api/auth/demo', { body: {} });
  assert.equal(demoRes.status, 201, demoRes.text);

  await acceptTermsOver(api.base, bizLogin.cookie);
  await acceptTermsOver(api.base, freeLogin.cookie);

  setAccountPlan(api.apiDir, bizLogin.json.user.id, {
    plan: 'business',
    plan_status: 'active',
    paid_until: new Date(Date.now() + 30 * 864e5).toISOString(),
    had_paid_plan: 1,
  });

  return {
    base: api.base,
    ownerCookie: ownerLogin.cookie,
    bizCookie: bizLogin.cookie,
    freeCookie: freeLogin.cookie,
    demoCookie: demoRes.cookie,
  };
}

test('parametrizacao extrai todas as rotas reais dos routers de CRM e Infra', () => {
  const { crmRoutes, infraRoutes, opsRoutes } = collectOwnerOnlyRoutes();
  assert.ok(crmRoutes.length >= 25, `esperado >= 25 rotas em /api/crm, veio ${crmRoutes.length}`);
  assert.ok(crmRoutes.some(([m, p]) => m === 'POST' && p === '/api/crm/campaigns'), 'inclui campanhas de WhatsApp');
  assert.ok(crmRoutes.some(([m, p]) => m === 'POST' && p === '/api/crm/inbound'), 'inclui inbound WhatsApp');
  assert.ok(infraRoutes.length >= 5, `esperado >= 5 rotas em /api/infra, veio ${infraRoutes.length}`);
  assert.equal(opsRoutes.length, 2);
});

for (const enforcement of [true, false]) {
  test(`enforcement=${enforcement ? '1' : '0'}: convidada Business, Free e Demo recebem 404 em todas as rotas exclusivas do dono; titular e chave seguem ok`, async (t) => {
    const ctx = await setupServer(t, { enforcement });
    const { crmRoutes, infraRoutes, opsRoutes, caseVariants } = collectOwnerOnlyRoutes();
    const allOwnerOnlyRoutes = [...crmRoutes, ...infraRoutes, ...opsRoutes, ...caseVariants];

    // 1. Convidada Business: TODAS as rotas exclusivas do dono devolvem 404 (nunca 402, 403 ou 200).
    for (const [method, url] of allOwnerOnlyRoutes) {
      const res = await call(ctx.base, method, url, { cookie: ctx.bizCookie });
      assert.equal(
        res.status,
        404,
        `Business ${method} ${url} deveria ser 404, veio ${res.status}: ${res.text.slice(0, 160)}`,
      );
      assert.equal(res.json?.error, 'not_found', `${method} ${url}`);
    }

    // 2. Convidada Free e Demo: também recebem 404 (nunca 402 nem 403) nessas rotas.
    const sampleRoutes = [
      ['GET', '/api/crm/summary'],
      ['GET', '/api/crm/accounts'],
      ['POST', '/api/crm/campaigns'],
      ['GET', '/api/crm/dispatch/health'],
      ['GET', '/api/infra/overview'],
      ['GET', '/api/infra/monitors'],
      ['POST', '/api/infra/ingest/argos'],
      ['GET', '/api/ops/agent-board'],
      ['GET', '/api/ops/governance'],
    ];
    for (const [label, cookie] of [['Free', ctx.freeCookie], ['Demo', ctx.demoCookie]]) {
      for (const [method, url] of sampleRoutes) {
        const res = await call(ctx.base, method, url, { cookie });
        assert.equal(
          res.status,
          404,
          `${label} ${method} ${url} deveria ser 404, veio ${res.status}: ${res.text.slice(0, 160)}`,
        );
      }
    }

    // 3. Convidada Business continua usando normalmente Negócios e Conteúdo.
    const bizOverview = await call(ctx.base, 'GET', '/api/business/overview', { cookie: ctx.bizCookie });
    assert.equal(bizOverview.status, 200, bizOverview.text);
    const bizContent = await call(ctx.base, 'GET', '/api/content/cards', { cookie: ctx.bizCookie });
    assert.equal(bizContent.status, 200, bizContent.text);

    // 4. Regressão: conta do João (sessão legacy) e chave dos agentes seguem funcionando normalmente.
    const ownerCrm = await call(ctx.base, 'POST', '/api/crm/accounts', {
      cookie: ctx.ownerCookie,
      body: { name: 'Farmácia Exclusiva João' },
    });
    assert.equal(ownerCrm.status, 201, ownerCrm.text);

    for (const [label, auth] of [['Titular', { cookie: ctx.ownerCookie }], ['Chave', { key: API_KEY }]]) {
      for (const url of [
        '/api/crm/summary',
        '/api/crm/accounts',
        '/api/crm/campaigns',
        '/api/crm/dispatch/health',
        '/api/infra/overview',
        '/api/infra/monitors',
        '/api/ops/agent-board',
        '/api/ops/governance',
      ]) {
        const res = await call(ctx.base, 'GET', url, auth);
        assert.equal(res.status, 200, `${label} GET ${url}: ${res.status} ${res.text.slice(0, 160)}`);
      }
    }

    // Chave do Argos consegue gravar em /api/infra/ingest/argos.
    const argosRes = await call(ctx.base, 'POST', '/api/infra/ingest/argos', {
      key: API_KEY,
      actor: 'argos',
      body: {
        generated_at: new Date().toISOString(),
        monitors: [{ key: 'site:regressao', kind: 'site', name: 'Site Teste', expected_every_minutes: 60 }],
        readings: [{ monitor_key: 'site:regressao', status: 'ok', summary: 'ok', checked_at: new Date().toISOString() }],
      },
    });
    assert.equal(argosRes.status, 200, argosRes.text);

    // Busca global: titular acha conta CRM, convidada Business nunca recebe tipo crm_account.
    const ownerSearch = await call(ctx.base, 'GET', '/api/search?q=Exclusiva', { cookie: ctx.ownerCookie });
    assert.equal(ownerSearch.status, 200);
    assert.ok(ownerSearch.json.results.some((r) => r.type === 'crm_account'));

    const bizSearch = await call(ctx.base, 'GET', '/api/search?q=Exclusiva', { cookie: ctx.bizCookie });
    assert.equal(bizSearch.status, 200);
    assert.equal(bizSearch.json.results.some((r) => r.type === 'crm_account'), false);
  });
}
