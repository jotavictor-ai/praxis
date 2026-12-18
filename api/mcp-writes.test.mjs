/**
 * Unidade B4 · As 6 ferramentas de escrita do MCP + ator `ia` (FROZEN §7, §8):
 * - praxis.tasks.create: sem status; 409 de título repetido vira sucesso com duplicate: true
 * - praxis.tasks.set_status: update (completed/pending/in_progress + XP) e notToday (not_today + reason)
 * - praxis.habits.log: done/skipped, quantidade, motivo e nota; recusa composto e since
 * - praxis.captures.add_text: 2..8000 chars, source: 'mcp'
 * - praxis.purchases.add: título obrigatório, horizon/status fechados, url só http/https, sem id
 * - praxis.business.events.create: ator MCP_ACTOR = 'ia' fora de AGENT_ACTORS,
 *   PERMISSIONS['event.create'].rules.ia = { kinds: ['nota', 'entrega', 'decisao'] },
 *   governance.js rótulo 'IA conectada', kind dinheiro e incidente recusados na ferramenta.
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
import * as businessActor from './services/business/actor.js';
import { authorize, PERMISSIONS } from './services/business/permissions.js';
import { ensureOAuthTables } from './lib/oauth/schema.js';
import { issueTokenPair } from './lib/oauth/tokens.js';
import { createMcpRouter } from './routes/mcp.js';
import { startTestServer } from './test-support/helpers.mjs';

const ORIGIN = 'https://onepraxis.app';
const RESOURCE = `${ORIGIN}/api/mcp`;
const CLIENT_A = 'https://ia-a.exemplo/client.json';
const TODAY = '2026-12-11';
const NOW_MS = Date.parse('2026-12-11T15:00:00.000Z');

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

async function setupWriteHarness(t) {
  withEnv(t, {
    PRAXIS_MCP: '1',
    PRAXIS_MCP_ACCOUNTS: 'all',
    PRAXIS_PUBLIC_ORIGIN: ORIGIN,
  });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-mcp-b4-'));
  const controlDbPath = path.join(tmpDir, 'control.db');

  const controlDb = new Database(controlDbPath);
  prepareSchema(controlDb);
  initAuthSchema(controlDb);
  ensureOAuthTables(controlDb);

  controlDb.prepare(
    'INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('owner-1', 'jota', 'hash-1', 'João Victor', 1, 0);

  const tenant = createTenantDb({
    bootDb: controlDb,
    open: (ownerKey) => {
      if (ownerKey === LEGACY_OWNER) return controlDb;
      throw new Error(`Conta desconhecida: ${ownerKey}`);
    },
  });

  const storageRuntime = createStorageRuntime({
    engine: 'sqlite',
    currentOwner: tenant.currentUserId,
    sqlite: {
      pathFor: () => controlDbPath,
      prepare: (owner) => { tenant.dbFor(owner); },
    },
  });

  const getLocalDateString = () => TODAY;
  const addDaysLocal = (ymd, delta) => {
    const [y, m, d] = ymd.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + delta, 12, 0, 0)).toISOString().slice(0, 10);
  };
  const stripPriorityPrefix = (title) => String(title || '').replace(/^\s*P\d+\s*(?:[—–-]|:|\.)\s*/i, '').trim() || String(title || '').trim();
  const HABIT_OUTCOMES = new Set(['done', 'skipped']);
  const SKIP_REASONS = new Set(['time', 'energy', 'context', 'other']);
  const fixedDate = () => new Date(NOW_MS);

  const services = {
    tasks: createTasksService({
      storage: storageRuntime.storage,
      getLocalDateString,
      addDaysLocal,
      stripPriorityPrefix,
      SKIP_REASONS,
      calendarEnabled: () => false,
      now: fixedDate,
    }),
    habits: createHabitsService({ storage: storageRuntime.storage, getLocalDateString, stripPriorityPrefix, now: fixedDate }),
    habitLogs: createHabitLogsService({ storage: storageRuntime.storage, HABIT_OUTCOMES, SKIP_REASONS, now: fixedDate }),
    goals: createGoalsService({ storage: storageRuntime.storage, getLocalDateString, now: fixedDate }),
    purchases: createPurchasesService({ storage: storageRuntime.storage, now: fixedDate }),
    projects: createProjectsService({ storage: storageRuntime.storage, now: fixedDate, today: getLocalDateString }),
    business: createBusinessService({ storage: storageRuntime.storage, today: getLocalDateString, now: fixedDate }),
    focus: createFocusService({ storage: storageRuntime.storage, now: fixedDate }),
    financeReads: createFinanceReadsService({ storage: storageRuntime.storage, now: fixedDate }),
    crmReads: createCrmReadsService(storageRuntime.storage, fixedDate),
    reviewSummary: ({ period = 'week', date, source, today } = {}) =>
      reviewSummary(storageRuntime.storage, { period, date: date ?? TODAY, source, today: today ?? TODAY }),
    buildGovernanceSnapshot: ({ owner, isDemo = false } = {}) =>
      buildGovernanceSnapshot({ storage: storageRuntime.storage, owner, isDemo }),
    enqueueTextCapture: (payload) => enqueueTextCapture(tenant.db, payload),
    getLocalDateString,
    isDemoScope: () => false,
  };

  // Sementes base para escritas
  await tenant.runAs(LEGACY_OWNER, async () => {
    controlDb.prepare(`
      INSERT INTO habits (id, title, frequency, status, kind, tracking_mode, target_value, unit)
      VALUES
        ('h-agua', 'Beber água', 'daily', 'active', 'simple', 'quantity', 3000, 'ml'),
        ('h-check', 'Meditar', 'daily', 'active', 'simple', 'check', NULL, ''),
        ('h-comp', 'Rotina', 'daily', 'active', 'compound', 'check', NULL, ''),
        ('h-since', 'Sem açúcar', 'daily', 'active', 'simple', 'since', NULL, '')
    `).run();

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
  app.use(express.json());
  app.use('/api/mcp', createMcpRouter({ controlDb, tenant, services, now: () => NOW_MS }));
  const server = await startTestServer(app);

  t.after(async () => {
    await server.close();
    storageRuntime.close();
    tenant.closeAll();
    controlDb.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const token = issueTokenPair(controlDb, {
    userId: 'owner-1',
    clientId: CLIENT_A,
    scope: 'routine:read routine:write business:read business:write governance:read',
    resource: RESOURCE,
    now: NOW_MS,
  }).access_token;

  const callTool = async (name, args = {}) => {
    const res = await fetch(`${server.base}/api/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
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

  return { controlDb, tenant, services, callTool };
}

test('B4: actor.js, permissions.js e governance.js definem MCP_ACTOR="ia" fora de AGENT_ACTORS com rótulo "IA conectada"', async () => {
  assert.equal(businessActor.MCP_ACTOR, 'ia');
  assert.equal(businessActor.AGENT_ACTORS.includes('ia'), false, 'AGENT_ACTORS não pode incluir ia');

  // Cabeçalho X-Praxis-Actor: ia em chamada por api_key é recusado (null)
  const fakeApiKeyReq = {
    praxisAuth: { type: 'api_key' },
    get: (header) => (header.toLowerCase() === 'x-praxis-actor' ? 'ia' : undefined),
  };
  assert.equal(businessActor.resolveActor(fakeApiKeyReq), null, 'X-Praxis-Actor não pode se passar por ia');

  // Chamada MCP resolve para MCP_ACTOR ('ia'), nunca 'joao'
  const fakeMcpReq = { praxisAuth: { type: 'mcp', user: { id: 'owner-1' }, client_id: CLIENT_A }, get: () => undefined };
  assert.equal(businessActor.resolveActor(fakeMcpReq), 'ia');

  // Permissões de ia em event.create: só nota, entrega e decisao
  assert.deepEqual([...PERMISSIONS['event.create'].rules.ia.kinds], ['nota', 'entrega', 'decisao']);
  for (const okKind of ['nota', 'entrega', 'decisao']) {
    assert.doesNotThrow(() => authorize('ia', 'event.create', { kind: okKind, entity_type: 'deal', category: 'agente_ia' }));
    assert.doesNotThrow(() => authorize('ia', 'event.create', { kind: okKind, entity_type: 'client', category: null }));
  }
  for (const badKind of ['dinheiro', 'incidente']) {
    assert.throws(
      () => authorize('ia', 'event.create', { kind: badKind, entity_type: 'deal', category: 'agente_ia' }),
      (err) => err.status === 403 && err.code === 'actor_forbidden',
    );
  }
  assert.throws(
    () => authorize('ia', 'deal.patch', { body: { money_confirmed: 1 } }),
    (err) => err.status === 403 && err.code === 'money_confirm_forbidden',
  );

  // Governança traz rótulo 'IA conectada'
  const snap = await buildGovernanceSnapshot({
    storage: {
      bizEvents: { activity: async () => [] },
      crmEvents: { recent: async () => [] },
      contentCards: { list: async () => [] },
      contentEvents: { recent: async () => [], list: async () => [] },
      projects: { list: async () => [] },
      projectUpdates: { list: async () => [] },
    },
    owner: LEGACY_OWNER,
  });
  const iaActor = snap.actors.find((a) => a.id === 'ia');
  assert.ok(iaActor, 'ia deve aparecer na matriz de atores da governança');
  assert.equal(iaActor.label, 'IA conectada');
  assert.deepEqual(iaActor.domains, ['negocios', 'conteudo']);
});

test('B4: tasks.create recusa status, grava source="mcp" e transforma 409 duplicado em sucesso com duplicate: true', async (t) => {
  const { callTool, controlDb } = await setupWriteHarness(t);

  // status é recusado pelo esquema estrito (tarefa nunca nasce concluída)
  const withStatus = await callTool('praxis.tasks.create', {
    title: 'Tarefa proibida',
    status: 'completed',
  });
  assert.equal(withStatus.isError, true);

  // Criação normal
  const created = await callTool('praxis.tasks.create', {
    title: 'Enviar relatório semanal',
    description: 'Detalhes da entrega',
    date: TODAY,
    time: '15:30',
    priority: 'high',
    category: 'pessoal',
    duration_minutes: 45,
  });
  assert.equal(created.status, 200);
  assert.equal(created.isError, false, JSON.stringify(created.data));
  assert.equal(created.data.duplicate, false);
  assert.equal(created.data.date, TODAY);
  assert.equal(created.data.timezone, 'America/Fortaleza');
  assert.equal(created.data.task.title, 'Enviar relatório semanal');
  assert.equal(created.data.task.status, 'pending');
  assert.equal('calendar_event_id' in created.data.task, false);

  const row = controlDb.prepare('SELECT source, status FROM tasks WHERE id = ?').get(created.data.task.id);
  assert.equal(row.source, 'mcp');
  assert.equal(row.status, 'pending');

  // Repetir mesmo título normalizado (com acento/caixa diferente para testar o 409 do serviço, não só cache de hash!)
  const dup = await callTool('praxis.tasks.create', {
    title: 'enviar relatorio semanal',
    date: TODAY,
  });
  assert.equal(dup.status, 200);
  assert.equal(dup.isError, false, JSON.stringify(dup.data));
  assert.equal(dup.data.duplicate, true);
  assert.equal(dup.data.task.id, created.data.task.id);
});

test('B4: tasks.set_status escolhe entre update (com XP) e notToday (com reason e data de amanhã)', async (t) => {
  const { callTool } = await setupWriteHarness(t);

  const t1 = (await callTool('praxis.tasks.create', { title: 'Tarefa para concluir', date: TODAY })).data.task;
  const t2 = (await callTool('praxis.tasks.create', { title: 'Tarefa para adiar', date: TODAY })).data.task;

  // Concluir -> update + XP (+10)
  const done = await callTool('praxis.tasks.set_status', { id: t1.id, status: 'completed' });
  assert.equal(done.isError, false, JSON.stringify(done.data));
  assert.equal(done.data.task.status, 'completed');
  assert.equal(done.data.xp_sync?.awarded, 10);
  assert.equal(done.data.date, TODAY);
  assert.equal(done.data.timezone, 'America/Fortaleza');

  // Reabrir -> update + estorno de XP (-10)
  const reopened = await callTool('praxis.tasks.set_status', { id: t1.id, status: 'pending' });
  assert.equal(reopened.isError, false, JSON.stringify(reopened.data));
  assert.equal(reopened.data.task.status, 'pending');
  assert.equal(reopened.data.xp_sync?.awarded, -10);

  // Não hoje -> notToday move para amanhã com reason
  const delayed = await callTool('praxis.tasks.set_status', { id: t2.id, status: 'not_today', reason: 'time' });
  assert.equal(delayed.isError, false, JSON.stringify(delayed.data));
  assert.equal(delayed.data.task.date, '2026-12-12');
  assert.equal(delayed.data.task.day_outcome, 'not_today');
  assert.equal(delayed.data.task.day_outcome_reason, 'time');

  // reason fora de not_today ou status cancelado/excluído são recusados
  assert.equal((await callTool('praxis.tasks.set_status', { id: t1.id, status: 'completed', reason: 'time' })).isError, true);
  assert.equal((await callTool('praxis.tasks.set_status', { id: t1.id, status: 'cancelled' })).isError, true);
});

test('B4: habits.log, captures.add_text e purchases.add gravam e validam entradas estritas', async (t) => {
  const { callTool, controlDb } = await setupWriteHarness(t);

  // habits.log: done com valor e skipped com motivo+nota
  const logQty = await callTool('praxis.habits.log', {
    habit_id: 'h-agua',
    date: TODAY,
    outcome: 'done',
    value: 3000,
  });
  assert.equal(logQty.isError, false, JSON.stringify(logQty.data));
  assert.equal(logQty.data.log.completed, 1);
  assert.equal(logQty.data.log.value, 3000);
  assert.equal(logQty.data.date, TODAY);
  assert.equal(logQty.data.timezone, 'America/Fortaleza');

  const logSkip = await callTool('praxis.habits.log', {
    habit_id: 'h-check',
    date: TODAY,
    outcome: 'skipped',
    skip_reason: 'energy',
    note: 'Dia puxado',
  });
  assert.equal(logSkip.isError, false, JSON.stringify(logSkip.data));
  assert.equal(logSkip.data.log.outcome, 'skipped');
  assert.equal(logSkip.data.log.skip_reason, 'energy');
  assert.equal(logSkip.data.log.note, 'Dia puxado');

  // habits.log recusa composto, since, outcome ausente e valor > 1.000.000
  assert.equal((await callTool('praxis.habits.log', { habit_id: 'h-comp', date: TODAY, outcome: 'done' })).isError, true);
  assert.equal((await callTool('praxis.habits.log', { habit_id: 'h-since', date: TODAY, outcome: 'done' })).isError, true);
  assert.equal((await callTool('praxis.habits.log', { habit_id: 'h-check', date: TODAY })).isError, true);
  assert.equal((await callTool('praxis.habits.log', { habit_id: 'h-agua', date: TODAY, outcome: 'done', value: 1_000_001 })).isError, true);

  // captures.add_text
  const cap = await callTool('praxis.captures.add_text', { text: 'Lembrar de revisar faturas sexta-feira' });
  assert.equal(cap.isError, false, JSON.stringify(cap.data));
  assert.equal(cap.data.capture.source, 'mcp');
  assert.equal(cap.data.capture.status, 'transcribed');
  assert.equal(cap.data.date, TODAY);
  assert.equal(cap.data.timezone, 'America/Fortaleza');
  // Curto demais (< 2) ou longo demais (> 8000) recusado
  assert.equal((await callTool('praxis.captures.add_text', { text: 'a' })).isError, true);
  assert.equal((await callTool('praxis.captures.add_text', { text: 'x'.repeat(8001) })).isError, true);

  // purchases.add
  const purchase = await callTool('praxis.purchases.add', {
    title: 'Monitor 4K',
    notes: 'Para mesa do escritório',
    horizon: 'medium',
    status: 'want',
    price_estimate: 'R$ 2.100',
    url: 'https://loja.exemplo/monitor-4k',
  });
  assert.equal(purchase.isError, false, JSON.stringify(purchase.data));
  assert.equal(purchase.data.item.title, 'Monitor 4K');
  assert.equal(purchase.data.item.horizon, 'medium');
  assert.equal(purchase.data.date, TODAY);
  assert.equal(purchase.data.timezone, 'America/Fortaleza');
  const savedPurchase = controlDb.prepare('SELECT title, url FROM purchase_items WHERE id = ?').get(purchase.data.item.id);
  assert.equal(savedPurchase.title, 'Monitor 4K');

  // purchases.add recusa javascript: URL, id manual e horizon inválido
  assert.equal((await callTool('praxis.purchases.add', { title: 'XSS', url: 'javascript:alert(1)' })).isError, true);
  assert.equal((await callTool('praxis.purchases.add', { id: 'custom-id', title: 'Teste' })).isError, true);
  assert.equal((await callTool('praxis.purchases.add', { title: 'Teste', horizon: 'invalido' })).isError, true);
});

test('B4: business.events.create grava com actor="ia" e recusa dinheiro e incidente já na ferramenta', async (t) => {
  const { callTool, controlDb } = await setupWriteHarness(t);

  for (const kind of ['nota', 'entrega', 'decisao']) {
    const res = await callTool('praxis.business.events.create', {
      entity_type: 'deal',
      entity_id: 'bot-alfa',
      kind,
      summary: `Registro de ${kind} pela IA`,
      date: TODAY,
    });
    assert.equal(res.isError, false, `${kind}: ${JSON.stringify(res.data)}`);
    assert.equal(res.data.event.actor, 'ia');
    assert.equal(res.data.event.kind, kind);
    assert.equal(res.data.date, TODAY);
    assert.equal(res.data.timezone, 'America/Fortaleza');
  }

  // dinheiro e incidente são recusados na própria ferramenta (e nada gravado no banco)
  const countBefore = controlDb.prepare('SELECT COUNT(*) FROM biz_events').pluck().get();
  for (const forbiddenKind of ['dinheiro', 'incidente', 'criado', 'estagio']) {
    const res = await callTool('praxis.business.events.create', {
      entity_type: 'deal',
      entity_id: 'bot-alfa',
      kind: forbiddenKind,
      summary: 'Tentativa proibida',
    });
    assert.equal(res.isError, true, `${forbiddenKind} deveria ser recusado`);
    // Recusa na validação da própria ferramenta, antes de chegar à permissão de negócios
    assert.equal(res.data?.error?.code, 'invalid_input', `${forbiddenKind}: ${JSON.stringify(res.data)}`);
  }
  const countAfter = controlDb.prepare('SELECT COUNT(*) FROM biz_events').pluck().get();
  assert.equal(countAfter, countBefore);
});
