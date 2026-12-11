import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import Database from 'better-sqlite3';
import { createStorageRuntime } from './storage/runtime.js';
import { createTestDb, startTestServer } from './test-support/helpers.mjs';
import { crmFixture } from './test-support/crmFixture.mjs';
import { crmImporter } from './services/crm/import.js';
import { createContentService } from './services/content/index.js';
import { createGamificationService } from './services/routine/gamification.js';
import { createGamificationRouter, MAX_MANUAL_XP } from './routes/gamification.js';
import { registerCaptureRoutes } from './routes/captures.js';
import { initCaptureQueueSchema } from './captureQueue.js';
import { createRequestLog } from './lib/requestLog.js';
import { seedDemoUser } from './scripts/seed-demo-user.mjs';

const apiRoot = path.dirname(fileURLToPath(import.meta.url));

function makeSandboxCopy() {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-mp2-demo-'));
  const apiDir = path.join(sandbox, 'api');
  fs.cpSync(apiRoot, apiDir, {
    recursive: true,
    filter: (src) => {
      const name = path.basename(src);
      return name !== 'node_modules' && name !== '.env' && name !== 'uploads' && name !== 'data' && !/\.db(-shm|-wal)?$/.test(name);
    },
  });
  fs.symlinkSync(fs.realpathSync(path.join(apiRoot, 'node_modules')), path.join(apiDir, 'node_modules'));
  return { sandbox, apiDir, dataDir: path.join(apiDir, 'data') };
}

async function bootSandboxServer(apiDir, { password, apiKey, webhookSecret }) {
  const port = 19100 + Math.floor(Math.random() * 700);
  const base = `http://127.0.0.1:${port}`;
  let logs = '';
  const proc = spawn(process.execPath, ['server.js'], {
    cwd: apiDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      PRAXIS_ENV_ONLY: '1',
      PRAXIS_WEB_AUTH: '1',
      PRAXIS_APP_PASSWORD: password,
      FORJA_APP_PASSWORD: password,
      PRAXIS_COOKIE_SECURE: '0',
      FORJA_CALENDAR_SYNC_ENABLED: '0',
      FORJA_API_KEY: apiKey,
      PRAXIS_CAPTURE_WEBHOOK_SECRET: webhookSecret,
      PRAXIS_CRM_SEND_MODE: 'real',
      PRAXIS_CRM_UAZAPI_URL: 'http://127.0.0.1:19999',
      PRAXIS_CRM_UAZAPI_TOKEN: 'token-apenas-teste',
      PRAXIS_API_VERSION: 'mp2-test',
      PRAXIS_DATA_DIR: path.join(apiDir, 'data'),
    },
  });
  proc.stdout.on('data', (chunk) => { logs += chunk; });
  proc.stderr.on('data', (chunk) => { logs += chunk; });
  for (let i = 0; i < 80; i += 1) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) {
        return { base, proc, getLogs: () => logs };
      }
    } catch { /* aguardando subida */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  proc.kill('SIGTERM');
  throw new Error(`Servidor sandbox não subiu:\n${logs.slice(-1500)}`);
}

async function httpJson(base, method, url, { cookie, key, body, headers = {} } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
      ...(key ? { authorization: `Bearer ${key}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* não JSON */ }
  return {
    status: res.status,
    json,
    headers: res.headers,
    cookie: (res.headers.get('set-cookie') || '').split(';')[0],
  };
}

test('conta demo isolada + seed-demo-user (--reset idempotente) + kill-switch real + governança', async (t) => {
  const { sandbox, apiDir, dataDir } = makeSandboxCopy();
  const ownerPass = `titular-${crypto.randomBytes(6).toString('hex')}`;
  const demoPass = `demo-${crypto.randomBytes(6).toString('hex')}`;
  const apiKey = `chave-${crypto.randomBytes(8).toString('hex')}`;
  const webhookSecret = `wh-${crypto.randomBytes(8).toString('hex')}`;

  const server = await bootSandboxServer(apiDir, { password: ownerPass, apiKey, webhookSecret });
  t.after(() => {
    server.proc.kill('SIGTERM');
    fs.rmSync(sandbox, { recursive: true, force: true });
  });

  // 1. Cria tarefa exclusiva do titular para provar que o demo nunca vê nem apaga
  const ownerLogin = await httpJson(server.base, 'POST', '/api/auth/login', { body: { password: ownerPass } });
  assert.equal(ownerLogin.status, 200);
  assert.equal(ownerLogin.json.user.is_demo, false);
  assert.equal(ownerLogin.json.user.legacy_owner, true);
  const ownerCookie = ownerLogin.cookie;

  const ownerMe = await httpJson(server.base, 'GET', '/api/auth/me', { cookie: ownerCookie });
  assert.equal(ownerMe.status, 200);
  assert.equal(ownerMe.json.user.is_demo, false);
  assert.equal(ownerMe.json.user.legacy_owner, true);

  const ownerTask = await httpJson(server.base, 'POST', '/api/tasks', {
    cookie: ownerCookie,
    body: { title: 'Segredo exclusivo do titular', date: '2026-12-11', category: 'pessoal' },
  });
  assert.equal(ownerTask.status, 201);

  // 2. Roda seed-demo-user.mjs via CLI no sandbox
  const firstSeed = spawnSync(process.execPath, ['scripts/seed-demo-user.mjs'], {
    cwd: apiDir,
    encoding: 'utf8',
    env: {
      ...process.env,
      PRAXIS_DB_DIR: apiDir,
      PRAXIS_DATA_DIR: dataDir,
      PRAXIS_DEMO_PASSWORD: demoPass,
    },
  });
  assert.equal(firstSeed.status, 0, firstSeed.stderr);
  const firstCounts = JSON.parse(firstSeed.stdout.trim().split('\n').at(-1));
  assert.equal(firstCounts.tasks, 8);
  assert.equal(firstCounts.ideas, 4);
  assert.equal(firstCounts.habits, 6);
  assert.ok(firstCounts.habit_logs >= 60);
  assert.equal(firstCounts.focus_sessions, 6);
  assert.equal(firstCounts.finance_accounts, 3);
  assert.equal(firstCounts.finance_transactions, 22);
  assert.equal(firstCounts.biz_clients, 3);
  assert.equal(firstCounts.biz_deals, 6);
  assert.equal(firstCounts.ops_monitors, 4);
  assert.equal(firstCounts.crm_accounts, 12);
  assert.equal(firstCounts.content_cards, 5);
  assert.equal(firstCounts.content_pending_approval, 2);
  assert.equal(firstCounts.goals, 3);
  assert.equal(firstCounts.purchase_items, 4);

  // Re-execução sem --reset não duplica registros
  const secondSeed = seedDemoUser({ controlDbDir: apiDir, dataDir, password: demoPass, reset: false });
  assert.deepEqual(secondSeed.counts, firstCounts);

  // 3. Login na conta demo
  const demoLogin = await httpJson(server.base, 'POST', '/api/auth/login', {
    body: { username: 'demo', password: demoPass },
  });
  assert.equal(demoLogin.status, 200);
  assert.equal(demoLogin.json.user.username, 'demo');
  assert.equal(demoLogin.json.user.is_demo, true);
  assert.equal(demoLogin.json.user.legacy_owner, false);
  const demoCookie = demoLogin.cookie;

  const demoMe = await httpJson(server.base, 'GET', '/api/auth/me', { cookie: demoCookie });
  assert.equal(demoMe.status, 200);
  assert.equal(demoMe.json.user.is_demo, true);
  assert.equal(demoMe.json.user.legacy_owner, false);

  // 4. Isolamento de dados: demo não vê tarefa do titular, vê apenas suas 8 tarefas (+ 4 ideias)
  const demoTasks = await httpJson(server.base, 'GET', '/api/tasks?limit=100', { cookie: demoCookie });
  assert.equal(demoTasks.status, 200);
  assert.equal(demoTasks.json.some((item) => item.title.includes('Segredo exclusivo')), false);
  assert.equal(demoTasks.json.filter((item) => item.category !== 'ideias').length, 8);

  // CRM Radar na conta demo funciona de verdade (sem missing_months e 3 contas esfriando!)
  const demoRadar = await httpJson(server.base, 'GET', '/api/crm/radar', { cookie: demoCookie });
  assert.equal(demoRadar.status, 200);
  assert.deepEqual(demoRadar.json.missing_months, []);
  assert.equal(demoRadar.json.accounts.length, 3);

  // 5. Kill-switch real no backend para a conta demo
  const realCampaign = await httpJson(server.base, 'POST', '/api/crm/campaigns', {
    cookie: demoCookie,
    body: { name: 'Tentativa real na demo', audience: ['carteira'], mode: 'real', template: 'Olá {nome}' },
  });
  assert.equal(realCampaign.status, 403);
  assert.equal(realCampaign.json.error, 'demo_blocked');

  const finSync = await httpJson(server.base, 'POST', '/api/finance/sync', { cookie: demoCookie, body: {} });
  assert.equal(finSync.status, 403);
  assert.equal(finSync.json.code, 'demo_blocked');

  const finPluggy = await httpJson(server.base, 'POST', '/api/finance/ingest/pluggy', {
    cookie: demoCookie,
    body: { accounts: [] },
  });
  assert.equal(finPluggy.status, 403);
  assert.equal(finPluggy.json.code, 'demo_blocked');

  const pushSub = await httpJson(server.base, 'POST', '/api/push/subscriptions', {
    cookie: demoCookie,
    body: { endpoint: 'https://fcm.googleapis.com/fcm/send/demo', keys: { p256dh: 'abc', auth: 'def' } },
  });
  assert.equal(pushSub.status, 403);
  assert.equal(pushSub.json.code, 'demo_blocked');

  const pushTest = await httpJson(server.base, 'POST', '/api/push/test', { cookie: demoCookie, body: {} });
  assert.equal(pushTest.status, 403);
  assert.equal(pushTest.json.code, 'demo_blocked');

  // Áudio na demo (BK1): server.js entrega o escopo demo às rotas de captura; nada vai ao Gemini.
  for (const url of ['/api/transcribe', '/api/captures', '/api/captures/qualquer/retry']) {
    const form = new FormData();
    form.append('audio', new Blob([Buffer.from('RIFF0000WAVE')], { type: 'audio/wav' }), 'voz.wav');
    const res = await fetch(server.base + url, { method: 'POST', headers: { cookie: demoCookie }, body: form });
    assert.equal(res.status, 403, url);
    assert.equal((await res.json()).code, 'demo_blocked', url);
  }

  const demoCal = await httpJson(server.base, 'GET', '/api/calendar/today', { cookie: demoCookie });
  assert.equal(demoCal.status, 200);
  assert.deepEqual(demoCal.json, []);

  // Agent board sintético para demo
  const demoBoard = await httpJson(server.base, 'GET', '/api/ops/agent-board', { cookie: demoCookie });
  assert.equal(demoBoard.status, 200);
  assert.equal(demoBoard.json.available, true);
  assert.equal(demoBoard.json.demo, true);
  assert.equal(demoBoard.json.source, 'demo_sintetico');
  assert.ok(demoBoard.json.queue.length >= 1);

  // 6. Central de Governança (GET /api/ops/governance): 401 anônimo + contrato congelado na demo e titular
  const anonGov = await httpJson(server.base, 'GET', '/api/ops/governance');
  assert.equal(anonGov.status, 401);

  const demoGov = await httpJson(server.base, 'GET', '/api/ops/governance', { cookie: demoCookie });
  assert.equal(demoGov.status, 200);
  assert.match(demoGov.headers.get('cache-control') || '', /private.*no-store/);
  assert.equal(demoGov.json.account.is_demo, true);
  assert.equal(demoGov.json.account.is_legacy, false);
  assert.equal(demoGov.json.auth_posture.agent_auth_mode, 'shared_key_declared_actor');
  assert.deepEqual(demoGov.json.auth_posture.human_approval_enforced, [
    'content.review',
    'crm.dispatch.real',
    'ops.export',
  ]);
  assert.ok(demoGov.json.actors.some((a) => a.id === 'ana' && a.domains.includes('negocios')));
  // Forma nova (BK2, contrato congelado seção 2): conferência parcial, áreas sem ator e rótulo Titular na demo.
  assert.equal(demoGov.json.auth_posture.actor_check, 'partial');
  assert.deepEqual(demoGov.json.unchecked_domains, ['rotina', 'frentes', 'financas_manual']);
  assert.equal(demoGov.json.actors.find((a) => a.id === 'joao').label, 'Titular');
  assert.ok(demoGov.json.actors.every((a) => !a.domains.includes('rotina') && !a.domains.includes('frentes')));
  assert.equal(demoGov.json.pending_approvals.length, 2);
  assert.ok(demoGov.json.pending_approvals.every((p) => p.domain === 'conteudo' && p.stage === 'aprovacao' && p.href.startsWith('/conteudo?peca=')));
  assert.ok(demoGov.json.recent_activity.length >= 10);
  assert.ok(demoGov.json.recent_activity.some((ev) => ev.domain === 'negocios'));
  assert.ok(demoGov.json.recent_activity.some((ev) => ev.domain === 'crm'));
  assert.ok(demoGov.json.recent_activity.some((ev) => ev.domain === 'conteudo'));
  assert.ok(demoGov.json.recent_activity.some((ev) => ev.domain === 'frentes'));

  // Titular também acessa governança com is_legacy = true
  const ownerGov = await httpJson(server.base, 'GET', '/api/ops/governance', { key: apiKey });
  assert.equal(ownerGov.status, 200);
  assert.equal(ownerGov.json.account.owner, 'legacy');
  assert.equal(ownerGov.json.account.is_demo, false);
  assert.equal(ownerGov.json.account.is_legacy, true);
  assert.equal(ownerGov.json.actors.find((a) => a.id === 'joao').label, 'João');

  // Na conta demo, revisar/aprovar uma peça pendente reduz pending_approvals de 2 para 1
  const pendingId = demoGov.json.pending_approvals[0].id;
  const cardDetail = await httpJson(server.base, 'GET', `/api/content/cards/${pendingId}`, { cookie: demoCookie });
  assert.equal(cardDetail.status, 200);
  const approveRes = await httpJson(server.base, 'POST', `/api/content/cards/${pendingId}/approve`, {
    cookie: demoCookie,
    body: { expected_revision: cardDetail.json.revision, comment: 'Aprovado na demonstração' },
  });
  assert.equal(approveRes.status, 200);
  const demoGovAfterApprove = await httpJson(server.base, 'GET', '/api/ops/governance', { cookie: demoCookie });
  assert.equal(demoGovAfterApprove.json.pending_approvals.length, 1);

  // 7. --reset reinicializa o banco demo (apagando mutação feita na demo) sem afetar o titular
  const extraDemoTask = await httpJson(server.base, 'POST', '/api/tasks', {
    cookie: demoCookie,
    body: { title: 'Tarefa temporária da visita', date: '2026-12-11', category: 'pessoal' },
  });
  assert.equal(extraDemoTask.status, 201);

  const resetRun = spawnSync(process.execPath, ['scripts/seed-demo-user.mjs', '--reset'], {
    cwd: apiDir,
    encoding: 'utf8',
    env: {
      ...process.env,
      PRAXIS_DB_DIR: apiDir,
      PRAXIS_DATA_DIR: dataDir,
      PRAXIS_DEMO_PASSWORD: demoPass,
    },
  });
  assert.equal(resetRun.status, 0, resetRun.stderr);
  const resetCounts = JSON.parse(resetRun.stdout.trim().split('\n').at(-1));
  assert.deepEqual(resetCounts, firstCounts);

  // Sessão antiga da demo foi revogada no --reset e tarefa do titular segue intacta
  const oldSessionCheck = await httpJson(server.base, 'GET', '/api/auth/me', { cookie: demoCookie });
  assert.equal(oldSessionCheck.status, 401);
  const ownerTasksAfter = await httpJson(server.base, 'GET', '/api/tasks?limit=100', { cookie: ownerCookie });
  assert.equal(ownerTasksAfter.json.some((item) => item.title === 'Segredo exclusivo do titular'), true);
});

test('crmImporter grava o ator real (atlas) no recibo e nos eventos de importação', async (t) => {
  const fixture = crmFixture('sqlite');
  t.after(fixture.close);
  const importer = crmImporter(fixture.storage, () => new Date('2026-12-11T10:00:00.000Z'));

  await fixture.as('titular', async () => {
    const payload = {
      dry_run: false,
      empresas: [
        { id: 'emp-atlas-1', trade_name: 'Farmácia Atlas Teste', normalized_cnpj: '00000099000199', na_carteira: 1 },
      ],
    };
    const result = await importer(payload, false, undefined, 'atlas');
    assert.equal(result.receipt.actor, 'atlas');
    const events = await fixture.storage.crmEvents.list();
    assert.equal(events.length, 1);
    assert.equal(events[0].kind, 'importado');
    assert.equal(events[0].actor, 'atlas');

    // Default retrocompatível permanece 'ana' quando actor não é passado
    const fallback = await importer({
      dry_run: false,
      empresas: [
        { id: 'emp-ana-2', trade_name: 'Farmácia Padrão', normalized_cnpj: '00000088000188', na_carteira: 1 },
      ],
    }, false);
    assert.equal(fallback.receipt.actor, 'ana');
  });
});

test('webhook /api/webhooks/capture-text usa comparação segura e rejeita segredo inválido ou tamanho diferente', async (t) => {
  const prevSecret = process.env.PRAXIS_CAPTURE_WEBHOOK_SECRET;
  const secret = 'segredo-webhook-timing-safe-2026';
  process.env.PRAXIS_CAPTURE_WEBHOOK_SECRET = secret;
  t.after(() => {
    if (prevSecret === undefined) delete process.env.PRAXIS_CAPTURE_WEBHOOK_SECRET;
    else process.env.PRAXIS_CAPTURE_WEBHOOK_SECRET = prevSecret;
  });

  const db = createTestDb();
  initCaptureQueueSchema(db);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-wh-'));
  const app = express();
  app.use(express.json());
  registerCaptureRoutes(app, { db, apiDir: tmpDir, isDemoScope: () => false });
  const server = await startTestServer(app);
  t.after(async () => {
    await server.close();
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const shortWrong = await httpJson(server.base, 'POST', '/api/webhooks/capture-text', {
    headers: { authorization: 'Bearer curto' },
    body: { text: 'não deve entrar' },
  });
  assert.equal(shortWrong.status, 401);
  assert.equal(shortWrong.json.code, 'webhook_unauthorized');

  const sameLenWrong = await httpJson(server.base, 'POST', '/api/webhooks/capture-text', {
    headers: { authorization: `Bearer ${'x'.repeat(secret.length)}` },
    body: { text: 'não deve entrar' },
  });
  assert.equal(sameLenWrong.status, 401);
  assert.equal(sameLenWrong.json.code, 'webhook_unauthorized');

  const valid = await httpJson(server.base, 'POST', '/api/webhooks/capture-text', {
    headers: { authorization: `Bearer ${secret}` },
    body: { text: 'captura autenticada via webhook' },
  });
  assert.equal(valid.status, 201);
  assert.equal(valid.json.ok, true);
});

test('POST /api/gamification/add-xp aplica teto de segurança (5000) e aceita valores válidos', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-gam-cap-'));
  const dbPath = path.join(dir, 'gam.db');
  const boot = new Database(dbPath);
  const { initializeDatabase } = await import('./lib/dbInit.js');
  initializeDatabase(boot);
  boot.close();

  const runtime = createStorageRuntime({ engine: 'sqlite', currentOwner: () => 'legacy', sqlite: { pathFor: () => dbPath } });
  const gamification = createGamificationService({ storage: runtime.storage, getLocalDateString: () => '2026-12-11' });
  const app = express();
  app.use(express.json());
  app.use('/api/gamification', createGamificationRouter({ gamification }));
  const server = await startTestServer(app);
  t.after(async () => {
    await server.close();
    await runtime.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const over = await httpJson(server.base, 'POST', '/api/gamification/add-xp', {
    body: { amount: MAX_MANUAL_XP + 1, reason: 'abuso' },
  });
  assert.equal(over.status, 400);
  assert.equal(over.json.code, 'xp_limit_exceeded');

  const huge = await httpJson(server.base, 'POST', '/api/gamification/add-xp', {
    body: { amount: 1e12, reason: 'injeção' },
  });
  assert.equal(huge.status, 400);

  const ok = await httpJson(server.base, 'POST', '/api/gamification/add-xp', {
    body: { amount: 150, reason: 'conclusão válida' },
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.xp_total, 150);
});

test('content.detail() expõe approved_revision, approved_at e approval_invalidated após edição pós-aprovação', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-content-rev-'));
  const dbPath = path.join(dir, 'content.db');
  const boot = new Database(dbPath);
  const { initializeDatabase } = await import('./lib/dbInit.js');
  initializeDatabase(boot);
  boot.close();

  const runtime = createStorageRuntime({ engine: 'sqlite', currentOwner: () => 'legacy', sqlite: { pathFor: () => dbPath } });
  let tick = Date.parse('2026-12-11T10:00:00.000Z');
  const content = createContentService({
    storage: runtime.storage,
    tasks: { create: async () => ({ status: 201, body: { id: 't1' } }) },
    now: () => { tick += 1000; return new Date(tick); },
  });
  t.after(async () => {
    await runtime.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const card = await content.create({ title: 'Peça auditada', profile: 'jotav.sg', format: 'reels', origin: 'briefing' }, 'iris');
  await content.move(card.id, { stage: 'roteiro', expected_revision: 0 }, 'athena');
  await content.move(card.id, { stage: 'aprovacao', expected_revision: 1 }, 'athena');

  const beforeApprove = await content.detail(card.id, 'joao');
  assert.equal(beforeApprove.approved, false);
  assert.equal(beforeApprove.approved_revision, null);
  assert.equal(beforeApprove.approved_at, null);
  assert.equal(beforeApprove.approval_invalidated, false);

  await content.review(card.id, 'approve', { expected_revision: 2, comment: 'Pode produzir' }, 'joao');
  const afterApprove = await content.detail(card.id, 'joao');
  assert.equal(afterApprove.approved, true);
  assert.equal(afterApprove.approved_revision, 3);
  assert.ok(afterApprove.approved_at);
  assert.equal(afterApprove.approval_invalidated, false);

  // Edição posterior invalida a aprovação na revisão 3
  await content.edit(card.id, { expected_revision: 3, script_text: 'Texto alterado depois da aprovação.' }, 'athena');
  const afterEdit = await content.detail(card.id, 'joao');
  assert.equal(afterEdit.approved, false);
  assert.equal(afterEdit.revision, 4);
  assert.equal(afterEdit.approved_revision, 3);
  assert.equal(afterEdit.approved_at, afterApprove.approved_at);
  assert.equal(afterEdit.approval_invalidated, true);
});

test('requestLog inclui actor sanitizado e scope (legacy, demo, prefixo) sem vazar valores inválidos', async (t) => {
  const lines = [];
  const app = express();
  app.use(createRequestLog({ version: 'test-log', write: (line) => lines.push(line) }));
  app.use((req, _res, next) => {
    if (req.headers['x-test-mode'] === 'demo') {
      req.praxisOwner = 'abcdef1234567890';
      req.praxisAuth = { type: 'session', user: { is_demo: true } };
    } else if (req.headers['x-test-mode'] === 'beta') {
      req.praxisOwner = '1234567890abcdef';
      req.praxisAuth = { type: 'session', user: { is_demo: false } };
    } else {
      req.praxisOwner = 'legacy';
      req.praxisAuth = { type: 'api_key', user: { is_demo: false } };
    }
    next();
  });
  app.get('/api/ops/governance', (_req, res) => res.json({ ok: true }));
  const server = await startTestServer(app);
  t.after(server.close);

  await httpJson(server.base, 'GET', '/api/ops/governance', { headers: { 'x-praxis-actor': 'Atlas' } });
  await httpJson(server.base, 'GET', '/api/ops/governance', { headers: { 'x-test-mode': 'demo', 'x-praxis-actor': 'invalido <script>' } });
  await httpJson(server.base, 'GET', '/api/ops/governance', { headers: { 'x-test-mode': 'beta' } });

  const entries = lines.map((l) => JSON.parse(l.replace(/^\[req\] /, '')));
  assert.equal(entries[0].route, '/api/ops/governance');
  assert.equal(entries[0].actor, 'atlas');
  assert.equal(entries[0].scope, 'legacy');

  assert.equal(entries[1].actor, undefined);
  assert.equal(entries[1].scope, 'demo');

  assert.equal(entries[2].scope, '12345678');
});
