/**
 * Unidade B3 · As 10 ferramentas de leitura do MCP (FROZEN §7, §8):
 * - Esquema zod estrito (campos extras, datas inválidas e fora do intervalo recusados)
 * - Conversões (include_overdue -> '1', months -> string, focus.daily(date))
 * - Lista branca de campos (sem calendar_event_id, repo_path, cnpj/phone/email, mask/card_last4)
 * - Truncamento em 2.000 caracteres com truncated: true
 * - limit (máx 200) e next_offset nas listas
 * - date e timezone (America/Fortaleza) em toda resposta
 * - Regras específicas: today.summary sem Agora/agenda; goals só manual_progress;
 *   review.summary filtra crm/business pelo escopo e nunca devolve content;
 *   finance.overview em conta nova não quebra; governance.status só legacy_owner.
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
import { ensureOAuthTables } from './lib/oauth/schema.js';
import { issueTokenPair } from './lib/oauth/tokens.js';
import { createMcpRouter } from './routes/mcp.js';
import { startTestServer } from './test-support/helpers.mjs';
import { acceptTermsInDb } from './test-support/terms.mjs';

const ORIGIN = 'https://dopraxis.vercel.app';
const RESOURCE = `${ORIGIN}/api/mcp`;
const CLIENT_A = 'https://ia-a.exemplo/client.json';
const TODAY = '2026-12-11';
const NOW_MS = Date.parse('2026-12-11T15:00:00.000Z'); // 12:00 Fortaleza (sexta-feira)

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

async function setupReadHarness(t) {
  withEnv(t, {
    PRAXIS_MCP: '1',
    PRAXIS_MCP_ACCOUNTS: 'all',
    PRAXIS_PUBLIC_ORIGIN: ORIGIN,
  });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-mcp-b3-'));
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
    reviewSummary: ({ period = 'week', date, source, today } = {}) => {
      const resolvedToday = today ?? getLocalDateString();
      return reviewSummary(storageRuntime.storage, {
        period,
        date: date ?? resolvedToday,
        source,
        today: resolvedToday,
      });
    },
    buildGovernanceSnapshot: ({ owner, isDemo = false } = {}) =>
      buildGovernanceSnapshot({ storage: storageRuntime.storage, owner, isDemo }),
    enqueueTextCapture: (payload) => enqueueTextCapture(tenant.db, payload),
    getLocalDateString,
    isDemoScope: () => false,
  };

  // Semear dados realistas na conta titular (legacy)
  const longText = 'A'.repeat(2500);
  await tenant.runAs(LEGACY_OWNER, async () => {
    // Tarefas: hoje, atrasada, futura, concluída hoje, com calendar_event_id e descrição longa
    controlDb.prepare(`
      INSERT INTO tasks (id, title, description, date, time, status, priority, category, calendar_event_id, completed_date, created_date, updated_date)
      VALUES
        ('t-overdue', 'Pagar boleto vencido', ?, '2026-12-09', '09:00', 'pending', 'high', 'pessoal', 'gcal-secret-1', NULL, '2026-12-08 10:00:00', '2026-12-08 10:00:00'),
        ('t-today', 'Revisar arquitetura MCP', 'Descrição curta', '2026-12-11', '14:00', 'pending', 'high', 'pessoal', 'gcal-secret-2', NULL, '2026-12-11 08:00:00', '2026-12-11 08:00:00'),
        ('t-done', 'Treino manhã', '', '2026-12-11', '07:00', 'completed', 'medium', 'treino', 'gcal-secret-3', '2026-12-11', '2026-12-11 06:00:00', '2026-12-11 08:30:00'),
        ('t-future', 'Planejar próxima semana', '', '2026-12-15', NULL, 'pending', 'low', 'pessoal', NULL, NULL, '2026-12-11 09:00:00', '2026-12-11 09:00:00')
    `).run(longText);

    // Hábitos: 1 diário pendente, 1 diário concluído, 1 de fim de semana (não vence sexta 2026-12-11), 1 rotina composta com 1 passo pendente
    controlDb.prepare(`
      INSERT INTO habits (id, title, description, frequency, status, kind, tracking_mode, target_value, unit, quick_increment, parent_id)
      VALUES
        ('h-open', 'Beber água', ?, 'daily', 'active', 'simple', 'quantity', 3000, 'ml', 500, NULL),
        ('h-done', 'Ler 20 minutos', '', 'daily', 'active', 'simple', 'check', NULL, '', NULL, NULL),
        ('h-weekend', 'Corrida longa', '', 'weekends', 'active', 'simple', 'check', NULL, '', NULL, NULL),
        ('h-routine', 'Ritual da noite', '', 'daily', 'active', 'compound', 'check', NULL, '', NULL, NULL),
        ('h-step-1', 'Desligar telas', '', 'daily', 'active', 'simple', 'check', NULL, '', NULL, 'h-routine')
    `).run(longText);
    controlDb.prepare(`
      INSERT INTO habit_logs (id, habit_id, date, completed, outcome)
      VALUES ('hl-1', 'h-done', '2026-12-11', 1, 'done')
    `).run();

    // Foco: 1 sessão hoje e 1 sessão antiga (para provar que today.summary passa a data ao focus.daily)
    controlDb.prepare(`
      INSERT INTO focus_sessions (id, task_id, task_title, date, duration_seconds, created_date)
      VALUES
        ('fs-today', 't-today', 'Revisar arquitetura MCP', '2026-12-11', 1800, '2026-12-11 10:00:00'),
        ('fs-old', 't-overdue', 'Outro dia', '2026-12-01', 3600, '2026-12-01 10:00:00')
    `).run();

    // Meta com manual_progress
    controlDb.prepare(`
      INSERT INTO goals (id, title, description, deadline, timeframe, category, status, manual_progress, created_date)
      VALUES ('g-1', 'Lançar MCP v1', ?, '2026-12-31', 'short', 'work', 'active', 45, '2026-12-01 10:00:00')
    `).run(longText);

    // Frente com repo_path sensível e notes longas
    controlDb.prepare(`
      INSERT INTO projects (id, slug, name, tagline, kind, column, focus, live, objective, next_step, notes, repo_path, sort_order, created_date, updated_date)
      VALUES ('p-1', 'praxis', 'Praxis', 'Sistema pessoal', 'produto', 'andando', 1, 1, 'MCP por pessoa', 'Fechar Frente B', ?, '/root/secret/disk/path/praxis', 1, '2026-12-01', '2026-12-11')
    `).run(longText);

    // Finanças com conta tendo mask, card_last4 e pierre_account_id sensíveis
    controlDb.prepare(`
      INSERT INTO finance_accounts (id, name, kind, institution, mask, card_last4, pierre_account_id, is_operational, status, sort_order, entity, created_at, updated_at)
      VALUES ('fa-1', 'Conta Principal', 'checking', 'Nubank', '1234-56789-0', '9876', 'pierre-secret-id-99', 1, 'active', 1, 'pf', '2026-12-01T10:00:00Z', '2026-12-11T10:00:00Z')
    `).run();
    controlDb.prepare(`
      INSERT INTO finance_balances (id, account_id, as_of, amount, amount_kind, source, created_at)
      VALUES ('fb-1', 'fa-1', '2026-12-11', 4200.50, 'available', 'pluggy', '2026-12-11T09:00:00Z')
    `).run();

    // Negócios: 1 cliente e 1 negócio
    controlDb.prepare(`
      INSERT INTO biz_clients (id, slug, name, kind, status, created_date, updated_date)
      VALUES ('bc-1', 'farmacia-central', 'Farmácia Central', 'empresa', 'ativo', '2026-12-01', '2026-12-11')
    `).run();
    controlDb.prepare(`
      INSERT INTO biz_deals (id, slug, client_id, title, type, category, stage, next_step, next_step_due, est_value_cents, monthly_cents, money_confirmed, frente_slug, created_date, updated_date)
      VALUES ('bd-1', 'agente-central', 'bc-1', 'Agente WhatsApp', 'servico_recorrente', 'agente_ia', 'negociacao', 'Enviar proposta', '2026-12-05', 300000, 150000, 0, 'praxis', '2026-12-01', '2026-12-11')
    `).run();
    controlDb.prepare(`
      INSERT INTO biz_events (id, entity_type, entity_id, kind, summary, actor, date, created_at)
      VALUES ('be-1', 'deal', 'bd-1', 'nota', ?, 'ana', '2026-12-11', '2026-12-11T11:00:00.000Z')
    `).run(longText);

    // CRM: 1 conta esfriando com CNPJ, telefone, email e notas que NÃO podem vazar
    controlDb.prepare(`
      INSERT INTO crm_accounts (id, name, cnpj, phone, email, buyer_name, notes, kind, in_portfolio, city, tags_json, source, revision, created_date, updated_date)
      VALUES ('crm-1', 'Drogaria Alfa', '12345678000199', '88999998888', 'comprador@alfa.com', 'Carlos Comprador', 'Nota interna secreta', 'cliente', 1, 'Balsas', '[]', 'manual', 0, '2026-01-01', '2026-12-11')
    `).run();
    controlDb.prepare(`
      INSERT INTO crm_purchases (id, account_id, period, source, amount_cents, created_date)
      VALUES
        ('cp-1', 'crm-1', '2026-07', 'demanda', 500000, '2026-08-01T10:00:00Z'),
        ('cp-2', 'crm-1', '2026-08', 'demanda', 480000, '2026-09-01T10:00:00Z'),
        ('cp-3', 'crm-1', '2026-09', 'demanda', 520000, '2026-10-01T10:00:00Z'),
        ('cp-4', 'crm-1', '2026-11', 'demanda', 0, '2026-12-01T10:00:00Z'),
        ('cp-5', 'crm-1', '2026-12', 'faturado', 0, '2026-12-10T10:00:00Z')
    `).run();
    controlDb.prepare(`
      INSERT INTO crm_goals (id, period, target_cents, stretch_cents, achieved_cents, source_note, updated_date)
      VALUES
        ('cg-10', '2026-10', 1000000, 1200000, 900000, 'Meta outubro', '2026-10-31T10:00:00Z'),
        ('cg-11', '2026-11', 1000000, 1200000, 1100000, 'Meta novembro', '2026-11-30T10:00:00Z'),
        ('cg-12', '2026-12', 1200000, 1400000, 400000, 'Meta dezembro', '2026-12-11T10:00:00Z')
    `).run();

    // Conteúdo: 1 peça aguardando aprovação (para governance.status e para provar que review.summary NUNCA devolve content)
    controlDb.prepare(`
      INSERT INTO content_cards (id, title, profile, format, origin, stage, owner, revision, created_at, updated_at)
      VALUES ('cc-1', 'Reels MCP por pessoa', 'pessoal', 'reels', 'ideia', 'aprovacao', 'joao', 0, '2026-12-10T10:00:00.000Z', '2026-12-11T10:00:00.000Z')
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
    memberDb.close();
    controlDb.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const issue = (userId, scope) =>
    issueTokenPair(controlDb, { userId, clientId: CLIENT_A, scope, resource: RESOURCE, now: NOW_MS }).access_token;

  const callTool = async (token, name, args = {}) => {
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

  return { issue, callTool };
}

test('B3: today.summary traz tarefas de hoje+atrasadas, hábitos pendentes do dia e foco do dia, sem Agora nem agenda', async (t) => {
  const { issue, callTool } = await setupReadHarness(t);
  const tok = issue('owner-1', 'routine:read');

  const res = await callTool(tok, 'praxis.today.summary', { date: TODAY });
  assert.equal(res.status, 200);
  assert.equal(res.isError, false, JSON.stringify(res.data));
  assert.equal(res.data.date, TODAY);
  assert.equal(res.data.timezone, 'America/Fortaleza');
  assert.equal(res.data.truncated, true, 'descrição longa em t-overdue deve sinalizar truncated');

  // Sem Agora e sem agenda
  assert.equal('now' in res.data, false);
  assert.equal('now_task' in res.data, false);
  assert.equal('agora' in res.data, false);
  assert.equal('calendar' in res.data, false);
  assert.equal('agenda' in res.data, false);

  // Tarefas atrasadas e de hoje, sem calendar_event_id e sem tarefa futura
  assert.deepEqual(res.data.tasks.overdue.map((x) => x.id), ['t-overdue']);
  assert.equal(res.data.tasks.overdue[0].description.length, 2000);
  assert.equal(res.data.tasks.overdue[0].truncated, true);
  assert.equal('calendar_event_id' in res.data.tasks.overdue[0], false);
  assert.deepEqual(res.data.tasks.today.map((x) => x.id).sort(), ['t-done', 't-today']);

  // Hábitos pendentes: h-open e h-step-1 (passo da rotina), sem h-done e sem h-weekend (sexta)
  const pendingIds = res.data.pending_habits.map((h) => h.id).sort();
  assert.deepEqual(pendingIds, ['h-open', 'h-step-1']);

  // Foco só do dia (1800s), não inclui a sessão antiga de 3600s
  assert.equal(res.data.focus.sessions, 1);
  assert.equal(res.data.focus.total_seconds, 1800);
});

test('B3: tasks.list converte include_overdue para "1", respeita limit/next_offset, corta em 2000 e omite calendar_event_id', async (t) => {
  const { issue, callTool } = await setupReadHarness(t);
  const tok = issue('owner-1', 'routine:read');

  const page1 = await callTool(tok, 'praxis.tasks.list', { include_overdue: true, limit: 2, offset: 0 });
  assert.equal(page1.status, 200);
  assert.equal(page1.isError, false, JSON.stringify(page1.data));
  assert.equal(page1.data.date, TODAY);
  assert.equal(page1.data.timezone, 'America/Fortaleza');
  assert.equal(page1.data.limit, 2);
  assert.equal(page1.data.items.length, 2);
  assert.equal(page1.data.next_offset, 2);
  assert.equal(page1.data.items[0].id, 't-overdue');
  assert.equal(page1.data.items[0].description.length, 2000);
  assert.equal(page1.data.items[0].truncated, true);
  for (const item of page1.data.items) {
    assert.equal('calendar_event_id' in item, false);
  }

  const page2 = await callTool(tok, 'praxis.tasks.list', { include_overdue: true, limit: 2, offset: 2 });
  assert.equal(page2.isError, false);
  assert.equal(page2.data.items.length, 2);
  assert.equal(page2.data.next_offset, null);

  // Validação zod estrita: limit > 200, campo extra, data inválida
  const badLimit = await callTool(tok, 'praxis.tasks.list', { limit: 201 });
  assert.equal(badLimit.isError, true);
  const badExtra = await callTool(tok, 'praxis.tasks.list', { campo_invalido: 1 });
  assert.equal(badExtra.isError, true);
  const badDate = await callTool(tok, 'praxis.tasks.list', { date: '2026-02-30' });
  assert.equal(badDate.isError, true);
});

test('B3: habits.list, goals.list (só manual_progress) e projects.list (sem repo_path) aplicam lista branca e truncamento', async (t) => {
  const { issue, callTool } = await setupReadHarness(t);
  const tok = issue('owner-1', 'routine:read');

  const habits = await callTool(tok, 'praxis.habits.list', { status: 'active', date: TODAY });
  assert.equal(habits.isError, false, JSON.stringify(habits.data));
  assert.equal(habits.data.date, TODAY);
  assert.equal(habits.data.timezone, 'America/Fortaleza');
  assert.equal(habits.data.limit, 200);
  assert.equal(habits.data.next_offset, null);
  const water = habits.data.items.find((h) => h.id === 'h-open');
  assert.equal(water.description.length, 2000);
  assert.equal(water.truncated, true);
  assert.equal(water.tracking_mode, 'quantity');
  assert.equal(water.target_value, 3000);
  const routine = habits.data.items.find((h) => h.id === 'h-routine');
  assert.equal(routine.kind, 'compound');
  assert.equal(routine.children.length, 1);

  const goals = await callTool(tok, 'praxis.goals.list', {});
  assert.equal(goals.isError, false, JSON.stringify(goals.data));
  assert.equal(goals.data.date, TODAY);
  assert.equal(goals.data.timezone, 'America/Fortaleza');
  assert.equal(goals.data.items.length, 1);
  assert.equal(goals.data.items[0].manual_progress, 45);
  assert.equal(goals.data.items[0].description.length, 2000);
  assert.equal(goals.data.items[0].truncated, true);
  assert.equal('progress' in goals.data.items[0], false, 'goals.list devolve só manual_progress');
  assert.equal('calculated_progress' in goals.data.items[0], false);

  const projects = await callTool(tok, 'praxis.projects.list', {});
  assert.equal(projects.isError, false, JSON.stringify(projects.data));
  assert.equal(projects.data.date, TODAY);
  assert.equal(projects.data.timezone, 'America/Fortaleza');
  assert.equal(projects.data.items.length, 1);
  assert.equal(projects.data.items[0].slug, 'praxis');
  assert.equal(projects.data.items[0].notes.length, 2000);
  assert.equal(projects.data.items[0].truncated, true);
  assert.equal('repo_path' in projects.data.items[0], false, 'repo_path nunca sai na V1');
  assert.equal(JSON.stringify(projects.data).includes('/root/secret'), false);
});

test('B3: review.summary filtra crm e business pelo escopo e nunca devolve content', async (t) => {
  const { issue, callTool } = await setupReadHarness(t);
  const routineOnly = issue('owner-1', 'routine:read');
  const withCrmAndBiz = issue('owner-1', 'routine:read crm:read business:read');

  // Apenas routine:read -> sem crm, sem business, sem content
  const r1 = await callTool(routineOnly, 'praxis.review.summary', { period: 'week', date: TODAY });
  assert.equal(r1.isError, false, JSON.stringify(r1.data));
  assert.equal(r1.data.date, TODAY);
  assert.equal(r1.data.timezone, 'America/Fortaleza');
  assert.deepEqual(Object.keys(r1.data.blocks).sort(), ['focus', 'goals', 'habits', 'tasks', 'wellness', 'xp']);
  assert.equal('crm' in r1.data.blocks, false);
  assert.equal('business' in r1.data.blocks, false);
  assert.equal('content' in r1.data.blocks, false);

  // Com crm:read e business:read -> crm e business entram, content continua fora
  const r2 = await callTool(withCrmAndBiz, 'praxis.review.summary', { period: 'week', date: TODAY });
  assert.equal(r2.isError, false, JSON.stringify(r2.data));
  assert.equal('crm' in r2.data.blocks, true);
  assert.equal('business' in r2.data.blocks, true);
  assert.equal('content' in r2.data.blocks, false, 'content nunca sai na V1');

  // Pedir source='content' é recusado pelo esquema estrito
  const contentReq = await callTool(withCrmAndBiz, 'praxis.review.summary', { source: 'content' });
  assert.equal(contentReq.isError, true);

  // Pedir source='crm' sem crm:read dá 403 insufficient_scope
  const crmBlocked = await callTool(routineOnly, 'praxis.review.summary', { source: 'crm' });
  assert.equal(crmBlocked.status, 403);
  assert.equal(crmBlocked.headers.get('www-authenticate'), 'Bearer error="insufficient_scope", scope="crm:read"');
});

test('B3: finance.overview funciona em conta nova (cria settings padrão) e nunca expõe mask/card_last4/pierre_account_id', async (t) => {
  const { issue, callTool } = await setupReadHarness(t);
  const ownerTok = issue('owner-1', 'finance:read');
  const memberTok = issue('user-2', 'finance:read');

  // Titular com conta bancária contendo mask/card_last4/pierre_account_id
  const ownerFin = await callTool(ownerTok, 'praxis.finance.overview', {});
  assert.equal(ownerFin.isError, false, JSON.stringify(ownerFin.data));
  assert.equal(ownerFin.data.date, TODAY);
  assert.equal(ownerFin.data.timezone, 'America/Fortaleza');
  assert.equal(ownerFin.data.caixa, 4200.5);
  const raw = JSON.stringify(ownerFin.data);
  assert.equal(raw.includes('1234-56789-0'), false, 'mask não pode vazar');
  assert.equal(raw.includes('9876'), false, 'card_last4 não pode vazar');
  assert.equal(raw.includes('pierre-secret-id-99'), false, 'pierre_account_id não pode vazar');

  // Conta nova (user-2) sem finance_settings: primeira leitura cria a linha padrão e não quebra
  const freshFin = await callTool(memberTok, 'praxis.finance.overview', {});
  assert.equal(freshFin.status, 200);
  assert.equal(freshFin.isError, false, JSON.stringify(freshFin.data));
  assert.equal(freshFin.data.date, TODAY);
  assert.equal(freshFin.data.timezone, 'America/Fortaleza');
  assert.equal(freshFin.data.caixa, 0);
});

test('B3: business.overview, crm.radar (months->string, sem PII) e governance.status (só legacy_owner)', async (t) => {
  const { issue, callTool } = await setupReadHarness(t);
  const bizOnly = issue('owner-1', 'business:read');
  const crmTok = issue('owner-1', 'crm:read');
  const govOwner = issue('owner-1', 'governance:read');
  const govMember = issue('user-2', 'governance:read');

  // business.overview
  const biz = await callTool(bizOnly, 'praxis.business.overview', {});
  assert.equal(biz.isError, false, JSON.stringify(biz.data));
  assert.equal(biz.data.date, TODAY);
  assert.equal(biz.data.timezone, 'America/Fortaleza');
  assert.equal(biz.data.counts.clients_active, 1);
  assert.equal(biz.data.counts.deals_opportunities, 1);
  assert.equal(biz.data.counts.followups_overdue, 1);
  // Sem routine:read, não embute frente
  assert.equal('frente' in biz.data.opportunities.negociacao[0], false);

  // crm.radar: months numérico 3 vira texto '3', omite CNPJ/telefone/email/comprador/notas
  const crm = await callTool(crmTok, 'praxis.crm.radar', { months: 3 });
  assert.equal(crm.isError, false, JSON.stringify(crm.data));
  assert.equal(crm.data.date, TODAY);
  assert.equal(crm.data.timezone, 'America/Fortaleza');
  assert.equal(crm.data.limit, 200);
  assert.equal(crm.data.next_offset, null);
  assert.equal(crm.data.goals.months.length, 3);
  assert.equal(crm.data.accounts.length, 1);
  assert.deepEqual(Object.keys(crm.data.accounts[0]).sort(), ['action_status', 'freshness', 'id', 'name']);
  const crmRaw = JSON.stringify(crm.data);
  for (const pii of ['12345678000199', '88999998888', 'comprador@alfa.com', 'Carlos Comprador', 'Nota interna secreta']) {
    assert.equal(crmRaw.includes(pii), false, `PII vazou em crm.radar: ${pii}`);
  }
  // months fora do intervalo 1..13 é recusado
  assert.equal((await callTool(crmTok, 'praxis.crm.radar', { months: 14 })).isError, true);

  // governance.status: titular funciona e trunca resumo longo; não titular dá 403
  const gov = await callTool(govOwner, 'praxis.governance.status', {});
  assert.equal(gov.isError, false, JSON.stringify(gov.data));
  assert.equal(gov.data.date, TODAY);
  assert.equal(gov.data.timezone, 'America/Fortaleza');
  assert.equal(gov.data.account.is_legacy, true);
  assert.equal('owner' in gov.data.account, false, 'id interno do dono não sai');
  assert.equal(gov.data.pending_approvals.length, 1);
  assert.equal(gov.data.pending_approvals[0].domain, 'conteudo');
  const bizAct = gov.data.recent_activity.find((a) => a.id === 'be-1');
  assert.equal(bizAct.summary.length, 2000);
  assert.equal(bizAct.truncated, true);
  assert.equal(gov.data.truncated, true);

  const govDenied = await callTool(govMember, 'praxis.governance.status', {});
  assert.equal(govDenied.status, 403);
});
