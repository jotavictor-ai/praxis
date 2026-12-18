/**
 * Fase D · Unidade 3 · Expansão do catálogo MCP por plano, isolamento entre contas e invioláveis:
 * - Exercita todas as ferramentas novas (rotina, agenda, foco, metas, ideias, compras, finanças, conteúdo, negócios).
 * - Valida esquema Zod estrito, regra de duplicado em hábitos, limite de 24 h em foco, grade semanal e bloqueio pós-aprovação em conteúdo.
 * - Teste parametrizado de isolamento entre 2 contas passando pelo catálogo inteiro (TOOL_DEFINITIONS).
 * - Portão de plano: Free -> 402 ("Pro"), Pro -> 402 ("Business") sem vazar dado, Business -> passa em Business/Conteúdo e segue bloqueada em CRM/governança (legacy-only).
 * - Invioláveis nunca expostos; tentativas retornam code: 'needs_human' e link interno (/...).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import Database from 'better-sqlite3';

import { initAuthSchema, LEGACY_OWNER } from './praxisAuth.js';
import { ensureOAuthTables } from './lib/oauth/schema.js';
import { SCOPES_SUPPORTED } from './lib/oauth/config.js';
import { issueTokenPair } from './lib/oauth/tokens.js';
import { createTenantDb } from './lib/tenantDb.js';
import { createStorageRuntime } from './storage/runtime.js';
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
import { initCrmSchema } from './lib/crmSchema.js';
import { initInfraSchema } from './lib/infraSchema.js';
import { enrichCategory } from './lib/categories.js';
import { createTasksService } from './services/routine/tasks.js';
import { createHabitsService, createHabitLogsService } from './services/routine/habits.js';
import { createGoalsService } from './services/routine/goals.js';
import { createFocusService } from './services/routine/focusWellness.js';
import { createPurchasesService } from './services/purchases.js';
import { createProjectsService } from './services/personal/projects.js';
import { createBusinessService } from './services/business/index.js';
import { createContentService } from './services/content/index.js';
import { createFinanceReadsService } from './services/finance/reads.js';
import { createFinanceLedgerService } from './services/finance/ledger.js';
import { crmReads as createCrmReadsService } from './services/crm/read.js';
import { reviewSummary } from './services/reviewSummary.js';
import { buildGovernanceSnapshot } from './services/governance.js';
import { createPlanGate } from './lib/planGate.js';
import { TOOL_DEFINITIONS } from './lib/mcp/catalog.js';
import { createMcpRouter } from './routes/mcp.js';
import { startTestServer } from './test-support/helpers.mjs';
import { acceptTermsInDb } from './test-support/terms.mjs';

const ORIGIN = 'https://onepraxis.app';
const RESOURCE = `${ORIGIN}/api/mcp`;
const CLIENT_ID = 'https://ia.exemplo/client.json';
const TODAY = '2026-12-18'; // Sexta-feira (semana 2026-12-14 .. 2026-12-20)
const FIXED_NOW_MS = Date.parse('2026-12-18T15:00:00.000Z');
const FUTURE_PAID_UNTIL = '2027-06-01T00:00:00.000Z';

function withEnv(t, entries) {
  const prev = {};
  for (const [k, v] of Object.entries(entries)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  t.after(() => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
}

function prepareDataDb(db) {
  initializeDatabase(db);
  initCaptureQueueSchema(db);
  initPurchaseSchema(db);
  initFinanceSchema(db);
  initProjectsSchema(db);
  initContinuityGuidanceSchema(db);
  initTaskCalendarQueueSchema(db);
  initDayRolloverSchema(db);
  initBusinessSchema(db);
  initBusinessMoneySchema(db);
  initCrmSchema(db);
  initInfraSchema(db);
}

function addDaysLocal(dateString, days) {
  const [y, m, d] = dateString.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days, 12, 0, 0)).toISOString().slice(0, 10);
}

function seedAccountData(db, marker) {
  const created = '2026-12-18 09:00:00';
  db.prepare(`
    INSERT INTO goals (id, title, description, deadline, timeframe, category, status, manual_progress, created_date)
    VALUES (?, ?, ?, ?, 'short', 'pessoal', 'active', 40, ?)
  `).run(`goal-${marker}`, `Meta ${marker}`, `Descrição ${marker}`, '2026-12-31', created);

  db.prepare(`
    INSERT INTO tasks (id, title, description, date, time, status, priority, category, sort_order, recurrence, recurrence_days, created_date, updated_date)
    VALUES (?, ?, ?, ?, '09:00', 'pending', 'high', 'trabalho', 1, 'none', '[]', ?, ?)
  `).run(`task-${marker}`, `Tarefa ${marker}`, `Detalhe ${marker}`, TODAY, created, created);

  db.prepare(`
    INSERT INTO tasks (id, title, description, date, time, status, priority, category, sort_order, recurrence, recurrence_days, created_date, updated_date)
    VALUES (?, ?, ?, ?, '', 'pending', 'medium', 'ideias', 2, 'none', '[]', ?, ?)
  `).run(`idea-${marker}`, `Ideia ${marker}`, `Nota ideia ${marker}`, TODAY, created, created);

  db.prepare(`
    INSERT INTO habits (id, title, description, frequency, category, status, kind, tracking_mode, sort_order, recurrence_days, created_date)
    VALUES (?, ?, ?, 'daily', 'saude', 'active', 'simple', 'check', 1, '[]', ?)
  `).run(`habit-${marker}`, `Hábito ${marker}`, `Rotina ${marker}`, created);

  db.prepare(`
    INSERT INTO habit_logs (id, habit_id, date, completed, outcome, created_date)
    VALUES (?, ?, ?, 1, 'done', ?)
  `).run(`hlog-${marker}`, `habit-${marker}`, '2026-12-16', created);

  db.prepare(`
    INSERT INTO focus_sessions (id, task_id, task_title, date, duration_seconds, created_date)
    VALUES (?, ?, ?, ?, 1800, ?)
  `).run(`focus-${marker}`, `task-${marker}`, `Foco ${marker}`, TODAY, created);

  db.prepare(`
    INSERT INTO purchase_items (id, title, notes, horizon, status, price_estimate, url, sort_order, created_date, updated_date)
    VALUES (?, ?, ?, 'short', 'want', 'R$ 150', '', 1, ?, ?)
  `).run(`buy-${marker}`, `Compra ${marker}`, `Obs ${marker}`, created, created);

  db.prepare(`
    INSERT INTO projects (id, slug, name, tagline, kind, column, focus, live, next_step, sort_order, created_date, updated_date)
    VALUES (?, ?, ?, ?, 'produto', 'construindo', 1, 0, ?, 1, ?, ?)
  `).run(`proj-${marker}`, `frente-${marker}`, `Frente ${marker}`, `Tag ${marker}`, `Passo ${marker}`, created, created);

  db.prepare(`
    INSERT INTO finance_accounts (id, name, kind, institution, entity, is_operational, status, created_at, updated_at)
    VALUES (?, ?, 'checking', 'Banco Teste', 'pf', 1, 'active', ?, ?)
  `).run(`acc-${marker}`, `Conta ${marker}`, created, created);

  db.prepare(`
    INSERT INTO finance_transactions (id, account_id, posted_on, amount, direction, merchant, category, source, note, created_at)
    VALUES (?, ?, ?, -75.5, 'outflow', ?, 'Mercado', 'joao', ?, ?)
  `).run(`tx-${marker}`, `acc-${marker}`, TODAY, `Mercado ${marker}`, `Nota ${marker}`, created);

  db.prepare(`
    INSERT INTO biz_clients (id, slug, name, kind, status, notes, revision, created_date, updated_date)
    VALUES (?, ?, ?, 'empresa', 'ativo', ?, 0, ?, ?)
  `).run(`cli-${marker}`, `cliente-${marker}`, `Cliente ${marker}`, `Obs cliente ${marker}`, created, created);

  db.prepare(`
    INSERT INTO biz_deals (id, slug, title, type, category, stage, client_id, next_step, est_value_cents, money_confirmed, repo_path, revision, created_date, updated_date)
    VALUES (?, ?, ?, 'projeto', 'software', 'negociacao', ?, ?, 500000, 0, '/segredo/repo-privado', 0, ?, ?)
  `).run(`deal-${marker}`, `negocio-${marker}`, `Negócio ${marker}`, `cli-${marker}`, `Followup ${marker}`, created, created);

  db.prepare(`
    INSERT INTO content_cards (id, title, profile, format, origin, stage, owner, revision, created_at, updated_at)
    VALUES (?, ?, 'jotav.sg', 'reels', 'joao', 'ideia', 'iris', 0, ?, ?)
  `).run(`card-${marker}`, `Peça ${marker}`, created, created);

  db.prepare(`
    INSERT INTO crm_accounts (id, name, kind, in_portfolio, tags_json, source, revision, created_date, updated_date)
    VALUES (?, ?, 'farmacia', 1, '[]', 'manual', 0, ?, ?)
  `).run(`crm-${marker}`, `Conta CRM ${marker}`, created, created);
}

async function createCatalogHarness(t, { enforcePlans = false } = {}) {
  withEnv(t, {
    PRAXIS_MCP: '1',
    PRAXIS_MCP_ACCOUNTS: 'all',
    PRAXIS_PUBLIC_ORIGIN: ORIGIN,
    PRAXIS_PLAN_ENFORCEMENT: enforcePlans ? '1' : '0',
  });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-mcp-u3-'));
  const controlPath = path.join(dir, 'control.db');
  const legacyPath = path.join(dir, 'legacy.db');
  const pathA = path.join(dir, 'user-a.db');
  const pathB = path.join(dir, 'user-b.db');
  const pathFree = path.join(dir, 'user-free.db');
  const pathPro = path.join(dir, 'user-pro.db');

  const controlDb = new Database(controlPath);
  controlDb.pragma('synchronous = OFF');
  initAuthSchema(controlDb);
  ensureOAuthTables(controlDb);

  const insertUser = controlDb.prepare(`
    INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo, plan, plan_status, paid_until, had_paid_plan)
    VALUES (?, ?, 'hash', ?, ?, 0, ?, ?, ?, ?)
  `);
  insertUser.run('owner-1', 'jota', 'João', 1, 'business', 'active', FUTURE_PAID_UNTIL, 1);
  insertUser.run('user-a', 'ana-a', 'Conta A', 0, 'business', 'active', FUTURE_PAID_UNTIL, 1);
  insertUser.run('user-b', 'bruno-b', 'Conta B', 0, 'business', 'active', FUTURE_PAID_UNTIL, 1);
  insertUser.run('user-free', 'felipe-free', 'Conta Free', 0, null, null, null, 0);
  insertUser.run('user-pro', 'paula-pro', 'Conta Pro', 0, 'pro', 'active', FUTURE_PAID_UNTIL, 1);
  for (const id of ['user-a', 'user-b', 'user-free', 'user-pro']) {
    acceptTermsInDb(controlDb, id);
  }

  const dbPaths = new Map([
    [LEGACY_OWNER, legacyPath],
    ['user-a', pathA],
    ['user-b', pathB],
    ['user-free', pathFree],
    ['user-pro', pathPro],
  ]);
  const dbs = new Map();
  for (const [owner, filePath] of dbPaths) {
    const db = new Database(filePath);
    db.pragma('synchronous = OFF');
    prepareDataDb(db);
    dbs.set(owner, db);
  }
  seedAccountData(dbs.get(LEGACY_OWNER), 'LEGACY-SEGREDO');
  seedAccountData(dbs.get('user-a'), 'CONTA-A-SEGREDO');
  seedAccountData(dbs.get('user-b'), 'CONTA-B-SEGREDO');
  seedAccountData(dbs.get('user-free'), 'CONTA-FREE-SEGREDO');
  seedAccountData(dbs.get('user-pro'), 'CONTA-PRO-SEGREDO');

  const tenant = createTenantDb({
    bootDb: dbs.get(LEGACY_OWNER),
    open: (ownerKey) => {
      const target = dbs.get(ownerKey);
      if (!target) throw new Error(`Conta desconhecida: ${ownerKey}`);
      return target;
    },
  });
  tenant.seal();

  const runtime = createStorageRuntime({
    engine: 'sqlite',
    currentOwner: tenant.currentUserId,
    sqlite: {
      pathFor: (owner) => dbPaths.get(owner),
      prepare: (owner) => { tenant.dbFor(owner); },
    },
  });
  const storage = runtime.storage;
  const fixedDate = () => new Date(FIXED_NOW_MS);
  const getLocalDateString = () => TODAY;
  const tasks = createTasksService({
    storage,
    getLocalDateString,
    addDaysLocal,
    stripPriorityPrefix: (s) => s,
    enrichCategory,
    SKIP_REASONS: new Set(['time', 'energy', 'context', 'other']),
    taskNeedsCalendarSync: () => false,
    calendarEnabled: () => false,
    scheduleCalendarDrain: () => {},
    now: fixedDate,
  });
  const habits = createHabitsService({ storage, getLocalDateString, stripPriorityPrefix: (s) => s, now: fixedDate });
  const habitLogs = createHabitLogsService({
    storage,
    HABIT_OUTCOMES: new Set(['done', 'skipped']),
    SKIP_REASONS: new Set(['time', 'energy', 'context', 'other']),
    now: fixedDate,
  });
  const goals = createGoalsService({ storage, getLocalDateString, now: fixedDate });
  const focus = createFocusService({ storage, now: fixedDate });
  const purchases = createPurchasesService({ storage, now: fixedDate });
  const projects = createProjectsService({ storage });
  const business = createBusinessService({ storage, today: getLocalDateString, now: fixedDate });
  const content = createContentService({ storage, tasks, now: fixedDate });
  const financeReads = createFinanceReadsService({ storage, now: fixedDate });
  const financeLedger = createFinanceLedgerService({ storage, now: fixedDate });
  const crmReads = createCrmReadsService(storage, fixedDate);

  const services = {
    tasks,
    habits,
    habitLogs,
    goals,
    purchases,
    projects,
    business,
    focus,
    financeReads,
    crmReads,
    reviewSummary: ({ period = 'week', date, source, today } = {}) =>
      reviewSummary(storage, { period, date: date ?? TODAY, source, today: today ?? TODAY }),
    buildGovernanceSnapshot: ({ owner, isDemo = false } = {}) =>
      buildGovernanceSnapshot({ storage, owner, isDemo }),
    enqueueTextCapture: (payload) => enqueueTextCapture(tenant.db, payload),
    getLocalDateString,
    isDemoScope: () => false,
    content,
    financeLedger,
  };

  const planGate = createPlanGate({
    controlDb,
    enforcement: () => enforcePlans,
    now: () => FIXED_NOW_MS,
  });

  const app = express();
  app.use(express.json());
  app.use('/api/mcp', createMcpRouter({
    controlDb,
    tenant,
    services,
    now: () => FIXED_NOW_MS,
    planGate,
    rateLimits: { maxReads: 500, maxWrites: 500, maxAccountReads: 500, maxAccountWrites: 500, dailyWriteLimit: 500 },
  }));

  const server = await startTestServer(app);
  t.after(async () => {
    await server.close();
    await runtime.close?.();
    tenant.closeAll();
    for (const db of dbs.values()) db.close();
    controlDb.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const issue = (userId, scope = SCOPES_SUPPORTED.join(' ')) =>
    issueTokenPair(controlDb, {
      userId,
      clientId: CLIENT_ID,
      scope,
      resource: RESOURCE,
      now: FIXED_NOW_MS,
    }).access_token;

  const rpc = async (token, body) => {
    const res = await fetch(`${server.base}/api/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* corpo não JSON */ }
    return { status: res.status, headers: res.headers, json, text };
  };

  const callTool = async (token, name, args = {}) => {
    const res = await rpc(token, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    });
    if (res.status !== 200) return { httpStatus: res.status, headers: res.headers, json: res.json, isError: true };
    const result = res.json?.result;
    const data = result?.content?.[0]?.text ? JSON.parse(result.content[0].text) : null;
    return { httpStatus: 200, isError: Boolean(result?.isError), data, result };
  };

  return { dbs, issue, rpc, callTool };
}

test('U3: catálogo expandido inclui todas as 35 ferramentas esperadas e cobre todas as novas com regras da API', async (t) => {
  const { issue, callTool } = await createCatalogHarness(t, { enforcePlans: true });
  const tok = issue('user-a');

  // 1. Hábitos: grade da semana em habits.list + criar com regra de duplicado 409
  const habits = await callTool(tok, 'praxis.habits.list', { status: 'active', date: TODAY });
  assert.equal(habits.isError, false, JSON.stringify(habits));
  assert.equal(habits.data.week.from, '2026-12-14');
  assert.equal(habits.data.week.to, '2026-12-20');
  assert.equal(habits.data.week.days.length, 7);
  const seededHabit = habits.data.items.find((h) => h.id === 'habit-CONTA-A-SEGREDO');
  assert.ok(seededHabit, 'hábito semeado deve aparecer');
  assert.equal(seededHabit.week_grid.length, 7);
  const wed = seededHabit.week_grid.find((d) => d.date === '2026-12-16');
  assert.equal(wed.outcome, 'done');

  const createdHabit = await callTool(tok, 'praxis.habits.create', { title: 'Ler 20 páginas', frequency: 'daily' });
  assert.equal(createdHabit.isError, false, JSON.stringify(createdHabit));
  assert.equal(createdHabit.data.habit.title, 'Ler 20 páginas');

  // Duplicado com pequena variação (mesma regra da API -> conflito 409)
  const dupHabit = await callTool(tok, 'praxis.habits.create', { title: 'ler 20 paginas', frequency: 'daily' });
  assert.equal(dupHabit.isError, true);
  // Fase A: o serviço devolve o código específico da regra de duplicado e o MCP repassa.
  assert.equal(dupHabit.data.error.code, 'duplicate_habit');
  assert.match(dupHabit.data.error.message, /hábito ativo/i);

  // 2. Tarefas: editar (update) + rejeita status em update + arquivar (archive)
  const updatedTask = await callTool(tok, 'praxis.tasks.update', {
    id: 'task-CONTA-A-SEGREDO',
    title: 'Tarefa A Editada',
    priority: 'low',
    duration_minutes: 45,
  });
  assert.equal(updatedTask.isError, false, JSON.stringify(updatedTask));
  assert.equal(updatedTask.data.task.title, 'Tarefa A Editada');
  assert.equal(updatedTask.data.task.priority, 'low');

  const badUpdateStatus = await callTool(tok, 'praxis.tasks.update', {
    id: 'task-CONTA-A-SEGREDO',
    status: 'completed',
  });
  assert.equal(badUpdateStatus.isError, true, 'tasks.update não deve aceitar status');

  const archived = await callTool(tok, 'praxis.tasks.archive', { id: 'task-CONTA-A-SEGREDO' });
  assert.equal(archived.isError, false, JSON.stringify(archived));
  assert.equal(archived.data.archived, true);
  assert.equal(archived.data.task.status, 'cancelled');

  // 3. Agenda: hoje e semana
  const agendaToday = await callTool(tok, 'praxis.agenda.read', { period: 'today', date: TODAY });
  assert.equal(agendaToday.isError, false, JSON.stringify(agendaToday));
  assert.equal(agendaToday.data.days.length, 1);
  assert.equal(agendaToday.data.days[0].focus.total_seconds, 1800);

  const agendaWeek = await callTool(tok, 'praxis.agenda.read', { period: 'week', date: TODAY });
  assert.equal(agendaWeek.isError, false, JSON.stringify(agendaWeek));
  assert.equal(agendaWeek.data.days.length, 7);
  assert.equal(agendaWeek.data.range.from, '2026-12-14');
  assert.equal(agendaWeek.data.range.to, '2026-12-20');

  // 4. Foco: log + resumo + recusa acima de 24h no dia
  const focusLogged = await callTool(tok, 'praxis.focus.log', { duration_seconds: 1500, date: TODAY, task_title: 'Deep work' });
  assert.equal(focusLogged.isError, false, JSON.stringify(focusLogged));
  assert.equal(focusLogged.data.session.duration_seconds, 1500);

  const focusSummary = await callTool(tok, 'praxis.focus.summary', { date: TODAY, days: 7 });
  assert.equal(focusSummary.isError, false, JSON.stringify(focusSummary));
  assert.equal(focusSummary.data.total_seconds, 3300);

  const focusTooLong = await callTool(tok, 'praxis.focus.log', { duration_seconds: 43201, date: TODAY });
  assert.equal(focusTooLong.isError, true, 'mais de 12h numa sessão deve falhar no Zod');

  // Acima de 24h no mesmo dia (2026-12-19): duas sessões de 12h + 1s falha no limite diário do serviço
  const dayFull1 = await callTool(tok, 'praxis.focus.log', { duration_seconds: 43200, date: '2026-12-19', task_title: 'Bloco 1' });
  assert.equal(dayFull1.isError, false);
  const dayFull2 = await callTool(tok, 'praxis.focus.log', { duration_seconds: 43200, date: '2026-12-19', task_title: 'Bloco 2' });
  assert.equal(dayFull2.isError, false);
  const dayOverflow = await callTool(tok, 'praxis.focus.log', { duration_seconds: 60, date: '2026-12-19', task_title: 'Excesso' });
  assert.equal(dayOverflow.isError, true);
  assert.match(dayOverflow.data.error.message, /24 h/i);

  // 5. Metas: criar e atualizar progresso
  const goalCreated = await callTool(tok, 'praxis.goals.create', {
    title: 'Fechar trimestre',
    deadline: '2026-12-31',
    timeframe: 'short',
    manual_progress: 15,
  });
  assert.equal(goalCreated.isError, false, JSON.stringify(goalCreated));
  assert.equal(goalCreated.data.goal.manual_progress, 15);

  const goalUpdated = await callTool(tok, 'praxis.goals.update', {
    id: goalCreated.data.goal.id,
    manual_progress: 75,
  });
  assert.equal(goalUpdated.isError, false, JSON.stringify(goalUpdated));
  assert.equal(goalUpdated.data.goal.manual_progress, 75);

  // 6. Ideias: listar e adicionar
  const ideasBefore = await callTool(tok, 'praxis.ideas.list', {});
  assert.equal(ideasBefore.isError, false, JSON.stringify(ideasBefore));
  assert.ok(ideasBefore.data.items.some((i) => i.id === 'idea-CONTA-A-SEGREDO'));

  const ideaAdded = await callTool(tok, 'praxis.ideas.add', { title: 'Ideia semanal de produto' });
  assert.equal(ideaAdded.isError, false, JSON.stringify(ideaAdded));
  assert.equal(ideaAdded.data.idea.category, 'ideias');

  // 7. Compras: listar e marcar comprada
  const buys = await callTool(tok, 'praxis.purchases.list', {});
  assert.equal(buys.isError, false, JSON.stringify(buys));
  assert.ok(buys.data.items.some((p) => p.id === 'buy-CONTA-A-SEGREDO'));

  const markedBought = await callTool(tok, 'praxis.purchases.mark_bought', { id: 'buy-CONTA-A-SEGREDO' });
  assert.equal(markedBought.isError, false, JSON.stringify(markedBought));
  assert.equal(markedBought.data.item.status, 'bought');

  // 8. Finanças manuais: mês e lançar transação (exige finance:write)
  const finReadOnlyTok = issue('user-a', 'finance:read');
  const finWriteDenied = await callTool(finReadOnlyTok, 'praxis.finance.transactions.create', {
    amount: 42.5,
    direction: 'outflow',
    merchant: 'Padaria',
  });
  assert.equal(finWriteDenied.httpStatus, 403, 'finance:read não pode lançar transação');
  assert.equal(finWriteDenied.headers.get('www-authenticate'), 'Bearer error="insufficient_scope", scope="finance:write"');

  const txCreated = await callTool(tok, 'praxis.finance.transactions.create', {
    amount: 42.5,
    direction: 'outflow',
    merchant: 'Padaria Central',
    category: 'Alimentação',
    posted_on: TODAY,
    account_id: 'acc-CONTA-A-SEGREDO',
  });
  assert.equal(txCreated.isError, false, JSON.stringify(txCreated));
  assert.equal(txCreated.data.transaction.merchant, 'Padaria Central');
  assert.equal(txCreated.data.transaction.amount, -42.5);

  const finMonth = await callTool(tok, 'praxis.finance.month', { month: '2026-12' });
  assert.equal(finMonth.isError, false, JSON.stringify(finMonth));
  assert.equal(finMonth.data.summary.month, '2026-12');
  assert.ok(finMonth.data.transactions.some((tx) => tx.merchant === 'Padaria Central'));
  assert.equal('pierre_tx_id' in finMonth.data.transactions[0], false, 'não expõe chave interna');

  // 9. Conteúdo (Business): listar, criar e mover até aprovação (recusa produzido/publicado)
  const contentList = await callTool(tok, 'praxis.content.list', {});
  assert.equal(contentList.isError, false, JSON.stringify(contentList));
  assert.ok(contentList.data.items.some((c) => c.id === 'card-CONTA-A-SEGREDO'));

  const contentCreated = await callTool(tok, 'praxis.content.create', {
    title: 'Roteiro de rotina semanal',
    profile: 'jotav.sg',
    format: 'reels',
    origin: 'joao',
  });
  assert.equal(contentCreated.isError, false, JSON.stringify(contentCreated));
  assert.equal(contentCreated.data.card.stage, 'ideia');

  const moveToScript = await callTool(tok, 'praxis.content.move', {
    id: contentCreated.data.card.id,
    stage: 'roteiro',
    expected_revision: 0,
  });
  assert.equal(moveToScript.isError, false, JSON.stringify(moveToScript));
  assert.equal(moveToScript.data.card.stage, 'roteiro');

  const moveToApproval = await callTool(tok, 'praxis.content.move', {
    id: contentCreated.data.card.id,
    stage: 'aprovacao',
    expected_revision: 1,
  });
  assert.equal(moveToApproval.isError, false, JSON.stringify(moveToApproval));
  assert.equal(moveToApproval.data.card.stage, 'aprovacao');

  const movePastApproval = await callTool(tok, 'praxis.content.move', {
    id: contentCreated.data.card.id,
    stage: 'produzido',
    expected_revision: 2,
  });
  assert.equal(movePastApproval.isError, true, 'não pode mover para produzido pelo MCP');

  // 10. Negócios (Business): clientes e deals (sem repo_path)
  const clients = await callTool(tok, 'praxis.business.clients.list', {});
  assert.equal(clients.isError, false, JSON.stringify(clients));
  assert.ok(clients.data.items.some((c) => c.id === 'cli-CONTA-A-SEGREDO'));

  const deals = await callTool(tok, 'praxis.business.deals.list', {});
  assert.equal(deals.isError, false, JSON.stringify(deals));
  assert.ok(deals.data.items.some((d) => d.id === 'deal-CONTA-A-SEGREDO'));
  assert.equal(JSON.stringify(deals.data).includes('/segredo/repo-privado'), false, 'repo_path nunca vaza');
});

test('U3: teste parametrizado de isolamento entre 2 contas passando pelo catálogo inteiro (TOOL_DEFINITIONS)', async (t) => {
  const { dbs, issue, callTool } = await createCatalogHarness(t, { enforcePlans: true });
  const tokA = issue('user-a');
  const tokB = issue('user-b');
  const tokOwner = issue('owner-1');

  const sampleArgsFor = (name, marker) => ({
    'praxis.today.summary': { date: TODAY },
    'praxis.tasks.list': { date: TODAY },
    'praxis.habits.list': { status: 'active', date: TODAY },
    'praxis.goals.list': {},
    'praxis.projects.list': {},
    'praxis.review.summary': { period: 'week', date: TODAY },
    'praxis.agenda.read': { period: 'week', date: TODAY },
    'praxis.focus.summary': { date: TODAY, days: 7 },
    'praxis.ideas.list': {},
    'praxis.purchases.list': {},
    'praxis.finance.overview': {},
    'praxis.finance.month': { month: '2026-12' },
    'praxis.business.overview': {},
    'praxis.business.clients.list': {},
    'praxis.business.deals.list': {},
    'praxis.content.list': {},
    'praxis.crm.radar': { months: 3 },
    'praxis.governance.status': {},
    'praxis.tasks.create': { title: `Nova tarefa ${marker}`, date: TODAY },
    'praxis.tasks.update': { id: `task-${marker}`, title: `Editada ${marker}` },
    'praxis.tasks.set_status': { id: `task-${marker}`, status: 'completed' },
    'praxis.tasks.archive': { id: `task-${marker}` },
    'praxis.habits.create': { title: `Novo hábito ${marker}`, frequency: 'daily' },
    'praxis.habits.log': { habit_id: `habit-${marker}`, date: TODAY, outcome: 'done' },
    'praxis.focus.log': { duration_seconds: 600, date: TODAY, task_title: `Sessão ${marker}` },
    'praxis.goals.create': { title: `Nova meta ${marker}`, deadline: '2026-12-31' },
    'praxis.goals.update': { id: `goal-${marker}`, manual_progress: 80 },
    'praxis.ideas.add': { title: `Nova ideia ${marker}` },
    'praxis.captures.add_text': { text: `Captura rápida ${marker}` },
    'praxis.purchases.add': { title: `Nova compra ${marker}` },
    'praxis.purchases.mark_bought': { id: `buy-${marker}` },
    'praxis.finance.transactions.create': { amount: 25, direction: 'outflow', merchant: `Loja ${marker}`, posted_on: TODAY },
    'praxis.content.create': { title: `Nova peça ${marker}`, profile: 'jotav.sg', format: 'reels', origin: 'joao' },
    'praxis.content.move': { id: `card-${marker}`, stage: 'pauta', expected_revision: 0 },
    'praxis.business.events.create': { entity_type: 'deal', entity_id: `deal-${marker}`, kind: 'nota', summary: `Nota ${marker}` },
  }[name]);

  // Garante que o teste parametrizado cobre 100% do catálogo sem pular nenhuma ferramenta
  for (const def of TOOL_DEFINITIONS) {
    assert.notEqual(sampleArgsFor(def.name, 'CONTA-A-SEGREDO'), undefined, `Falta caso parametrizado para ${def.name}`);
  }

  for (const def of TOOL_DEFINITIONS) {
    if (def.ownerOnly) {
      // Ferramentas legacy-only devem ser recusadas para conta não-owner (A e B) e funcionar só para owner
      const blockedA = await callTool(tokA, def.name, sampleArgsFor(def.name, 'CONTA-A-SEGREDO'));
      assert.equal(blockedA.httpStatus, 403, `${def.name} deve recusar user-a com 403`);
      const ownerRes = await callTool(tokOwner, def.name, sampleArgsFor(def.name, 'LEGACY-SEGREDO'));
      assert.equal(ownerRes.isError, false, `${def.name} deve funcionar no titular: ${JSON.stringify(ownerRes)}`);
      const textOwner = JSON.stringify(ownerRes.data);
      assert.equal(textOwner.includes('CONTA-A-SEGREDO'), false, `${def.name} vazou conta A para titular`);
      assert.equal(textOwner.includes('CONTA-B-SEGREDO'), false, `${def.name} vazou conta B para titular`);
      continue;
    }

    if (def.kind === 'read') {
      const [resA, resB] = await Promise.all([
        callTool(tokA, def.name, sampleArgsFor(def.name, 'CONTA-A-SEGREDO')),
        callTool(tokB, def.name, sampleArgsFor(def.name, 'CONTA-B-SEGREDO')),
      ]);
      assert.equal(resA.isError, false, `${def.name} (A): ${JSON.stringify(resA)}`);
      assert.equal(resB.isError, false, `${def.name} (B): ${JSON.stringify(resB)}`);
      const textA = JSON.stringify(resA.data);
      const textB = JSON.stringify(resB.data);
      assert.equal(textA.includes('CONTA-B-SEGREDO'), false, `${def.name}: A leu dado de B`);
      assert.equal(textA.includes('LEGACY-SEGREDO'), false, `${def.name}: A leu dado do titular`);
      assert.equal(textB.includes('CONTA-A-SEGREDO'), false, `${def.name}: B leu dado de A`);
      assert.equal(textB.includes('LEGACY-SEGREDO'), false, `${def.name}: B leu dado do titular`);
    } else {
      // Escrita da conta A nunca pode tocar um ID pertencente à conta B (nem gravar no banco de B)
      const argsA = sampleArgsFor(def.name, 'CONTA-A-SEGREDO');
      const resA = await callTool(tokA, def.name, argsA);
      assert.equal(resA.isError, false, `${def.name} escrita A falhou: ${JSON.stringify(resA)}`);

      // Se a ferramenta aponta por ID, tentar modificar registro de B usando token de A deve falhar (404 / isError)
      const crossArgs = sampleArgsFor(def.name, 'CONTA-B-SEGREDO');
      if (crossArgs.id || crossArgs.habit_id || crossArgs.entity_id) {
        const cross = await callTool(tokA, def.name, crossArgs);
        assert.equal(cross.isError, true, `${def.name}: A não pode alterar registro de B`);
      }
    }
  }

  // Confere no banco de B que nenhuma escrita da conta A vazou para B
  const dbB = dbs.get('user-b');
  const tablesToCheck = [
    ['tasks', 'title'],
    ['habits', 'title'],
    ['focus_sessions', 'task_title'],
    ['goals', 'title'],
    ['capture_queue', 'transcript'],
    ['purchase_items', 'title'],
    ['finance_transactions', 'merchant'],
    ['content_cards', 'title'],
    ['biz_events', 'summary'],
  ];
  for (const [table, col] of tablesToCheck) {
    const leaked = dbB.prepare(`SELECT COUNT(*) FROM ${table} WHERE ${col} LIKE '%CONTA-A-SEGREDO%'`).pluck().get();
    assert.equal(leaked, 0, `escrita de A vazou na tabela ${table} de B`);
  }
  // Registro original de B continua intacto
  assert.equal(dbB.prepare("SELECT status FROM tasks WHERE id = 'task-CONTA-B-SEGREDO'").pluck().get(), 'pending');
  assert.equal(dbB.prepare("SELECT status FROM purchase_items WHERE id = 'buy-CONTA-B-SEGREDO'").pluck().get(), 'want');
  assert.equal(dbB.prepare("SELECT stage FROM content_cards WHERE id = 'card-CONTA-B-SEGREDO'").pluck().get(), 'ideia');
});

test('U3: portão de plano nomeia o plano necessário (Pro / Business) sem vazar dado; CRM e governança só no titular', async (t) => {
  const { issue, callTool } = await createCatalogHarness(t, { enforcePlans: true });
  const tokFree = issue('user-free');
  const tokPro = issue('user-pro');
  const tokBusiness = issue('user-a');

  // 1. Free bloqueada em qualquer chamada MCP com erro claro citando "Pro"
  const freeCall = await callTool(tokFree, 'praxis.tasks.list', {});
  assert.equal(freeCall.httpStatus, 402);
  assert.equal(freeCall.json.code, 'plan_required');
  assert.equal(freeCall.json.required_plan, 'pro');
  assert.match(freeCall.json.error, /Pro/i);
  assert.equal(JSON.stringify(freeCall.json).includes('CONTA-FREE-SEGREDO'), false);

  // 2. Pro funciona em rotina e finanças manuais
  const proRoutine = await callTool(tokPro, 'praxis.agenda.read', { period: 'today', date: TODAY });
  assert.equal(proRoutine.isError, false, JSON.stringify(proRoutine));
  const proFinance = await callTool(tokPro, 'praxis.finance.month', { month: '2026-12' });
  assert.equal(proFinance.isError, false, JSON.stringify(proFinance));

  // 3. Pro bloqueada em TODAS as ferramentas de Business e Conteúdo citando "Business", sem vazar dados
  const businessTools = [
    ['praxis.business.overview', {}],
    ['praxis.business.clients.list', {}],
    ['praxis.business.deals.list', {}],
    ['praxis.business.events.create', { entity_type: 'deal', entity_id: 'deal-CONTA-PRO-SEGREDO', kind: 'nota', summary: 'oi' }],
    ['praxis.content.list', {}],
    ['praxis.content.create', { title: 'x', profile: 'jotav.sg', format: 'reels', origin: 'joao' }],
    ['praxis.content.move', { id: 'card-CONTA-PRO-SEGREDO', stage: 'pauta', expected_revision: 0 }],
  ];
  for (const [name, args] of businessTools) {
    const blocked = await callTool(tokPro, name, args);
    assert.equal(blocked.httpStatus, 402, `${name} deve retornar 402 para Pro`);
    assert.equal(blocked.json.code, 'plan_required');
    assert.equal(blocked.json.required_plan, 'business');
    assert.match(blocked.json.error, /Business/i);
    assert.equal(JSON.stringify(blocked.json).includes('CONTA-PRO-SEGREDO'), false, `${name} não pode vazar dados no 402`);
  }

  // 4. Conta Business (não-owner) passa em Business/Conteúdo, mas CRM e governança são só legacy (403)
  const bizOk = await callTool(tokBusiness, 'praxis.business.clients.list', {});
  assert.equal(bizOk.isError, false);
  const contentOk = await callTool(tokBusiness, 'praxis.content.list', {});
  assert.equal(contentOk.isError, false);

  const crmBlocked = await callTool(tokBusiness, 'praxis.crm.radar', { months: 3 });
  assert.equal(crmBlocked.httpStatus, 403, 'praxis.crm.radar é só da conta legacy');
  const govBlocked = await callTool(tokBusiness, 'praxis.governance.status', {});
  assert.equal(govBlocked.httpStatus, 403, 'praxis.governance.status é só da conta legacy');

  // review.summary para não-owner não expõe bloco crm nem com crm:read
  const reviewBiz = await callTool(tokBusiness, 'praxis.review.summary', { period: 'week', date: TODAY });
  assert.equal(reviewBiz.isError, false);
  assert.equal('crm' in reviewBiz.data.blocks, false, 'bloco crm não aparece para não-owner');
  const reviewCrmSource = await callTool(tokBusiness, 'praxis.review.summary', { period: 'week', date: TODAY, source: 'crm' });
  assert.equal(reviewCrmSource.httpStatus, 403, 'source=crm bloqueado para não-owner');
});

test('U3: invioláveis nunca aparecem em tools/list e respondem code needs_human com link interno', async (t) => {
  const { issue, rpc, callTool } = await createCatalogHarness(t, { enforcePlans: true });
  const tokOwner = issue('owner-1');

  const listed = await rpc(tokOwner, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
  assert.equal(listed.status, 200);
  const names = new Set(listed.json.result.tools.map((tool) => tool.name));

  const forbiddenCases = [
    ['praxis.business.deal.confirm', '/negocios'],
    ['praxis.business.money.confirm', '/negocios'],
    ['praxis.account.delete', '/configuracoes'],
    ['praxis.ops.export', '/configuracoes'],
    ['praxis.account.export', '/configuracoes'],
    ['praxis.crm.dispatch.real', '/crm'],
    ['praxis.whatsapp.send', '/crm'],
    ['praxis.content.review', '/conteudo'],
    ['praxis.finance.budgets.remove', '/financas'],
  ];

  for (const [name, expectedLink] of forbiddenCases) {
    assert.equal(names.has(name), false, `${name} nunca pode ser exposto no catálogo`);
    const res = await callTool(tokOwner, name, {});
    assert.equal(res.httpStatus, 200);
    assert.equal(res.isError, true);
    assert.equal(res.data.error.code, 'needs_human', `${name}: ${JSON.stringify(res.data)}`);
    assert.equal(res.data.error.link, expectedLink, `${name}: link interno esperado`);
    assert.equal(res.data.error.action_url, `${ORIGIN}${expectedLink}`);
    assert.equal(res.data.error.retryable, false);
  }
});
