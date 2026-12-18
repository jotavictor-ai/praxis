/**
 * Portão de plano no servidor (FROZEN LF2/3 seção 5, com a revisão do Argos 12.1, 12.2 e 12.14).
 *
 * - 12.2: o portão é montado junto de cada roteador em server.js (`app.use('/api/crm', requireEntitlement('crm'), router)`),
 *   para o Express casar o portão do mesmo jeito que casa a rota (maiúscula, barra final). Nada de comparar texto de caminho.
 * - 12.1: no MCP, o portão roda em api/lib/mcp/auth.js logo depois do token, a cada chamada, e por ferramenta.
 * - Sem PRAXIS_PLAN_ENFORCEMENT=1: passa tudo, sem consultar a conta (produção não muda).
 * - Titular (sessão dele ou chave dos agentes) e demonstração: nunca barrados.
 * - Falha aberta: erro ao ler a conta, conta ausente ou coluna faltando = passa.
 * - Sem o direito: 402 plan_required. Direito em read_only: GET/HEAD passam, o resto 402 com read_only.
 * - Com enforcement, `attach` deixa req.praxisAccess para a cota diária da praxIA por plano (modelRequestBudget).
 */
import { resolveAccess } from './entitlements.js';
import { planName, requiredPlanFor } from './plans.js';
import { graceDaysFrom, planEnforcementEnabled } from './billing/config.js';

/**
 * Lista do contrato (seção 5 + 12.14), para documentação e para o teste de mutação conferir o que server.js monta.
 * A decisão NÃO lê esta lista: quem decide é o middleware montado em cada caminho.
 */
export const PLAN_GATE_MAP = Object.freeze([
  ['/api/crm', 'crm'],
  ['/api/content', 'content'],
  ['/api/business', 'business'],
  ['/api/infra', 'business'],
  ['/api/ops/governance', 'governance'],
  ['/api/ops/agent-board', 'governance'],
  ['POST /api/captures', 'voice'],
  ['POST /api/captures/:id/retry', 'voice'],
  ['/api/transcribe', 'voice'],
  ['/api/parse-voice', 'voice'],
  ['/api/finance/ingest', 'finance_full'],
  ['/api/insights/weekly', 'reviews_smart'],
  ['/api/insights/avoidance', 'reviews_smart'],
  ['POST /api/oauth/requests/:id/decision (approve)', 'mcp'],
  ['/api/mcp', 'mcp'],
].map((row) => Object.freeze(row)));

/** 12.1: direito de domínio de cada ferramenta do MCP, além de `mcp`. As de rotina e finanças manuais são livres no Pro. */
export const MCP_TOOL_ENTITLEMENTS = Object.freeze({
  'praxis.crm.radar': 'crm',
  'praxis.business.overview': 'business',
  'praxis.business.events.create': 'business',
  'praxis.governance.status': 'governance',
  'praxis.business.clients.list': 'business',
  'praxis.business.deals.list': 'business',
  'praxis.content.list': 'content',
  'praxis.content.create': 'content',
  'praxis.content.move': 'content',
});

/** Direitos que um corpo JSON-RPC do MCP exige: sempre `mcp`, mais o de cada tools/call (lote incluído). */
export function mcpEntitlementsFor(body) {
  const messages = Array.isArray(body) ? body : (body && typeof body === 'object' ? [body] : []);
  const needed = ['mcp'];
  for (const msg of messages) {
    if (msg?.method !== 'tools/call') continue;
    const entitlement = MCP_TOOL_ENTITLEMENTS[msg.params?.name];
    if (entitlement && !needed.includes(entitlement)) needed.push(entitlement);
  }
  return needed;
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

/** A234-2: a conta comum numa rota com portão sem conseguir ler o plano (falha fechada, só com enforcement). */
export const PLAN_CHECK_UNAVAILABLE = Object.freeze({
  error: 'Não deu para conferir o seu plano agora. Tente de novo em instantes.',
  code: 'plan_check_unavailable',
});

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

  /** Acesso calculado da conta, ou null quando não dá para saber (o portão fecha com 503; o attach só não calcula). */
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

  const exempt = (auth) => !auth || auth.type === 'api_key' || isOwner(auth.user) || isDemo(auth.user);

  /** Global, depois da auth: só calcula req.praxisAccess (cota da praxIA). Nunca barra. */
  function attach(req, _res, next) {
    if (!enforcement() || exempt(req.praxisAuth)) return next();
    const access = accessFor(req.praxisAuth.user?.id);
    if (access) req.praxisAccess = access;
    return next();
  }

  /**
   * Middleware montado no mesmo caminho do roteador. `when(req)` restringe (ex.: só a decisão que aprova).
   * Rota pública, auth aberta de desenvolvimento, chave dos agentes, titular e demo: nunca barrados.
   */
  function requireEntitlement(entitlement, { when = null } = {}) {
    return function planRequired(req, res, next) {
      if (!enforcement() || exempt(req.praxisAuth)) return next();
      if (when && !when(req)) return next();
      const access = req.praxisAccess ?? accessFor(req.praxisAuth.user?.id);
      if (!access) {
        res.set('Cache-Control', 'private, no-store');
        return res.status(503).json(PLAN_CHECK_UNAVAILABLE);
      }
      req.praxisAccess = access;
      const denied = decide(access, entitlement, String(req.method).toUpperCase());
      if (!denied) return next();
      res.set('Cache-Control', 'private, no-store');
      return res.status(402).json(denied);
    };
  }

  /**
   * 12.1: decisão do MCP para a conta dona do token (api/lib/mcp/auth.js, a cada chamada).
   * Devolve o corpo do 402 (ou PLAN_CHECK_UNAVAILABLE, que vira 503) ou null. Vale para token emitido antes de a conta
   * perder o plano.
   */
  function mcpDenial(user, body) {
    if (!enforcement() || !user || isOwner(user) || isDemo(user)) return null;
    const access = accessFor(user.id);
    if (!access) return PLAN_CHECK_UNAVAILABLE;
    for (const entitlement of mcpEntitlementsFor(body)) {
      const denied = decide(access, entitlement, 'POST');
      if (denied) return denied;
    }
    return null;
  }

  return { attach, requireEntitlement, mcpDenial, accessFor };
}
