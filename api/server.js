import express from 'express';
import cors from 'cors';
import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  initAuthSchema,
  ensureDefaultUser,
  registerAuthRoutes,
  createApiAuthMiddleware,
  LEGACY_OWNER,
} from './praxisAuth.js';
import { ensureOAuthTables } from './lib/oauth/schema.js';
import { requireMcpEnabled } from './lib/oauth/config.js';
import { createWellKnownRouter } from './routes/wellKnown.js';
import { createOAuthRouter } from './routes/oauth.js';
import { createMcpRouter } from './routes/mcp.js';
import { initializeDatabase, resolveDbPath } from './lib/dbInit.js';
import { CATEGORIES, enrichCategory } from './lib/categories.js';
import { createCalendarServices } from './lib/calendarSync.js';
import { initTaskCalendarQueueSchema } from './lib/taskCalendarQueue.js';
import { createAsyncTaskCalendarQueue, createCoordinatedCalendarSync } from './services/routine/calendarQueue.js';
import { initDayRolloverSchema } from './lib/dayRollover.js';
import { createDayRollover } from './services/routine/dayRollover.js';
import { createPushClock, createReminderRunner } from './services/routine/pushClock.js';
import { createRequestLog, resolveApiVersion } from './lib/requestLog.js';
import { createTenantDb } from './lib/tenantDb.js';
import { createUserDbs } from './lib/userDbs.js';
import { cleanupExpiredDemos, deleteVisitorDemoAccount, removeUserDbFiles } from './lib/demoAccounts.js';
import { cleanupExpiredAccessRequests } from './lib/accessRequests.js';
import { registerPortaPublicRoutes } from './routes/portaPublic.js';
import { registerAccountRoutes, registerFirebaseLoginRoute } from './routes/account.js';
import { createFirebaseTokenVerifier, resolveFirebaseConfig } from './lib/firebaseToken.js';
import { createAccountActivity, processPendingPurges, resolveDeletionDirs } from './lib/accountDeletion.js';
import { createOriginLock } from './lib/originLock.js';
import { createAccessRouter } from './routes/access.js';
import { createTasksRouter, registerIdeaToTaskRoute } from './routes/tasks.js';
import { createHabitsRouter, registerHabitLogRoutes } from './routes/habits.js';
import { createWellnessRouter } from './routes/wellness.js';
import { createFocusRouter } from './routes/focus.js';
import { createGoalsRouter } from './routes/goals.js';
import { createRitualsRouter } from './routes/rituals.js';
import { createPurchasesRouter } from './routes/purchases.js';
import { createSettingsRouter } from './routes/settings.js';
import { createSettingsService } from './services/personal/settings.js';
import { readVapidConfig } from './lib/webPush.js';
import { createPushService } from './services/push.js';
import { createPushRouter } from './routes/push.js';
import { createGamificationRouter } from './routes/gamification.js';
import { createSearchRouter } from './routes/search.js';
import { createInsightsRouter, registerPraxiaRoutes } from './routes/insights.js';
import { createReviewSummaryRouter, createWeeklyReviewsRouter } from './routes/weeklyReviews.js';
import { registerParseVoiceRoutes } from './routes/parseVoice.js';
import { registerPraxiaUsageRoutes } from './routes/praxiaUsage.js';
import { registerPraxiaChatRoutes } from './routes/praxiaChat.js';
import { createPendingActions, createPraxiaActions } from './lib/praxiaActions.js';
import { registerOpsRoutes, createCategoriesRouter } from './routes/ops.js';
import { registerCaptureRoutes } from './routes/captures.js';
import { initCaptureQueueSchema, enqueueTextCapture } from './captureQueue.js';
import { initPurchaseSchema } from './purchaseList.js';
import { initFinanceSchema, seedFinanceIfEmpty } from './finance.js';
import { createFinanceRouter } from './routes/finance.js';
import { initProjectsSchema, seedProjectsIfEmpty } from './projects.js';
import { initContinuityGuidanceSchema } from './continuityGuidance.js';
import { initBusinessSchema } from './lib/businessSchema.js';
import { initBusinessMoneySchema } from './lib/businessMoneySchema.js';
import { initCrmSchema } from './lib/crmSchema.js';
import { initInfraSchema } from './lib/infraSchema.js';
import { createProjectsRouter } from './routes/projects.js';
import { createBusinessRouter } from './routes/business.js';
import { createBusinessService } from './services/business/index.js';
import { createBusinessMoneyRouter } from './routes/businessMoney.js';
import { createBusinessMoneyService } from './services/business/money.js';
import { createDispatchClock, createDispatchRunner } from './services/crm/dispatchQueue.js';
import { createChannel } from './services/crm/dispatchChannel.js';
import { dispatchTime } from './services/crm/dispatchTime.js';
import { createCrmRouter, crmImportParser, crmBodyError } from './routes/crm.js';
import { createContentRouter } from './routes/content.js';
import { createContentService } from './services/content/index.js';
import { createInfraRouter } from './routes/infra.js';
import { createInfraService } from './services/infra/index.js';
import { createProjectsService } from './services/personal/projects.js';
import { createGuidanceService } from './services/personal/guidance.js';
import { createInsightsService } from './services/personal/insights.js';
import { createStorageRuntime, storageEngineFromEnv } from './storage/runtime.js';
import { createWeeklyReviewsService } from './services/weeklyReviews.js';
import { createPurchasesService } from './services/purchases.js';
import { createFocusService, createWellnessService } from './services/routine/focusWellness.js';
import { createGoalsService } from './services/routine/goals.js';
import { createGamificationService } from './services/routine/gamification.js';
import { createHabitsService, createHabitLogsService } from './services/routine/habits.js';
import { createTasksService } from './services/routine/tasks.js';
import { createFinanceReadsService } from './services/finance/reads.js';
import { createFinanceLedgerService } from './services/finance/ledger.js';
import { crmReads as createCrmReadsService } from './services/crm/read.js';
import { reviewSummary } from './services/reviewSummary.js';
import { buildGovernanceSnapshot } from './services/governance.js';
import { installGracefulShutdown } from './lib/shutdown.js';
import { finalErrorHandler } from './lib/finalErrorHandler.js';
import { planExportSummary } from './lib/entitlements.js';
import { createPlanGate } from './lib/planGate.js';
import { createBillingRouter } from './routes/billing.js';
import { createAsaasWebhook, webhookBodyParser } from './lib/billing/webhook.js';
import { processPendingBillingCancels } from './lib/billing/cancelQueue.js';
import { createAsaasClient } from './lib/billing/asaasClient.js';
import { billingConfig } from './lib/billing/config.js';
import { createAiUsage, initAiUsageSchema, setAiUsage } from './lib/aiUsage.js';
import { readPreferences } from './lib/onboardingPreferences.js';
import { createTodaySummaryService } from './services/personal/todaySummary.js';
import { createTodayRouter } from './routes/today.js';
import { createOwnerOnlyNotFound } from './lib/ownerOnly.js';
import { createRankingService, initRankingSchema } from './lib/seasonRanking.js';
import { createSupportService, initSupportSchema } from './lib/support.js';
import { supportRequestsDomain } from './storage/domains/supportRequests.js';
import { createSupportRouter } from './routes/support.js';
import { createStorage } from './storage/index.js';
import { createSqliteDriver } from './storage/sqlite/driver.js';

// As pilhas de teste têm ambiente próprio e não abrem os arquivos de configuração da VPS.
const envOnly = process.env.PRAXIS_ENV_ONLY === '1' || Boolean(process.env.NODE_TEST_CONTEXT);
function loadEnvFile(filePath, allowedPrefixes = []) {
  if (envOnly) return;
  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
      if (!match) continue;
      const key = match[1];
      if (allowedPrefixes.length && !allowedPrefixes.some(prefix => key.startsWith(prefix))) continue;
      if (process.env[key]) continue;
      let value = match[2].trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      process.env[key] = value;
    }
  } catch { /* optional files */ }
}

// Production VPS absolute paths first (must keep for deploy zero-touch)
loadEnvFile('/root/.openclaw/secrets/gog.env', ['GOG_']);
loadEnvFile('/root/.hermes/secrets/gog.env', ['GOG_']);
loadEnvFile('/root/.hermes/secrets/forja-api.env', ['PRAXIS_', 'FORJA_']);

let GEMINI_API_KEY = process.env.GEMINI_API_KEY;
if (!GEMINI_API_KEY && !envOnly) {
  try {
    const envFile = fs.readFileSync('/root/.hermes/secrets/gemini-api.env', 'utf-8');
    const match = envFile.match(/^GEMINI_API_KEY\s*=\s*(.+)$/m);
    if (match) GEMINI_API_KEY = match[1].trim().replace(/^['"]|['"]$/g, '');
  } catch { /* optional */ }
}

// Load Forja API key. Server/automation only — never VITE_*.
let FORJA_API_KEY = process.env.FORJA_API_KEY;
if (!FORJA_API_KEY && !envOnly) {
  try {
    const envFile = fs.readFileSync('/root/.hermes/secrets/api_keys.env', 'utf-8');
    const match = envFile.match(/FORJA_API_KEY\s*=\s*(.+)/);
    if (match) FORJA_API_KEY = match[1].trim();
    const passMatch = envFile.match(/(?:PRAXIS_APP_PASSWORD|FORJA_APP_PASSWORD)\s*=\s*(.+)/);
    if (passMatch && !process.env.PRAXIS_APP_PASSWORD && !process.env.FORJA_APP_PASSWORD) {
      process.env.PRAXIS_APP_PASSWORD = passMatch[1].trim();
    }
  } catch { /* optional */ }
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Local .env fallback (dev). Does not override existing process.env.
loadEnvFile(path.join(__dirname, '.env'));
loadEnvFile(path.join(__dirname, '..', '.env'));
if (!GEMINI_API_KEY && process.env.GEMINI_API_KEY) GEMINI_API_KEY = process.env.GEMINI_API_KEY;
if (!FORJA_API_KEY && process.env.FORJA_API_KEY) FORJA_API_KEY = process.env.FORJA_API_KEY;

// Motor da camada nova escolhido antes de abrir qualquer banco: valor desconhecido não sobe o servidor.
const STORAGE_ENGINE = storageEngineFromEnv();
const vapid = readVapidConfig(process.env);
if (!vapid) console.warn('[push] Notificações desligadas. Confira a configuração VAPID do servidor.');

const app = express();
const PORT = process.env.PORT || 18556;
const APP_TIME_ZONE = process.env.FORJA_TIME_ZONE || 'America/Fortaleza';

function getLocalDateString(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: APP_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date).reduce((acc, part) => {
    if (part.type !== 'literal') acc[part.type] = part.value;
    return acc;
  }, {});

  return `${parts.year}-${parts.month}-${parts.day}`;
}

function addDaysLocal(dateString, days) {
  const [year, month, day] = dateString.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days, 12, 0, 0));
  return getLocalDateString(date);
}

const HABIT_OUTCOMES = new Set(['done', 'skipped']);
const SKIP_REASONS = new Set(['time', 'energy', 'context', 'other']);

const allowedBrowserOrigins = new Set([
  // Só o domínio da Praxis (15/12/2026). www.onepraxis.app redireciona na borda e não roda o app.
  'https://onepraxis.app',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);
function isAllowedBrowserOrigin(req, origin) {
  return !origin || allowedBrowserOrigins.has(origin)
    || (/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(origin)
      && origin === `http://${req.get('host')}`);
}
app.use((req, res, next) => {
  const origin = req.get('Origin');
  if (!isAllowedBrowserOrigin(req, origin) && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    return res.status(403).json({ error: 'Origem não autorizada.' });
  }
  return next();
});
app.use(cors((req, done) => done(null, {
  origin: isAllowedBrowserOrigin(req, req.get('Origin')),
  credentials: true,
  exposedHeaders: ['X-Praxis-Account', 'X-Request-Id', 'X-Praxis-Api-Version'],
})));
app.use(createRequestLog({ version: resolveApiVersion(__dirname) }));
// B4: trava de origem, desligada sem PRAXIS_ORIGIN_SECRET (o pedido local direto dos agentes segue isento).
const originLock = createOriginLock();
if (originLock) app.use(originLock);
// Envios em lote dos agentes (Midas e Argos) passam do limite padrão de 100 KB: corpo maior só nessas duas rotas.
app.use(['/api/business/money/ingest', '/api/infra/ingest'], express.json({ limit: '2mb' }));
// Webhook do Asaas (FROZEN LF2/3 12.17): corpo de até 64 KB, parser antes do express.json global.
app.use('/api/billing/webhook/asaas', ...webhookBodyParser());
app.use('/api/crm/import', crmImportParser, crmBodyError);
app.use(express.json());

const COOKIE_SECURE = !['0', 'false', 'no'].includes(
  String(process.env.PRAXIS_COOKIE_SECURE ?? '1').toLowerCase(),
);

// O banco de sempre: dados do dono legado e controle de usuários e sessões.
const controlDbPath = resolveDbPath(__dirname);
const controlDb = new Database(controlDbPath);
controlDb.pragma('journal_mode = WAL');

/** Esquema e linhas padrão. As sementes pessoais (finanças e frentes do João) só no banco dele. */
function prepareUserData(target, { personalSeeds }) {
  initializeDatabase(target);
  initCaptureQueueSchema(target);
  initPurchaseSchema(target);
  initFinanceSchema(target);
  if (personalSeeds) seedFinanceIfEmpty(target);
  initProjectsSchema(target);
  initContinuityGuidanceSchema(target);
  // Fila da agenda e virada do dia moram no storage: a tabela precisa existir em TODO banco de conta.
  initTaskCalendarQueueSchema(target);
  initDayRolloverSchema(target);
  // Mission Control (negócios): só cria as tabelas que faltam, nenhuma existente muda.
  initBusinessSchema(target);
  initBusinessMoneySchema(target);
  initInfraSchema(target);
  initCrmSchema(target);
  if (personalSeeds) seedProjectsIfEmpty(target);
}

prepareUserData(controlDb, { personalSeeds: true });
initAuthSchema(controlDb);
ensureOAuthTables(controlDb);
ensureDefaultUser(controlDb);
// Fase 5: franquia e medidor da PraxIA no banco de controle (sobrevive a reinício).
initAiUsageSchema(controlDb);
const aiUsage = createAiUsage({ db: controlDb });
setAiUsage(app, aiUsage);
initRankingSchema(controlDb);
initSupportSchema(controlDb);

// Um banco por pessoa: as rotas recebem `db`, que sempre aponta para o banco de quem o servidor
// identificou na requisição. Enquanto o servidor sobe (sem requisição), aponta para o banco legado.
const dataDir = process.env.PRAXIS_DATA_DIR || path.join(__dirname, 'data');
const userDbs = createUserDbs({
  controlDb,
  dataDir,
  prepare: (target) => prepareUserData(target, { personalSeeds: false }),
});
const tenant = createTenantDb({ bootDb: controlDb, open: userDbs.open });
const db = tenant.db;
const findDemoFlag = controlDb.prepare('SELECT is_demo FROM praxis_users WHERE id = ?').pluck();
const isDemoOwner = (owner) => Boolean(owner && owner !== LEGACY_OWNER && Number(findDemoFlag.get(owner)) === 1);
const isDemoScope = (req) => Boolean(req?.praxisAuth?.user?.is_demo) || isDemoOwner(tenant.currentUserId());
const isLegacyScope = () => tenant.currentUserId() === LEGACY_OWNER && !isDemoScope();

// Camada de persistência assíncrona (migração): conexão dedicada por dono, mesmo arquivo do banco
// dele. O preparo (criar/alinhar o banco) continua com a fachada legada; o dono vem do mesmo escopo.
const storageRuntime = createStorageRuntime({
  engine: STORAGE_ENGINE,
  currentOwner: tenant.currentUserId,
  sqlite: {
    pathFor: (owner) => (owner === LEGACY_OWNER ? controlDbPath : userDbs.fileFor(owner)),
    prepare: (owner) => { tenant.dbFor(owner); },
  },
});
const ranking = createRankingService({ controlDb, storage: storageRuntime.storage, getLocalDateString });
const supportStorage = createStorage({
  driver: createSqliteDriver({ open: () => controlDb, domains: [supportRequestsDomain] }),
  currentOwner: () => LEGACY_OWNER,
  domains: [supportRequestsDomain],
});
const support = createSupportService({ controlDb, storage: supportStorage });
const syncRankingProgress = () => ranking.syncIfOptedIn(tenant.currentUserId());
const weeklyReviews = createWeeklyReviewsService({ storage: storageRuntime.storage });
const push = createPushService({ storage: storageRuntime.storage, config: vapid });
const purchases = createPurchasesService({ storage: storageRuntime.storage });
const focus = createFocusService({ storage: storageRuntime.storage, getLocalDateString, onProgressChange: syncRankingProgress });
const wellness = createWellnessService({ storage: storageRuntime.storage });
const goals = createGoalsService({ storage: storageRuntime.storage, getLocalDateString });
const gamification = createGamificationService({ storage: storageRuntime.storage, getLocalDateString, onProgressChange: syncRankingProgress });
const habits = createHabitsService({ storage: storageRuntime.storage, getLocalDateString, stripPriorityPrefix });
const habitLogs = createHabitLogsService({ storage: storageRuntime.storage, getLocalDateString, HABIT_OUTCOMES, SKIP_REASONS, onProgressChange: syncRankingProgress });

/** Trabalho de relógio (sem requisição): roda uma vez para cada dono, um de cada vez, no banco dele. */
async function forEachOwnerAsync(label, fn) {
  for (const owner of userDbs.ownerKeys()) {
    try {
      await tenant.runAs(owner, fn);
    } catch (error) {
      console.error(`[contas] ${label} falhou para ${owner === LEGACY_OWNER ? 'o dono legado' : `a conta ${owner.slice(0, 8)}…`}:`, error?.message || error);
    }
  }
}

/**
 * O que é pessoal do dono legado e está ligado ao servidor (agenda do Google, banco pelo Pierre,
 * dados de partida escritos no código) não existe para as outras contas.
 */
const legacyOnly = (code, message) => (req, res, next) => {
  if (isDemoScope(req)) {
    return res.status(403).json({
      error: 'Esta integração externa está desativada no modo demonstração.',
      code: 'demo_blocked',
    });
  }
  if (isLegacyScope()) return next();
  return res.status(404).json({ error: message, code });
};
const ownerOnlyNotFound = createOwnerOnlyNotFound({
  isLegacy: (req) => isLegacyScope() && !isDemoScope(req),
});

const closeAccountConnections = (userId) => {
  if (!userId || userId === LEGACY_OWNER) return;
  storageRuntime.closeOwner(userId);
  tenant.closeUser(userId);
};
// Exclusão de conta (FROZEN 5.9 e 12.4): pedidos em voo por conta e as pastas pela regra do praxis-backup.sh.
const accountActivity = createAccountActivity();
// Cancelamento no Asaas de conta apagada (FROZEN LF2/3 2.3 e 12.7): sem a cobrança ligada, nada sai para a rede.
const cancelBilling = () => processPendingBillingCancels(controlDb, {
  client: createAsaasClient({ config: () => billingConfig() }),
  config: () => billingConfig(),
});
const deletionDeps = {
  ...resolveDeletionDirs(__dirname),
  dataDir,
  closeConnections: closeAccountConnections,
  accountActivity,
  cancelBilling,
};
// Webhook do Asaas (6.6): eventos que falharam na rebusca são refeitos pela limpeza periódica (12.6).
const billingWebhook = createAsaasWebhook({ controlDb });
const runPortaCleanup = () => {
  try {
    cleanupExpiredDemos(controlDb, { dataDir, closeConnections: closeAccountConnections });
    cleanupExpiredAccessRequests(controlDb);
  } catch (error) {
    console.error('[porta] limpeza periódica falhou:', error?.code || error?.name || 'Error');
  }
  // Purga de conta apagada que não pegou a trava do backup (12.4): tenta de novo sem esperar.
  processPendingPurges(controlDb, deletionDeps).catch((error) => {
    console.error('[conta] purga pendente falhou:', error?.code || error?.name || 'Error');
  });
  // Sem PRAXIS_BILLING=1 e as chaves do Asaas, não faz nada.
  billingWebhook.retryFailed().catch((error) => {
    console.error('[billing] reprocesso de eventos falhou:', error?.code || error?.name || 'Error');
  });
  cancelBilling().catch((error) => {
    console.error('[billing] fila de cancelamento falhou:', error?.code || error?.name || 'Error');
  });
};
runPortaCleanup();

const provisionUserDb = (userId, displayName) => {
  const userDb = tenant.dbFor(userId);
  userDb.prepare("UPDATE user_settings SET full_name = ? WHERE id = 'default'").run(displayName);
};

// Firebase (FROZEN 3, 4 e 12.1): env ausente ou fora das guardas = desligado (503 firebase_disabled).
const firebaseConfig = resolveFirebaseConfig(process.env);
const firebase = { config: firebaseConfig, verifier: createFirebaseTokenVerifier({ config: firebaseConfig }) };

registerAuthRoutes(app, controlDb, {
  secureCookie: COOKIE_SECURE,
  firebaseConfig,
  accountActivity,
  onVisitorDemoLogout: (userId) => deleteVisitorDemoAccount(controlDb, userId, { dataDir, closeConnections: closeAccountConnections }),
});
registerPortaPublicRoutes(app, {
  controlDb,
  dataDir,
  secureCookie: COOKIE_SECURE,
  closeConnections: closeAccountConnections,
  provisionUserDb,
});
registerFirebaseLoginRoute(app, {
  controlDb,
  firebase,
  accountActivity,
  secureCookie: COOKIE_SECURE,
  provisionUserDb,
  cleanupFailedProvision: (userId) => {
    try { closeAccountConnections(userId); } catch { /* melhor esforço */ }
    removeUserDbFiles(dataDir, userId);
  },
});
app.use('/.well-known', createWellKnownRouter({ controlDb, now: () => Date.now() }));
app.use(['/api/oauth', '/api/mcp'], requireMcpEnabled);
app.use(createApiAuthMiddleware({ db: controlDb, runAs: tenant.runAs, apiKey: FORJA_API_KEY, accountActivity }));
// Portão de plano (FROZEN LF2/3 5 e 12.2): sem PRAXIS_PLAN_ENFORCEMENT=1 passa tudo; titular e chave dos agentes
// nunca 402. `attach` só calcula o acesso (cota da PraxIA); quem barra é requireEntitlement, montado no mesmo
// caminho de cada roteador abaixo, para o Express casar o portão como casa a rota (maiúscula, barra final).
const planGate = createPlanGate({ controlDb });
const { requireEntitlement } = planGate;
app.use(planGate.attach);
registerAccountRoutes(app, { controlDb, firebase, secureCookie: COOKIE_SECURE, deletion: deletionDeps });
app.use('/api/access', createAccessRouter({ controlDb }));
app.use('/api/support', createSupportRouter({ support }));
app.post('/api/billing/webhook/asaas', billingWebhook.handler);
// Cobrança (FROZEN LF2/3 seção 6): sem PRAXIS_BILLING=1 e as duas chaves do Asaas, as compras dão 503 e nada sai para a rede.
app.use('/api/billing', createBillingRouter({ controlDb }));
// Consentimento de IA de conta que não é titular: barrado na decisão que aprova (o GET /authorize é público).
app.use('/api/oauth/requests/:id/decision', requireEntitlement('mcp', { when: (req) => req.method === 'POST' && req.body?.approve === true }));
app.use('/api/oauth', createOAuthRouter({ controlDb, now: () => Date.now() }));

function stripPriorityPrefix(title) {
  if (typeof title !== 'string') return title;
  const cleaned = title.replace(/^\s*P\d+\s*(?:[—–-]|:|\.)\s*/i, '').trim();
  return cleaned || title.trim();
}

// A agenda do Google ligada ao servidor é a do dono legado. Para as outras contas, nada sai daqui:
// nem evento criado, nem fila, nem leitura da agenda dele.
const calendarServices = createCalendarServices({ db, getLocalDateString });
const { createCalendarRouter } = calendarServices;
const CALENDAR_NOT_LINKED = { skipped: true, reason: 'agenda não ligada a esta conta' };
const syncTaskToCalendar = (...args) => (isLegacyScope() ? calendarServices.syncTaskToCalendar(...args) : CALENDAR_NOT_LINKED);
const taskNeedsCalendarSync = (...args) => isLegacyScope() && calendarServices.taskNeedsCalendarSync(...args);
const runCalendarMaintenance = () => tenant.runAs(LEGACY_OWNER, () => calendarServices.runCalendarMaintenance());

// Agenda fora da transação da tarefa: as rotas gravam a intenção, a fila sincroniza depois.
const coordinatedCalendarSync = createCoordinatedCalendarSync({
  runLegacy: storageRuntime.runLegacy,
  readTask: (id) => db.prepare('SELECT * FROM tasks WHERE id = ?').get(id),
  syncTaskToCalendar,
});
const legacyCalendarQueue = createAsyncTaskCalendarQueue({ storage: storageRuntime.storage, syncTaskToCalendar: coordinatedCalendarSync });
const calendarQueue = {
  drain: async (...args) => (isLegacyScope() ? legacyCalendarQueue.drain(...args) : { processed: 0, done: 0, retry: 0, failed: 0 }),
  stats: (...args) => (isLegacyScope() ? legacyCalendarQueue.stats(...args) : { pending: 0, failed: 0 }),
};

// Tarefas pela camada assíncrona: status, XP, próxima ocorrência e a intenção de agenda na mesma transação;
// depois do commit a fila é drenada fora dela (e só o dono legado tem agenda ligada).
const tasks = createTasksService({
  storage: storageRuntime.storage,
  getLocalDateString,
  addDaysLocal,
  stripPriorityPrefix,
  enrichCategory,
  SKIP_REASONS,
  taskNeedsCalendarSync,
  calendarEnabled: isLegacyScope,
  scheduleCalendarDrain: () => setImmediate(() => { void calendarQueue.drain().catch((error) => console.error('[calendar-queue]', error.message)); }),
  onProgressChange: syncRankingProgress,
});

// --- Domain routes ---
app.use('/api/search', createSearchRouter(storageRuntime.storage));
app.use('/api/categories', createCategoriesRouter(CATEGORIES));
const findAccountRow = controlDb.prepare('SELECT * FROM praxis_users WHERE id = ?');
app.use(['/api/ops/governance', '/api/ops/agent-board'], ownerOnlyNotFound, requireEntitlement('governance'));
registerOpsRoutes(app, {
  apiDir: __dirname,
  storage: storageRuntime.storage,
  firebaseMode: firebaseConfig.mode,
  // A exportação leva só o resumo do plano da própria conta (FROZEN LF2/3 2.2).
  planSummary: (req) => planExportSummary(req.praxisAuth?.user?.id ? findAccountRow.get(req.praxisAuth.user.id) : null),
  // A conta exporta só as próprias linhas do medidor da PraxIA (Fase 5).
  aiUsage: (req) => aiUsage.exportRows(req.praxisOwner),
  rankingRow: (req) => ranking.exportRow(req.praxisOwner),
  supportRequests: (req) => support.exportRows(req.praxisOwner),
});
app.use('/api/purchases', createPurchasesRouter({ purchases }));
const projects = createProjectsService({ storage: storageRuntime.storage });
app.use('/api/projects', createProjectsRouter({ projects, guidance: createGuidanceService({ storage: storageRuntime.storage }), getLocalDateString }));
// Mission Control (negócios): clientes, negócios e histórico; autor da gravação só nestas rotas.
app.use('/api/business/money', requireEntitlement('business'), createBusinessMoneyRouter({ money: createBusinessMoneyService({ storage: storageRuntime.storage, today: () => getLocalDateString() }) }));
const business = createBusinessService({ storage: storageRuntime.storage, today: () => getLocalDateString() });
app.use('/api/business', requireEntitlement('business'), createBusinessRouter({ business }));
app.use('/api/content', requireEntitlement('content'), createContentRouter({ storage: storageRuntime.storage, tasks }));
const crmRuntime = {
  storage: storageRuntime.storage,
  channel: createChannel({ ownsChannel: () => isLegacyScope() && !isDemoScope(), isDemo: () => isDemoScope() }),
  ...dispatchTime(),
};
const dispatchClock = createDispatchClock({...crmRuntime,forEachOwnerAsync,run:createDispatchRunner(crmRuntime)});
app.use('/api/crm', ownerOnlyNotFound, requireEntitlement('crm'), createCrmRouter({...crmRuntime,onQueueChange:dispatchClock.wake,getLastClockRun:dispatchClock.lastRunAt}));
app.use('/api/infra', ownerOnlyNotFound, requireEntitlement('business'), createInfraRouter({ infra: createInfraService({ storage: storageRuntime.storage }) }));
app.post('/api/finance/sync', legacyOnly('bank_not_linked', 'Banco não ligado a esta conta'));
app.use('/api/finance/ingest', requireEntitlement('finance_full'));
app.use('/api/finance', createFinanceRouter({ db, getLocalDateString, storage: storageRuntime.storage }));
// Voz: o POST de áudio, o retry dele (12.14: transcreve de novo) e a transcrição avulsa. Texto e leituras ficam livres.
app.post(['/api/captures', '/api/captures/:id/retry'], requireEntitlement('voice'));
app.use(['/api/transcribe', '/api/parse-voice'], requireEntitlement('voice'));
registerCaptureRoutes(app, {
  db, apiDir: __dirname, isDemoScope,
  accountExists: (owner) => Boolean(controlDb.prepare('SELECT 1 FROM praxis_users WHERE id = ?').get(owner)),
});
app.use('/api/tasks', createTasksRouter({ tasks }));
registerIdeaToTaskRoute(app, { tasks });
app.use('/api/habits', createHabitsRouter({ habits }));
registerHabitLogRoutes(app, { habitLogs });
app.use('/api/wellness', createWellnessRouter({ wellness }));
app.use('/api/focus', createFocusRouter({ focus }));
app.use('/api/goals', createGoalsRouter({ goals }));
app.use('/api/user', createSettingsRouter({ settings: createSettingsService({ storage: storageRuntime.storage }) }));
app.use('/api/push', createPushRouter(push));
registerParseVoiceRoutes(app, {
  getLocalDateString,
  addDaysLocal,
  geminiApiKey: GEMINI_API_KEY,
  appTimeZone: APP_TIME_ZONE,
  isDemoScope,
  isLegacyScope: (req) => isLegacyScope() && !isDemoScope(req),
});
// Conta sem agenda ligada: o dia dela simplesmente não tem eventos (a tela não precisa tratar erro).
app.get('/api/calendar/today', (req, res, next) => (isLegacyScope() ? next() : res.json([])));
app.use('/api/calendar', legacyOnly('calendar_not_linked', 'Agenda não ligada a esta conta'), createCalendarRouter());
app.use('/api/rituals', createRitualsRouter({ habits, getLocalDateString }));
const insightsService = createInsightsService({ storage: storageRuntime.storage });
app.use(['/api/insights/weekly', '/api/insights/avoidance'], requireEntitlement('reviews_smart'));
app.use('/api/insights', createInsightsRouter({ insights: insightsService, getLocalDateString }));
registerPraxiaRoutes(app, { insights: insightsService, getLocalDateString, geminiApiKey: GEMINI_API_KEY, isDemoScope });
// Franquia e medidor da PraxIA (Fase 5): uso da própria conta e, para o titular, por conta.
registerPraxiaUsageRoutes(app);
app.use('/api/gamification', createGamificationRouter({ gamification, ranking }));
app.use('/api/weekly-reviews', createWeeklyReviewsRouter({ weeklyReviews }));
app.use('/api/review', createReviewSummaryRouter({ storage: storageRuntime.storage }));
const todaySummary = createTodaySummaryService({ storage: storageRuntime.storage, financeReads: createFinanceReadsService({ storage: storageRuntime.storage }) });
const hasFinanceModuleForReq = (req) => {
  if (req.query.finance === '0' || req.query.finance === 'false' || req.query.include_finance === '0') return false;
  const userId = req.praxisAuth?.user?.id;
  if (!userId) return true;
  const prefs = readPreferences(findAccountRow.get(userId));
  if (!prefs.modules) return true;
  return prefs.modules.financas === true;
};
app.use('/api/today', createTodayRouter({ todaySummary, hasFinanceModule: hasFinanceModuleForReq }));
const services = {
  tasks,
  habits,
  habitLogs,
  goals,
  purchases,
  projects,
  business,
  focus,
  financeReads: createFinanceReadsService({ storage: storageRuntime.storage }),
  crmReads: createCrmReadsService(storageRuntime.storage, crmRuntime.now),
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
  enqueueTextCapture: (firstArg, secondArg) => (
    secondArg !== undefined
      ? enqueueTextCapture(firstArg, secondArg)
      : enqueueTextCapture(db, firstArg)
  ),
  getLocalDateString,
  isDemoScope,
  content: createContentService({ storage: storageRuntime.storage, tasks }),
  financeLedger: createFinanceLedgerService({ storage: storageRuntime.storage }),
};
app.use('/api/mcp', createMcpRouter({ controlDb, tenant, services, now: () => Date.now(), accountActivity, planGate }));
// PraxIA em conversa (Fase 5): as mesmas ferramentas do MCP; pendência em memória que só a sessão web confirma.
const praxiaActions = createPraxiaActions({ controlDb, tenant, services, planGate, accountActivity, getLocalDateString, pending: createPendingActions() });
registerPraxiaChatRoutes(app, { actions: praxiaActions, services, insights: insightsService, getLocalDateString, isDemoScope, planGate, geminiApiKey: GEMINI_API_KEY, readCalendarToday: () => (isLegacyScope() ? calendarServices.getTodayEventsAsync() : []) });
// Fim da cadeia: erro sem tratamento responde JSON curto, nunca a página HTML com a pilha.
app.use(finalErrorHandler);

const HOST = process.env.HOST || '127.0.0.1';

// Virada do dia: fecha as vencidas antes de atender e segue conferindo a cada minuto.
const dayRollover = createDayRollover({ storage: storageRuntime.storage, getLocalDateString });
await forEachOwnerAsync('virada do dia', () => dayRollover.run('subida'));

// Daqui em diante, banco sem dono no escopo não responde: nenhuma rota cai nos dados de outra pessoa.
tenant.seal();

const clocks = [];
const pushClock = createPushClock({
  forEachOwnerAsync: (label, fn) => forEachOwnerAsync(label, () => (isDemoScope() ? undefined : fn())),
  runOwner: createReminderRunner({ storage: storageRuntime.storage, push }),
});
const server = app.listen(PORT, HOST, () => {
  if (vapid) pushClock.start();
  dispatchClock.start();
  console.log(`🔥 Praxis API running on ${HOST}:${PORT}`);
  console.log(`   Health: http://localhost:${PORT}/api/health`);
  setImmediate(() => {
    runCalendarMaintenance();
    tenant.runAs(LEGACY_OWNER, () => calendarQueue.drain());
  });
  // Retentativa das intenções de agenda que falharam (a espera entre tentativas fica na fila).
  clocks.push(setInterval(() => tenant.runAs(LEGACY_OWNER, () => calendarQueue.drain()), 60 * 1000).unref());
  // Uma passada por vez: se a anterior ainda não terminou, esta espera o próximo minuto.
  let rolling = false;
  clocks.push(setInterval(async () => {
    if (rolling) return;
    rolling = true;
    try { await forEachOwnerAsync('virada do dia', () => dayRollover.run('tick')); } finally { rolling = false; }
  }, 60 * 1000).unref());
  // Limpeza em processo de demonstrações descartáveis vencidas (e pedidos antigos na A4).
  clocks.push(setInterval(runPortaCleanup, 10 * 60 * 1000).unref());
});

installGracefulShutdown({
  server,
  steps: [
    ['relógios', () => { for (const clock of clocks) clearInterval(clock); }],
    ['disparos em andamento', () => dispatchClock.stop()],
    ['lembretes em andamento', () => pushClock.stop()],
    ['fila da agenda em andamento', () => legacyCalendarQueue.idle()],
    ['camada de persistência', () => storageRuntime.close()],
    ['bancos das contas', () => tenant.closeAll()],
    ['banco de controle', () => { if (controlDb.open) controlDb.close(); }],
  ],
});
