/**
 * Portão de plano no servidor (FROZEN LF2/3 seção 5). Montado logo depois do middleware de auth.
 *
 * - Sem PRAXIS_PLAN_ENFORCEMENT=1: passa tudo, sem consultar a conta (produção não muda).
 * - Titular (sessão dele ou chave dos agentes) e demonstração: nunca barrados.
 * - Falha aberta: erro ao ler a conta, conta ausente ou coluna faltando = passa.
 * - Sem o direito: 402 plan_required. Direito em read_only: GET/HEAD passam, o resto 402 com read_only.
 * - Com enforcement, deixa req.praxisAccess para a cota diária da praxIA por plano (modelRequestBudget).
 *
 * O consentimento de IA (FROZEN: /api/oauth/authorize) é barrado na decisão de aprovar
 * (POST /api/oauth/requests/:id/decision com approve), porque o GET /authorize é público e sem sessão.
 * O /api/mcp é público para o middleware de auth: a guarda roda dentro do router, depois do Bearer (mcpGuard).
 */
import { resolveAccess } from './entitlements.js';
import { planName, requiredPlanFor } from './plans.js';
import { graceDaysFrom, planEnforcementEnabled } from './billing/config.js';

const CAPTURE_AUDIO = /^\/api\/captures(?:\/[^/]+\/retry)?$/;
const CONSENT_DECISION = /^\/api\/oauth\/requests\/[^/]+\/decision$/;

/** Ordem do contrato. `when` restringe a linha (método, caminho, corpo). */
export const PLAN_GATE_MAP = Object.freeze([
  { prefix: '/api/crm', entitlement: 'crm' },
  { prefix: '/api/content', entitlement: 'content' },
  { prefix: '/api/business', entitlement: 'business' },
  { prefix: '/api/infra', entitlement: 'business' },
  { prefix: '/api/ops/governance', entitlement: 'governance' },
  { prefix: '/api/ops/agent-board', entitlement: 'governance' },
  // Só o POST de áudio (e a nova transcrição dele); /api/captures/text e as leituras ficam livres.
  { prefix: '/api/captures', entitlement: 'voice', when: (method, route) => method === 'POST' && CAPTURE_AUDIO.test(route) },
  { prefix: '/api/transcribe', entitlement: 'voice' },
  { prefix: '/api/parse-voice', entitlement: 'voice' },
  { prefix: '/api/finance/ingest', entitlement: 'finance_full' },
  { prefix: '/api/insights/weekly', entitlement: 'reviews_smart' },
  { prefix: '/api/insights/avoidance', entitlement: 'reviews_smart' },
  // Consentimento de conta que não é titular (o titular passa antes, como em todo o portão).
  {
    prefix: '/api/oauth/requests',
    entitlement: 'mcp',
    when: (method, route, body) => method === 'POST' && CONSENT_DECISION.test(route) && body?.approve === true,
  },
  // Portador de token de conta não titular: checado por mcpGuard dentro do router do MCP.
  { prefix: '/api/mcp', entitlement: 'mcp', inRouter: true },
].map((row) => Object.freeze(row)));

function normalizeRoute(path) {
  return String(path || '').toLowerCase().replace(/\/+$/, '');
}

/** Linha do mapa que vale para o pedido, ou null. Prefixo por segmento: /api/contents não é /api/content. */
export function entitlementForRequest(method, path, body) {
  const route = normalizeRoute(path);
  const verb = String(method || '').toUpperCase();
  for (const row of PLAN_GATE_MAP) {
    if (row.inRouter) continue;
    if (route !== row.prefix && !route.startsWith(`${row.prefix}/`)) continue;
    if (row.when && !row.when(verb, route, body)) continue;
    return row;
  }
  return null;
}

export function planRequiredBody(entitlement, { readOnly = false } = {}) {
  const required = requiredPlanFor(entitlement);
  return {
    error: `Este recurso faz parte do plano ${planName(required)}.`,
    code: 'plan_required',
    entitlement,
    required_plan: required,
    ...(readOnly && { read_only: true }),
  };
}

const isOwner = (user) => user?.legacy_owner === true || Number(user?.legacy_owner) === 1;
const isDemo = (user) => user?.is_demo === true || Number(user?.is_demo) === 1;

/**
 * @param {object} options
 * @param {import('better-sqlite3').Database} [options.controlDb] banco de controle (praxis_users)
 * @param {(userId: string) => object|undefined} [options.findAccount] leitura da conta (injetável)
 * @param {() => boolean} [options.enforcement] padrão: PRAXIS_PLAN_ENFORCEMENT=1, lido a cada pedido
 */
export function createPlanGate({
  controlDb = null,
  findAccount = null,
  enforcement = () => planEnforcementEnabled(),
  graceDays = () => graceDaysFrom(),
  now = () => Date.now(),
} = {}) {
  let statement = null;
  const readAccount = findAccount ?? ((userId) => {
    statement ??= controlDb.prepare('SELECT * FROM praxis_users WHERE id = ?');
    return statement.get(userId);
  });

  /** Acesso calculado da conta, ou null quando não dá para saber (falha aberta). */
  function accessFor(userId) {
    if (!userId) return null;
    try {
      const row = readAccount(userId);
      if (!row) return null;
      return resolveAccess(row, { now: now(), enforcement: true, graceDays: graceDays() });
    } catch {
      return null;
    }
  }

  function decide(access, entitlement, method) {
    if (!access || !entitlement) return null;
    if (access.entitlements.includes(entitlement)) return null;
    if (access.read_only.includes(entitlement) && (method === 'GET' || method === 'HEAD')) return null;
    return planRequiredBody(entitlement, { readOnly: access.read_only.includes(entitlement) });
  }

  function middleware(req, res, next) {
    if (!enforcement()) return next();
    const auth = req.praxisAuth;
    // Rota pública, auth aberta de desenvolvimento, chave dos agentes, titular e demo: nunca barrados.
    if (!auth || auth.type === 'api_key' || isOwner(auth.user) || isDemo(auth.user)) return next();
    const access = accessFor(auth.user?.id);
    if (!access) return next();
    req.praxisAccess = access;
    const row = entitlementForRequest(req.method, req.path, req.body);
    const denied = decide(access, row?.entitlement, String(req.method).toUpperCase());
    if (!denied) return next();
    res.set('Cache-Control', 'private, no-store');
    return res.status(402).json(denied);
  }

  /** Dentro do router do MCP, depois do Bearer: conta não titular sem o direito `mcp` = 402. */
  function mcpGuard(req, res, next) {
    if (!enforcement()) return next();
    const user = req.praxisAuth?.user ?? req.mcpAuth?.user;
    if (!user || isOwner(user) || isDemo(user)) return next();
    const access = accessFor(user.id);
    if (!access) return next();
    req.praxisAccess = access;
    const denied = decide(access, 'mcp', 'POST');
    if (!denied) return next();
    res.set('Cache-Control', 'no-store');
    return res.status(402).json(denied);
  }

  return { middleware, mcpGuard, accessFor };
}
