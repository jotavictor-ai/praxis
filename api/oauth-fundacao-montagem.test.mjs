import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { copySandboxApi, SANDBOX_TIME_ZONE } from './test-support/sandboxApi.mjs';

const EXPECTED_SERVICES_KEYS = [
  'tasks',
  'habits',
  'habitLogs',
  'goals',
  'purchases',
  'projects',
  'business',
  'focus',
  'financeReads',
  'crmReads',
  'reviewSummary',
  'buildGovernanceSnapshot',
  'enqueueTextCapture',
  'getLocalDateString',
  'isDemoScope',
  'content',
  'financeLedger',
].sort();

async function startRealServer(t, { mcpEnabled = false } = {}) {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-mcp-montagem-'));
  const apiDir = copySandboxApi(sandbox);
  const port = 19100 + Math.floor(Math.random() * 800);
  const base = `http://127.0.0.1:${port}`;
  const password = 'senha-fundacao-mcp-123';
  const apiKey = 'chave-agente-fundacao-123';
  let log = '';

  const env = {
    ...process.env,
    PRAXIS_ENV_ONLY: '1',
    PORT: String(port),
    HOST: '127.0.0.1',
    PRAXIS_WEB_AUTH: '1',
    PRAXIS_APP_PASSWORD: password,
    FORJA_APP_PASSWORD: password,
    PRAXIS_COOKIE_SECURE: '0',
    FORJA_CALENDAR_SYNC_ENABLED: '0',
    FORJA_API_KEY: apiKey,
    FORJA_TIME_ZONE: SANDBOX_TIME_ZONE,
    OPENAI_API_KEY: '',
    GEMINI_API_KEY: '',
    PRAXIS_CAPTURE_WEBHOOK_SECRET: 'gancho-teste',
    PRAXIS_API_VERSION: 'teste-mcp-fundacao',
    FORJA_TRANSCRIBE_PYTHON: '/bin/false',
    PRAXIS_DATA_DIR: path.join(apiDir, 'data'),
    PRAXIS_PUBLIC_ORIGIN: base,
  };
  if (mcpEnabled) env.PRAXIS_MCP = '1';
  else delete env.PRAXIS_MCP;

  const child = spawn(process.execPath, ['server.js'], {
    cwd: apiDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env,
  });
  child.stdout.on('data', (chunk) => { log += chunk; });
  child.stderr.on('data', (chunk) => { log += chunk; });

  t.after(async () => {
    child.kill('SIGTERM');
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 2000);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
    });
    fs.rmSync(sandbox, { recursive: true, force: true });
  });

  for (let i = 0; i < 80; i += 1) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return { base, password, apiKey, log: () => log };
    } catch {
      // aguardando subida
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`API não subiu:\n${log.slice(-1500)}`);
}

async function loginAsOwner(base, password) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  assert.equal(res.status, 200, 'login do titular falhou');
  const cookie = (res.headers.get('set-cookie') || '').split(';')[0];
  assert.match(cookie, /^praxis_sid=/);
  return cookie;
}

test('F4 (PRAXIS_MCP desligada): rotas novas dão 404 e rotas existentes seguem idênticas', async (t) => {
  const { base, password, apiKey } = await startRealServer(t, { mcpEnabled: false });
  const cookie = await loginAsOwner(base, password);

  const checks = [
    ['GET', '/.well-known/oauth-authorization-server', {}],
    ['GET', '/.well-known/oauth-protected-resource/api/mcp', {}],
    ['POST', '/api/mcp', { authorization: 'Bearer qualquer' }],
    ['GET', '/api/oauth/connections', {}],
    ['GET', '/api/oauth/connections', { cookie }],
    ['POST', '/api/oauth/token', { 'content-type': 'application/x-www-form-urlencoded' }],
  ];

  for (const [method, url, headers] of checks) {
    const res = await fetch(`${base}${url}`, { method, headers });
    assert.equal(res.status, 404, `${method} ${url} deveria dar 404 desligada`);
    assert.equal(res.headers.get('cache-control'), 'no-store', `${method} ${url} sem no-store`);
    assert.deepEqual(await res.json(), { error: 'not_found' }, `${method} ${url} corpo inesperado`);
  }

  // Nada mudou no que já existe
  const tasksByKey = await fetch(`${base}/api/tasks`, {
    headers: { authorization: `Bearer ${apiKey}` },
  });
  assert.equal(tasksByKey.status, 200);

  const tasksBadBearer = await fetch(`${base}/api/tasks`, {
    headers: { authorization: 'Bearer token-qualquer-invalido' },
  });
  assert.equal(tasksBadBearer.status, 401);

  const tasksBySession = await fetch(`${base}/api/tasks`, {
    headers: { cookie },
  });
  assert.equal(tasksBySession.status, 200);

  const projectsBySession = await fetch(`${base}/api/projects`, { headers: { cookie } });
  assert.equal(projectsBySession.status, 200);

  const businessBySession = await fetch(`${base}/api/business/overview`, { headers: { cookie } });
  assert.equal(businessBySession.status, 200);

  // A conta sabe que não pode conectar IA, e a tela nem chama /api/oauth/*
  const me = await (await fetch(`${base}/api/auth/me`, { headers: { cookie } })).json();
  assert.equal(me.user.mcp_enabled, false);
});

test('F4 (PRAXIS_MCP ligada): /api/mcp barra Bearer qualquer com 401, OAuth responde de verdade e rotas de sessão continuam protegidas', async (t) => {
  const { base, password, apiKey } = await startRealServer(t, { mcpEnabled: true });
  const cookie = await loginAsOwner(base, password);

  // Token inventado não passa do portão Bearer do MCP (nunca vira sessão nem chave de agente)
  const mcpRes = await fetch(`${base}/api/mcp`, {
    method: 'POST',
    headers: {
      authorization: 'Bearer pxa_qualquer_coisa_para_provar_bypass_do_middleware',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
  });
  assert.equal(mcpRes.status, 401);
  assert.equal(mcpRes.headers.get('cache-control'), 'no-store');
  assert.match(mcpRes.headers.get('www-authenticate') || '', /resource_metadata="[^"]+\/\.well-known\/oauth-protected-resource\/api\/mcp"/);
  assert.equal((await mcpRes.json()).error, 'invalid_token');

  // A chave de agente também não serve no MCP: lá só vale token OAuth de quem autorizou
  const mcpByKey = await fetch(`${base}/api/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
  });
  assert.equal(mcpByKey.status, 401);

  // Descoberta pública responde
  for (const url of ['/.well-known/oauth-authorization-server', '/.well-known/oauth-protected-resource/api/mcp']) {
    const res = await fetch(`${base}${url}`);
    assert.equal(res.status, 200, `GET ${url} deveria dar 200 ligada`);
  }

  // /api/oauth/token sem cliente: erro OAuth e sem cache
  const tokenRes = await fetch(`${base}/api/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: '',
  });
  assert.equal(tokenRes.status, 401);
  assert.equal(tokenRes.headers.get('cache-control'), 'no-store');
  assert.equal((await tokenRes.json()).error, 'invalid_client');

  // /api/oauth/connections não é pública: anônimo leva 401, chave de agente leva 403 e a sessão do titular lê
  const connAnon = await fetch(`${base}/api/oauth/connections`);
  assert.equal(connAnon.status, 401);
  const connKey = await fetch(`${base}/api/oauth/connections`, { headers: { authorization: `Bearer ${apiKey}` } });
  assert.equal(connKey.status, 403);
  assert.equal((await connKey.json()).code, 'needs_session');
  const connSession = await fetch(`${base}/api/oauth/connections`, { headers: { cookie } });
  assert.equal(connSession.status, 200);
  assert.deepEqual((await connSession.json()).connections, []);

  // O titular é liberado no padrão (PRAXIS_MCP_ACCOUNTS=owner)
  const me = await (await fetch(`${base}/api/auth/me`, { headers: { cookie } })).json();
  assert.equal(me.user.mcp_enabled, true);

  // Nada mudou nas rotas existentes mesmo com PRAXIS_MCP=1
  const tasksByKey = await fetch(`${base}/api/tasks`, {
    headers: { authorization: `Bearer ${apiKey}` },
  });
  assert.equal(tasksByKey.status, 200);

  const tasksBadBearer = await fetch(`${base}/api/tasks`, {
    headers: { authorization: 'Bearer pxa_qualquer_coisa' },
  });
  assert.equal(tasksBadBearer.status, 401);

  const tasksBySession = await fetch(`${base}/api/tasks`, { headers: { cookie } });
  assert.equal(tasksBySession.status, 200);
});

test('F4: server.js monta objeto services com os 15 membros da FROZEN seção 8 e mesmas instâncias das rotas', (t) => {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-mcp-services-'));
  t.after(() => fs.rmSync(sandbox, { recursive: true, force: true }));
  const apiDir = copySandboxApi(sandbox);

  // Espiões na cópia descartável para capturar exatamente o que server.js passa aos roteadores.
  fs.writeFileSync(
    path.join(apiDir, 'routes/mcp.js'),
    `import { Router } from 'express';
export function createMcpRouter(args) {
  globalThis.__mcpArgs = args;
  return Router();
}
`,
  );

  const projectsOrig = fs.readFileSync(path.join(apiDir, 'routes/projects.js'), 'utf8');
  const projectsPatched = projectsOrig.replace(
    'if (!projects || !guidance) throw new TypeError',
    'globalThis.__routeProjects = projects;\n  if (!projects || !guidance) throw new TypeError',
  );
  assert.notEqual(projectsPatched, projectsOrig, 'falha ao instrumentar routes/projects.js');
  fs.writeFileSync(path.join(apiDir, 'routes/projects.js'), projectsPatched);

  const businessOrig = fs.readFileSync(path.join(apiDir, 'routes/business.js'), 'utf8');
  const businessPatched = businessOrig.replace(
    'if (!business) throw new TypeError',
    'globalThis.__routeBusiness = business;\n  if (!business) throw new TypeError',
  );
  assert.notEqual(businessPatched, businessOrig, 'falha ao instrumentar routes/business.js');
  fs.writeFileSync(path.join(apiDir, 'routes/business.js'), businessPatched);

  const probeScript = path.join(sandbox, 'probe.mjs');
  fs.writeFileSync(
    probeScript,
    `import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const apiDir = process.argv[2];
const express = createRequire(path.join(apiDir, 'package.json'))('express');
express.application.listen = function () { return createServer(); };

await import(pathToFileURL(path.join(apiDir, 'server.js')).href);

const args = globalThis.__mcpArgs;
assert.ok(args, 'createMcpRouter não foi chamado pelo server.js');
assert.ok(args.controlDb, 'controlDb ausente');
assert.ok(args.tenant && typeof args.tenant.runAs === 'function', 'tenant.runAs ausente');
assert.equal(typeof args.now, 'function', 'now ausente');

const { services } = args;
assert.deepEqual(Object.keys(services).sort(), ${JSON.stringify(EXPECTED_SERVICES_KEYS)});

// Mesmas instâncias usadas nas rotas existentes
assert.equal(services.projects, globalThis.__routeProjects, 'projects não é a mesma instância da rota');
assert.equal(services.business, globalThis.__routeBusiness, 'business não é a mesma instância da rota');

// Cada função de serviço usada pelas 16 ferramentas existe
const checks = [
  ['tasks.list', services.tasks?.list],
  ['tasks.create', services.tasks?.create],
  ['tasks.update', services.tasks?.update],
  ['tasks.notToday', services.tasks?.notToday],
  ['habits.list', services.habits?.list],
  ['habitLogs.save', services.habitLogs?.save],
  ['goals.list', services.goals?.list],
  ['purchases.create', services.purchases?.create],
  ['projects.list', services.projects?.list],
  ['business.overview', services.business?.overview],
  ['business.createEvent', services.business?.createEvent],
  ['focus.daily', services.focus?.daily],
  ['financeReads.getOverview', services.financeReads?.getOverview],
  ['crmReads.radar', services.crmReads?.radar],
  ['crmReads.goals', services.crmReads?.goals],
  ['reviewSummary', services.reviewSummary],
  ['buildGovernanceSnapshot', services.buildGovernanceSnapshot],
  ['enqueueTextCapture', services.enqueueTextCapture],
  ['getLocalDateString', services.getLocalDateString],
  ['isDemoScope', services.isDemoScope],
];
for (const [name, fn] of checks) {
  assert.equal(typeof fn, 'function', 'serviço ' + name + ' deveria ser function');
}

// Prova de que os ligados às dependências funcionam só com parâmetros das fichas dentro de tenant.runAs
await args.tenant.runAs('legacy', async () => {
  const rev = await services.reviewSummary({ period: 'week' });
  assert.equal(rev.period, 'week');
  assert.ok(rev.blocks && typeof rev.blocks === 'object');

  const gov = await services.buildGovernanceSnapshot({ owner: 'legacy', isDemo: false });
  assert.equal(gov.account.is_legacy, true);

  const cap = services.enqueueTextCapture({ text: 'captura teste fundacao', source: 'mcp' });
  assert.equal(cap.ok, true);
  assert.equal(cap.source, 'mcp');
});

console.log('OK_SERVICES_15');
process.exit(0);
`,
  );

  const run = spawnSync(process.execPath, [probeScript, apiDir], {
    encoding: 'utf8',
    timeout: 30_000,
    env: {
      PATH: process.env.PATH,
      PRAXIS_ENV_ONLY: '1',
      FORJA_CALENDAR_SYNC_ENABLED: '0',
      PRAXIS_DATA_DIR: path.join(apiDir, 'data'),
    },
  });
  assert.ifError(run.error);
  assert.equal(run.status, 0, `probe falhou:\nSTDOUT:\n${run.stdout}\nSTDERR:\n${run.stderr}`);
  assert.match(run.stdout, /OK_SERVICES_15/);
});
