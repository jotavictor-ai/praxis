/**
 * Unidade B5 · Repetição (idempotência 120s), tradução dos 6 formatos de erro e auditoria (FROZEN §4, §8):
 * - Janela de 120 s em memória nas 4 escritas (captures.add_text, purchases.add, business.events.create, tasks.create)
 *   pela chave (conta, cliente, ferramenta, hash da entrada normalizada)
 * - 6 formatos de erro normalizados em { error: { code, message, retryable } } com isError: true;
 *   transaction_contention é retryable: true
 * - praxis_mcp_audit grava id, ts, user_id, client_id, tool, status, ms, rid sem corpo nem token,
 *   e apaga registros com mais de 90 dias na própria escrita, no máximo uma vez por hora.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import Database from 'better-sqlite3';
import { initAuthSchema, LEGACY_OWNER } from './praxisAuth.js';
import { initializeDatabase } from './lib/dbInit.js';
import { initCaptureQueueSchema, enqueueTextCapture } from './captureQueue.js';
import { initPurchaseSchema } from './purchaseList.js';
import { initFinanceSchema } from './finance.js';
import { initProjectsSchema } from './projects.js';
import { initContinuityGuidanceSchema } from './continuityGuidance.js';
import { initTaskCalendarQueueSchema } from './lib/taskCalendarQueue.js';
import { initDayRolloverSchema } from './lib/dayRollover.js';
import { initBusinessSchema } from './lib/businessSchema.js';
import { initBusinessMoneySchema } from './lib/businessMoneySchema.js';
import { initInfraSchema } from './lib/infraSchema.js';
import { initCrmSchema } from './lib/crmSchema.js';
import { initContentSchema } from './lib/contentSchema.js';
import { createTenantDb } from './lib/tenantDb.js';
import { createStorageRuntime } from './storage/runtime.js';
import { StorageError, TransactionContentionError } from './storage/contract.js';
import { BusinessError } from './services/business/rules.js';
import { createTasksService } from './services/routine/tasks.js';
import { createHabitsService, createHabitLogsService } from './services/routine/habits.js';
import { createGoalsService } from './services/routine/goals.js';
import { createFocusService } from './services/routine/focusWellness.js';
import { createPurchasesService } from './services/purchases.js';
import { createProjectsService } from './services/personal/projects.js';
import { createBusinessService } from './services/business/index.js';
import { createFinanceReadsService } from './services/finance/reads.js';
import { crmReads as createCrmReadsService } from './services/crm/read.js';
import { reviewSummary } from './services/reviewSummary.js';
import { buildGovernanceSnapshot } from './services/governance.js';
import { ensureOAuthTables } from './lib/oauth/schema.js';
import { issueTokenPair } from './lib/oauth/tokens.js';
import { createRequestLog } from './lib/requestLog.js';
import { createMcpRouter } from './routes/mcp.js';
import { startTestServer } from './test-support/helpers.mjs';
import { acceptTermsInDb } from './test-support/terms.mjs';

const ORIGIN = 'https://dopraxis.vercel.app';
const RESOURCE = `${ORIGIN}/api/mcp`;
const CLIENT_A = 'https://ia-a.exemplo/client.json';
const CLIENT_B = 'https://ia-b.exemplo/client.json';
const TODAY = '2026-12-11';
const BASE_NOW_MS = Date.parse('2026-12-11T15:00:00.000Z');

function withEnv(t, entries) {
  const prev = {};
  for (const [key, value] of Object.entries(entries)) {
    prev[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

function prepareSchema(target) {
  initializeDatabase(target);
  initCaptureQueueSchema(target);
  initPurchaseSchema(target);
  initFinanceSchema(target);
  initProjectsSchema(target);
  initContinuityGuidanceSchema(target);
  initTaskCalendarQueueSchema(target);
  initDayRolloverSchema(target);
  initBusinessSchema(target);
  initBusinessMoneySchema(target);
  initInfraSchema(target);
  initCrmSchema(target);
  initContentSchema(target);
}

async function setupResilienceHarness(t, { serviceOverrides = {} } = {}) {
  withEnv(t, {
    PRAXIS_MCP: '1',
    PRAXIS_MCP_ACCOUNTS: 'all',
    PRAXIS_PUBLIC_ORIGIN: ORIGIN,
  });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-mcp-b5-'));
  const controlDbPath = path.join(tmpDir, 'control.db');
  const memberDbPath = path.join(tmpDir, 'user-2.db');

  const controlDb = new Database(controlDbPath);
  prepareSchema(controlDb);
  initAuthSchema(controlDb);
  ensureOAuthTables(controlDb);
  controlDb.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('owner-1', 'jota', 'hash-1', 'João Victor', 1, 0);
  controlDb.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('user-2', 'maria', 'hash-2', 'Maria', 0, 0);
  acceptTermsInDb(controlDb, 'user-2'); // conta inserida por SQL nasce sem o aceite (FROZEN 12.10)

  const memberDb = new Database(memberDbPath);
  prepareSchema(memberDb);

  const tenant = createTenantDb({
    bootDb: controlDb,
    open: (ownerKey) => {
      if (ownerKey === LEGACY_OWNER) return controlDb;
      if (ownerKey === 'user-2') return memberDb;
      throw new Error(`Conta desconhecida: ${ownerKey}`);
    },
  });

  const storageRuntime = createStorageRuntime({
    engine: 'sqlite',
    currentOwner: tenant.currentUserId,
    sqlite: {
      pathFor: (owner) => (owner === LEGACY_OWNER ? controlDbPath : memberDbPath),
      prepare: (owner) => { tenant.dbFor(owner); },
    },
  });

  let currentNow = BASE_NOW_MS;
  const now = () => currentNow;
  const setNow = (ms) => { currentNow = ms; };

  const getLocalDateString = () => TODAY;
  const addDaysLocal = (ymd, delta) => {
    const [y, m, d] = ymd.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + delta, 12, 0, 0)).toISOString().slice(0, 10);
  };
  const stripPriorityPrefix = (title) => String(title || '').replace(/^\s*P\d+\s*(?:[—–-]|:|\.)\s*/i, '').trim() || String(title || '').trim();
  const HABIT_OUTCOMES = new Set(['done', 'skipped']);
  const SKIP_REASONS = new Set(['time', 'energy', 'context', 'other']);
  const dateClock = () => new Date(currentNow);

  const baseServices = {
    tasks: createTasksService({
      storage: storageRuntime.storage,
      getLocalDateString,
      addDaysLocal,
      stripPriorityPrefix,
      SKIP_REASONS,
      calendarEnabled: () => false,
      now: dateClock,
    }),
    habits: createHabitsService({ storage: storageRuntime.storage, getLocalDateString, stripPriorityPrefix, now: dateClock }),
    habitLogs: createHabitLogsService({ storage: storageRuntime.storage, HABIT_OUTCOMES, SKIP_REASONS, now: dateClock }),
    goals: createGoalsService({ storage: storageRuntime.storage, getLocalDateString, now: dateClock }),
    purchases: createPurchasesService({ storage: storageRuntime.storage, now: dateClock }),
    projects: createProjectsService({ storage: storageRuntime.storage, now: dateClock, today: getLocalDateString }),
    business: createBusinessService({ storage: storageRuntime.storage, today: getLocalDateString, now: dateClock }),
    focus: createFocusService({ storage: storageRuntime.storage, now: dateClock }),
    financeReads: createFinanceReadsService({ storage: storageRuntime.storage, now: dateClock }),
    crmReads: createCrmReadsService(storageRuntime.storage, dateClock),
    reviewSummary: ({ period = 'week', date, source, today } = {}) =>
      reviewSummary(storageRuntime.storage, { period, date: date ?? TODAY, source, today: today ?? TODAY }),
    buildGovernanceSnapshot: ({ owner, isDemo = false } = {}) =>
      buildGovernanceSnapshot({ storage: storageRuntime.storage, owner, isDemo }),
    enqueueTextCapture: (payload) => enqueueTextCapture(tenant.db, payload),
    getLocalDateString,
    isDemoScope: () => false,
  };

  const services = { ...baseServices, ...serviceOverrides };

  await tenant.runAs(LEGACY_OWNER, async () => {
    controlDb.prepare(`
      INSERT INTO biz_clients (id, slug, name, kind, status, created_date, updated_date)
      VALUES ('cli-1', 'rede-alfa', 'Rede Alfa', 'empresa', 'ativo', '2026-12-01', '2026-12-11')
    `).run();
    controlDb.prepare(`
      INSERT INTO biz_deals (id, slug, client_id, title, type, category, stage, money_confirmed, created_date, updated_date)
      VALUES ('deal-1', 'bot-alfa', 'cli-1', 'Bot Alfa', 'servico_recorrente', 'agente_ia', 'operacao', 0, '2026-12-01', '2026-12-11')
    `).run();
  });

  tenant.seal();

  const app = express();
  app.use(createRequestLog({ version: 'test-b5', write: () => {} }));
  app.use(express.json());
  app.use('/api/mcp', createMcpRouter({ controlDb, tenant, services, now }));
  const server = await startTestServer(app);

  t.after(async () => {
    await server.close();
    storageRuntime.close();
    tenant.closeAll();
    memberDb.close();
    controlDb.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const issue = (userId, clientId = CLIENT_A, scope = 'routine:read routine:write business:read business:write finance:read') =>
    issueTokenPair(controlDb, { userId, clientId, scope, resource: RESOURCE, now: currentNow }).access_token;

  const callTool = async (token, name, args = {}, { requestId } = {}) => {
    const res = await fetch(`${server.base}/api/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(requestId ? { 'x-request-id': requestId } : {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    let data = null;
    const rawContent = json?.result?.content?.[0]?.text;
    if (typeof rawContent === 'string') {
      try { data = JSON.parse(rawContent); } catch { data = rawContent; }
    }
    return { status: res.status, headers: res.headers, json, data, isError: Boolean(json?.result?.isError) };
  };

  return { controlDb, memberDb, now, setNow, issue, callTool };
}

test('B5: janela de repetição de 120s evita duplicação nas 4 escritas, isola por conta/cliente e expira após 120s', async (t) => {
  const { controlDb, memberDb, now, setNow, issue, callTool } = await setupResilienceHarness(t);
  const ownerA = issue('owner-1', CLIENT_A);
  const ownerB = issue('owner-1', CLIENT_B);
  const memberA = issue('user-2', CLIENT_A);

  // 1. captures.add_text repetido em 120s devolve o mesmo capture_id e só cria 1 registro
  const cap1 = await callTool(ownerA, 'praxis.captures.add_text', { text: 'Ideia de captura repetida' });
  const cap2 = await callTool(ownerA, 'praxis.captures.add_text', { text: '  Ideia de captura repetida  ' });
  assert.equal(cap1.isError, false, JSON.stringify(cap1.data));
  assert.equal(cap2.isError, false);
  assert.equal(cap2.data.capture.capture_id, cap1.data.capture.capture_id);
  assert.equal(controlDb.prepare('SELECT COUNT(*) FROM capture_queue').pluck().get(), 1);

  // Outro cliente ou outra conta com o mesmo texto NÃO reaproveita o cache
  const capOtherClient = await callTool(ownerB, 'praxis.captures.add_text', { text: 'Ideia de captura repetida' });
  assert.notEqual(capOtherClient.data.capture.capture_id, cap1.data.capture.capture_id);
  assert.equal(controlDb.prepare('SELECT COUNT(*) FROM capture_queue').pluck().get(), 2);

  const capOtherUser = await callTool(memberA, 'praxis.captures.add_text', { text: 'Ideia de captura repetida' });
  assert.notEqual(capOtherUser.data.capture.capture_id, cap1.data.capture.capture_id);
  assert.equal(memberDb.prepare('SELECT COUNT(*) FROM capture_queue').pluck().get(), 1);

  // 2. purchases.add com chaves em ordem diferente bate na mesma chave normalizada
  const pur1 = await callTool(ownerA, 'praxis.purchases.add', { title: 'Teclado mecânico', horizon: 'short', notes: 'ABNT2' });
  const pur2 = await callTool(ownerA, 'praxis.purchases.add', { notes: 'ABNT2', horizon: 'short', title: 'Teclado mecânico' });
  assert.equal(pur1.isError, false);
  assert.equal(pur2.data.item.id, pur1.data.item.id);
  assert.equal(controlDb.prepare('SELECT COUNT(*) FROM purchase_items').pluck().get(), 1);

  // 3. business.events.create repetido em 120s não duplica evento
  const ev1 = await callTool(ownerA, 'praxis.business.events.create', {
    entity_type: 'deal', entity_id: 'bot-alfa', kind: 'nota', summary: 'Cliente confirmou reunião', date: TODAY,
  });
  const ev2 = await callTool(ownerA, 'praxis.business.events.create', {
    date: TODAY, summary: 'Cliente confirmou reunião', kind: 'nota', entity_id: 'bot-alfa', entity_type: 'deal',
  });
  assert.equal(ev1.isError, false);
  assert.equal(ev2.data.event.id, ev1.data.event.id);
  assert.equal(controlDb.prepare('SELECT COUNT(*) FROM biz_events').pluck().get(), 1);

  // 4. tasks.create repetido em 120s devolve o mesmo resultado (inclusive se a tarefa já tiver sido concluída nesse intervalo)
  const task1 = await callTool(ownerA, 'praxis.tasks.create', { title: 'Fechar unidade B5', date: TODAY });
  const task2 = await callTool(ownerA, 'praxis.tasks.create', { date: TODAY, title: 'Fechar unidade B5' });
  assert.equal(task1.isError, false);
  assert.equal(task2.data.task.id, task1.data.task.id);
  assert.equal(controlDb.prepare('SELECT COUNT(*) FROM tasks').pluck().get(), 1);

  // Após 120 segundos, a janela expira e nova chamada volta a gravar
  setNow(now() + 120_000);
  const capAfter = await callTool(ownerA, 'praxis.captures.add_text', { text: 'Ideia de captura repetida' });
  assert.equal(capAfter.isError, false);
  assert.notEqual(capAfter.data.capture.capture_id, cap1.data.capture.capture_id);
  assert.equal(controlDb.prepare('SELECT COUNT(*) FROM capture_queue').pluck().get(), 3);
});

test('B5: os seis formatos de erro viram { error: { code, message, retryable } } com isError e transaction_contention é retryable', async (t) => {
  const { issue, callTool } = await setupResilienceHarness(t, {
    serviceOverrides: {
      financeReads: {
        getOverview: async () => {
          throw Object.assign(new Error('Filtro financeiro inválido'), { status: 400, code: 'finance_bad_input' });
        },
      },
      goals: {
        list: async () => {
          throw new TransactionContentionError(new Error('SQLITE_BUSY'));
        },
      },
      projects: {
        list: async () => {
          throw new StorageError('storage_read_failed', 'Detalhe interno de disco /root/secret.db');
        },
      },
      enqueueTextCapture: () => ({ ok: false, error: 'Text too short', code: 'text_empty' }),
    },
  });
  const tok = issue('owner-1');

  // 1. Envelope { status, body } (ex.: tarefa inexistente 404)
  const f1 = await callTool(tok, 'praxis.tasks.set_status', { id: 'nao-existe', status: 'completed' });
  assert.equal(f1.isError, true);
  assert.equal(f1.data.error.code, 'not_found');
  assert.equal(typeof f1.data.error.message, 'string');
  assert.equal(f1.data.error.retryable, false);

  // 2. BusinessError lançado (ex.: entity_not_found em negócios)
  const f2 = await callTool(tok, 'praxis.business.events.create', {
    entity_type: 'deal', entity_id: 'deal-inexistente', kind: 'nota', summary: 'Teste',
  });
  assert.equal(f2.isError, true);
  assert.equal(f2.data.error.code, 'entity_not_found');
  assert.equal(f2.data.error.retryable, false);

  // 3. Erro com .status lançado (finanças)
  const f3 = await callTool(tok, 'praxis.finance.overview', {});
  assert.equal(f3.isError, true);
  assert.equal(f3.data.error.code, 'finance_bad_input');
  assert.equal(f3.data.error.retryable, false);

  // 4. { ok: false, error, code } devolvido (captura)
  const f4 = await callTool(tok, 'praxis.captures.add_text', { text: 'Texto válido para cair no mock' });
  assert.equal(f4.isError, true);
  assert.equal(f4.data.error.code, 'text_empty');
  assert.equal(f4.data.error.retryable, false);

  // 5. Validação zod estrita (entrada inválida)
  const f5 = await callTool(tok, 'praxis.tasks.list', { date: 'data-errada' });
  assert.equal(f5.isError, true);
  assert.equal(f5.data.error.code, 'invalid_input');
  assert.equal(f5.data.error.retryable, false);

  // 6a. TransactionContentionError -> retryable: true
  const f6a = await callTool(tok, 'praxis.goals.list', {});
  assert.equal(f6a.isError, true);
  assert.equal(f6a.data.error.code, 'transaction_contention');
  assert.equal(f6a.data.error.retryable, true);

  // 6b. StorageError genérico -> retryable: false, sem vazar caminho interno
  const f6b = await callTool(tok, 'praxis.projects.list', {});
  assert.equal(f6b.isError, true);
  assert.equal(f6b.data.error.code, 'storage_read_failed');
  assert.equal(f6b.data.error.retryable, false);
  assert.equal(f6b.data.error.message.includes('/root/secret'), false);

  // Sanity check direto do BusinessError importado
  assert.ok(new BusinessError(403, 'actor_forbidden', 'proibido') instanceof BusinessError);
});

test('B5: praxis_mcp_audit grava colunas sem corpo/token e apaga > 90 dias na escrita, no máximo 1x por hora', async (t) => {
  const { controlDb, now, setNow, issue, callTool } = await setupResilienceHarness(t);
  const tok = issue('owner-1', CLIENT_A, 'routine:read routine:write');

  // Semear 1 linha com 91 dias (deve ser apagada) e 1 linha com 89 dias (deve ficar)
  const ts91d = new Date(BASE_NOW_MS - 91 * 24 * 60 * 60 * 1000).toISOString();
  const ts89d = new Date(BASE_NOW_MS - 89 * 24 * 60 * 60 * 1000).toISOString();
  const insertAudit = controlDb.prepare(
    'INSERT INTO praxis_mcp_audit (id, ts, user_id, client_id, tool, status, ms, rid) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  insertAudit.run('old-91d', ts91d, 'owner-1', CLIENT_A, 'praxis.tasks.list', 'ok', 5, 'rid-old-91');
  insertAudit.run('keep-89d', ts89d, 'owner-1', CLIENT_A, 'praxis.tasks.list', 'ok', 5, 'rid-keep-89');

  const secretBodyText = 'TEXTO-CONFIDENCIAL-QUE-NAO-PODE-IR-PARA-AUDITORIA';
  const r1 = await callTool(tok, 'praxis.captures.add_text', { text: secretBodyText }, { requestId: 'req-audit-0001' });
  assert.equal(r1.isError, false);

  // Também testar 403 insufficient_scope na auditoria
  const rForbidden = await callTool(tok, 'praxis.finance.overview', {}, { requestId: 'req-audit-0002' });
  assert.equal(rForbidden.status, 403);

  const rowsAfterFirst = controlDb.prepare('SELECT * FROM praxis_mcp_audit ORDER BY ts ASC').all();
  assert.equal(rowsAfterFirst.some((r) => r.id === 'old-91d'), false, 'registro > 90 dias deveria ter sido apagado');
  assert.equal(rowsAfterFirst.some((r) => r.id === 'keep-89d'), true, 'registro <= 90 dias deve permanecer');

  const capAudit = rowsAfterFirst.find((r) => r.rid === 'req-audit-0001');
  assert.ok(capAudit, 'chamada bem-sucedida deve gerar auditoria');
  assert.equal(capAudit.user_id, 'owner-1');
  assert.equal(capAudit.client_id, CLIENT_A);
  assert.equal(capAudit.tool, 'praxis.captures.add_text');
  assert.equal(capAudit.status, 'ok');
  assert.equal(typeof capAudit.ms, 'number');
  assert.ok(capAudit.ms >= 0);

  const scopeAudit = rowsAfterFirst.find((r) => r.rid === 'req-audit-0002');
  assert.ok(scopeAudit, '403 insufficient_scope deve gerar auditoria');
  assert.equal(scopeAudit.tool, 'praxis.finance.overview');
  assert.equal(scopeAudit.status, 'insufficient_scope');

  // Nenhuma coluna de auditoria contém corpo do pedido nem token Bearer
  const serialized = JSON.stringify(rowsAfterFirst);
  assert.equal(serialized.includes(secretBodyText), false, 'corpo vazou na auditoria');
  assert.equal(serialized.includes(tok), false, 'token vazou na auditoria');
  assert.equal(serialized.includes('pxa_'), false, 'prefixo de token vazou na auditoria');

  // Inserir outro registro antigo (>90 dias) e avançar apenas 30 min -> NÃO pode rodar limpeza de novo (máx 1x/hora)
  const ts95d = new Date(BASE_NOW_MS - 95 * 24 * 60 * 60 * 1000).toISOString();
  insertAudit.run('old-95d', ts95d, 'owner-1', CLIENT_A, 'praxis.tasks.list', 'ok', 3, 'rid-old-95');

  setNow(now() + 30 * 60 * 1000);
  const rMid = await callTool(tok, 'praxis.tasks.list', {}, { requestId: 'req-audit-0003' });
  assert.equal(rMid.status, 200);
  const stillThere = controlDb.prepare('SELECT id FROM praxis_mcp_audit WHERE id = ?').get('old-95d');
  assert.ok(stillThere, 'limpeza não deve rodar antes de completar 1 hora');

  // Avançar mais 31 min (total 61 min desde a última limpeza); emite novo token porque o anterior venceu em 60 min
  setNow(now() + 31 * 60 * 1000);
  const freshTok = issue('owner-1', CLIENT_A, 'routine:read routine:write');
  const rAfterHour = await callTool(freshTok, 'praxis.tasks.list', {}, { requestId: 'req-audit-0004' });
  assert.equal(rAfterHour.status, 200);
  const pruned = controlDb.prepare('SELECT id FROM praxis_mcp_audit WHERE id = ?').get('old-95d');
  assert.equal(pruned, undefined, 'após 1 hora, limpeza deve apagar registros > 90 dias');
});
