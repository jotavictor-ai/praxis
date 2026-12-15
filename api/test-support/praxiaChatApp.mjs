/**
 * App em processo para a conversa da praxIA (Fase 5): mesma ordem do server.js (auth → portão de plano → rotas),
 * serviços reais sobre a camada de storage (SQLite em pasta temporária), um banco por conta, sessões de verdade.
 * Contas: titular (legacy), Bia e Carla (convidadas, termos aceitos) e uma demo. Modelo SEMPRE falso: o teste
 * passa `requestModel` (fetch injetado); nada sai para a rede. Portão de plano ligável por `setEnforcement`.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import express from 'express';
import { createApiAuthMiddleware, createSession, initAuthSchema, LEGACY_OWNER } from '../praxisAuth.js';
import { TERMS_VERSION } from '../lib/legal.js';
import { initializeDatabase } from '../lib/dbInit.js';
import { initCaptureQueueSchema, enqueueTextCapture } from '../captureQueue.js';
import { initPurchaseSchema } from '../purchaseList.js';
import { initFinanceSchema } from '../finance.js';
import { initProjectsSchema } from '../projects.js';
import { initContinuityGuidanceSchema } from '../continuityGuidance.js';
import { initTaskCalendarQueueSchema } from '../lib/taskCalendarQueue.js';
import { initDayRolloverSchema } from '../lib/dayRollover.js';
import { initBusinessSchema } from '../lib/businessSchema.js';
import { initBusinessMoneySchema } from '../lib/businessMoneySchema.js';
import { initInfraSchema } from '../lib/infraSchema.js';
import { initCrmSchema } from '../lib/crmSchema.js';
import { initContentSchema } from '../lib/contentSchema.js';
import { ensureOAuthTables } from '../lib/oauth/schema.js';
import { createUserDbs } from '../lib/userDbs.js';
import { createTenantDb } from '../lib/tenantDb.js';
import { createAccountActivity } from '../lib/accountDeletion.js';
import { createPlanGate } from '../lib/planGate.js';
import { createAiUsage, initAiUsageSchema, setAiUsage } from '../lib/aiUsage.js';
import { createStorageRuntime } from '../storage/runtime.js';
import { createTasksService } from '../services/routine/tasks.js';
import { createHabitsService, createHabitLogsService } from '../services/routine/habits.js';
import { createGoalsService } from '../services/routine/goals.js';
import { createFocusService } from '../services/routine/focusWellness.js';
import { createPurchasesService } from '../services/purchases.js';
import { createProjectsService } from '../services/personal/projects.js';
import { createBusinessService } from '../services/business/index.js';
import { createFinanceReadsService } from '../services/finance/reads.js';
import { crmReads as createCrmReadsService } from '../services/crm/read.js';
import { createInsightsService } from '../services/personal/insights.js';
import { reviewSummary } from '../services/reviewSummary.js';
import { buildGovernanceSnapshot } from '../services/governance.js';
import { registerPraxiaUsageRoutes } from '../routes/praxiaUsage.js';
import { startTestServer } from './helpers.mjs';

export const CHAT_TODAY = '2026-12-15';
export const CHAT_API_KEY = 'chave-dos-agentes-f5';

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

/**
 * @param {object} t contexto do node:test (limpeza)
 * @param {object} [options]
 * @param {(app: object, deps: object) => void} [options.mount] monta as rotas da conversa (unidades 3 e 4)
 * @param {() => number} [options.now] relógio das pendências e do medidor
 */
export async function buildPraxiaChatApp(t, { mount = null, now = () => Date.now() } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-f5-chat-'));
  const controlPath = path.join(dir, 'praxis.db');
  const controlDb = new Database(controlPath);
  prepareSchema(controlDb);
  initAuthSchema(controlDb);
  ensureOAuthTables(controlDb);
  initAiUsageSchema(controlDb);
  const insert = controlDb.prepare(`INSERT INTO praxis_users (id, username, password_hash, display_name, legacy_owner, is_demo,
    onboarding_status, demo_expires_at, terms_version, terms_accepted_at) VALUES (?, ?, 'x', ?, ?, ?, ?, ?, ?, ?)`);
  const accepted = new Date().toISOString();
  insert.run('u-owner', 'jota', 'João', 1, 0, 'legacy', null, null, null);
  insert.run('u-bia', 'bia', 'Bia', 0, 0, 'done', null, TERMS_VERSION, accepted);
  insert.run('u-carla', 'carla', 'Carla', 0, 0, 'done', null, TERMS_VERSION, accepted);
  insert.run('u-demo', 'visita-abcd1234', 'Visita', 0, 1, 'demo', '2099-01-01T00:00:00.000Z', null, null);

  const userDbs = createUserDbs({ controlDb, dataDir: path.join(dir, 'data'), prepare: prepareSchema, log: { log() {}, warn() {} } });
  const tenant = createTenantDb({ bootDb: controlDb, open: userDbs.open });
  const storageRuntime = createStorageRuntime({
    engine: 'sqlite',
    currentOwner: tenant.currentUserId,
    sqlite: {
      pathFor: (owner) => (owner === LEGACY_OWNER ? controlPath : userDbs.fileFor(owner)),
      prepare: (owner) => { tenant.dbFor(owner); },
    },
  });
  const storage = storageRuntime.storage;
  const getLocalDateString = () => CHAT_TODAY;
  const addDaysLocal = (ymd, delta) => {
    const [y, m, d] = ymd.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + delta, 12, 0, 0)).toISOString().slice(0, 10);
  };
  const stripPriorityPrefix = (title) => String(title || '').replace(/^\s*P\d+\s*(?:[—–-]|:|\.)\s*/i, '').trim() || String(title || '').trim();
  const fixedNow = () => new Date(`${CHAT_TODAY}T15:00:00.000Z`);
  const isDemoScope = (req) => Boolean(req?.praxisAuth?.user?.is_demo) || tenant.currentUserId() === 'u-demo';

  const services = {
    tasks: createTasksService({ storage, getLocalDateString, addDaysLocal, stripPriorityPrefix, SKIP_REASONS: new Set(['time', 'energy', 'context', 'other']), calendarEnabled: () => false, now: fixedNow }),
    habits: createHabitsService({ storage, getLocalDateString, stripPriorityPrefix, now: fixedNow }),
    habitLogs: createHabitLogsService({ storage, HABIT_OUTCOMES: new Set(['done', 'skipped']), SKIP_REASONS: new Set(['time', 'energy', 'context', 'other']), now: fixedNow }),
    goals: createGoalsService({ storage, getLocalDateString, now: fixedNow }),
    purchases: createPurchasesService({ storage, now: fixedNow }),
    projects: createProjectsService({ storage, now: fixedNow, today: getLocalDateString }),
    business: createBusinessService({ storage, today: getLocalDateString, now: fixedNow }),
    focus: createFocusService({ storage, now: fixedNow }),
    financeReads: createFinanceReadsService({ storage, now: fixedNow }),
    crmReads: createCrmReadsService(storage, fixedNow),
    reviewSummary: ({ period = 'week', date, source, today } = {}) => reviewSummary(storage, { period, date: date ?? CHAT_TODAY, source, today: today ?? CHAT_TODAY }),
    buildGovernanceSnapshot: ({ owner, isDemo = false } = {}) => buildGovernanceSnapshot({ storage, owner, isDemo }),
    enqueueTextCapture: (payload) => enqueueTextCapture(tenant.db, payload),
    getLocalDateString,
    isDemoScope: () => isDemoScope(null),
  };
  const insights = createInsightsService({ storage, now: fixedNow });

  let enforcement = false;
  const planGate = createPlanGate({ controlDb, enforcement: () => enforcement });
  const accountActivity = createAccountActivity();
  const usage = createAiUsage({ db: controlDb, now, log: { warn() {} } });

  const app = express();
  app.use(express.json());
  app.use(createApiAuthMiddleware({ db: controlDb, apiKey: CHAT_API_KEY, runAs: tenant.runAs, accountActivity }));
  app.use(planGate.attach);
  setAiUsage(app, usage);
  const deps = { controlDb, tenant, services, insights, planGate, accountActivity, getLocalDateString, isDemoScope, now };
  if (mount) mount(app, deps);
  registerPraxiaUsageRoutes(app);
  const server = await startTestServer(app);
  t.after(async () => {
    await server.close();
    storageRuntime.close();
    tenant.closeAll();
    if (controlDb.open) controlDb.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const cookieFor = (userId) => {
    let raw = '';
    createSession(controlDb, userId, { setHeader: (_k, v) => { raw = v.split(';')[0]; } }, { secureCookie: false });
    return raw;
  };
  async function call(method, url, { cookie, key, body } = {}) {
    const res = await fetch(server.base + url, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
        ...(key ? { authorization: `Bearer ${key}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => null);
    return { status: res.status, json, headers: res.headers };
  }
  /** Roda `fn` no escopo de dados da conta (como uma requisição dela). */
  const as = (owner, fn) => tenant.runAs(owner === 'u-owner' ? LEGACY_OWNER : owner, fn);
  // Plano pago com período em dia (paid_until no futuro); free sem período.
  const setPlan = (userId, plan) => controlDb.prepare("UPDATE praxis_users SET plan = ?, plan_status = 'active', paid_until = ? WHERE id = ?")
    .run(plan, plan === 'free' ? null : '2099-01-01T00:00:00.000Z', userId);

  return {
    base: server.base, dir, controlDb, tenant, services, insights, usage, call, cookieFor, as, setPlan,
    setEnforcement: (value) => { enforcement = Boolean(value); },
    accountActivity,
  };
}
