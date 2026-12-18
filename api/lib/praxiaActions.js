/**
 * Política de ações da praxIA (FROZEN F5 2.2, com 8.1, 8.2, 8.4, 8.6 e 8.7 do Argos).
 *
 * - As mesmas ferramentas e esquemas do MCP (catálogo canônico), sempre no escopo de dados de quem pediu.
 * - Leitura executa. Criação de item da própria pessoa (tarefa, captura, compra, hábito de hoje) executa direto só
 *   quando a mensagem atual tem intenção de registro e no máximo 3 por pedido (8.7); o resto das escritas vira
 *   pendência que só a sessão web da pessoa confirma.
 * - Chave dos agentes nunca recebe pendência: o que seria `pending` volta `blocked` ("Confirme no app"), sem action_id (8.1).
 * - Cartão (label, summary, link) montado aqui, só com a ferramenta, os argumentos validados e o dado atual do banco.
 *   Texto do modelo nunca entra no cartão (8.2). Link sempre caminho interno.
 * - Confirmar: a pendência sai do mapa de forma síncrona, antes de qualquer await; depois reconfere sessão viva, conta
 *   existente e fora de exclusão, termos aceitos e direito do plano. Falhou → `blocked`, nada escrito (8.4).
 * - O que volta ao modelo é só o status e o resumo, nunca o action_id (8.6). Não existe ferramenta de confirmar.
 */
import { createHash, randomBytes } from 'node:crypto';
import { buildTools } from './mcp/tools/index.js';
import { FORBIDDEN_ACTION_LINKS } from './mcp/errors.js';
import { MCP_TOOL_ENTITLEMENTS } from './planGate.js';
import { termsStatus } from './legal.js';

export const PENDING_TTL_MS = 10 * 60 * 1000;
export const PENDING_MAX_TOTAL = 200;
export const PENDING_MAX_PER_OWNER = 20;
export const DIRECT_WRITES_PER_REQUEST = 3;
export const AGENT_KEY_SESSION = 'agent-key';

/** Criação de item da própria pessoa: pode executar direto (com intenção de registro). */
const DIRECT_CREATE_TOOLS = new Set(['praxis.tasks.create', 'praxis.captures.add_text', 'praxis.purchases.add', 'praxis.habits.log']);

const TOOL_LINKS = Object.freeze({
  'praxis.tasks.create': '/tarefas',
  'praxis.tasks.update': '/tarefas',
  'praxis.tasks.set_status': '/tarefas',
  'praxis.tasks.archive': '/tarefas',
  'praxis.habits.create': '/habitos',
  'praxis.habits.log': '/habitos',
  'praxis.focus.log': '/foco',
  'praxis.goals.create': '/metas',
  'praxis.goals.update': '/metas',
  'praxis.ideas.add': '/ideias',
  'praxis.captures.add_text': '/capturas',
  'praxis.purchases.add': '/compras',
  'praxis.purchases.mark_bought': '/compras',
  'praxis.finance.transactions.create': '/financas',
  'praxis.content.create': '/conteudo',
  'praxis.content.move': '/conteudo',
  'praxis.business.events.create': '/negocios',
});

/** Caminho interno do app: começa com uma barra só, sem barra invertida, espaço ou esquema. */
export function isInternalLink(link) {
  return typeof link === 'string' && /^\/(?![/\\])[A-Za-z0-9\-._~/?=&%#]*$/.test(link);
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * Mapa de pendências em memória. Reinício perde as pendentes (aceito no FROZEN).
 * Teto de 200 por processo e 20 por conta: a conta cheia expulsa a própria mais antiga; o processo cheio recusa em vez
 * de expulsar a pendência de outra conta.
 */
export function createPendingActions({
  now = () => Date.now(),
  ttlMs = PENDING_TTL_MS,
  maxTotal = PENDING_MAX_TOTAL,
  maxPerOwner = PENDING_MAX_PER_OWNER,
} = {}) {
  const byKey = new Map(); // chave (hash) → entrada, em ordem de criação
  const byId = new Map(); // action_id → chave

  function drop(key) {
    const entry = byKey.get(key);
    if (!entry) return;
    byKey.delete(key);
    byId.delete(entry.action_id);
  }

  function sweep() {
    const t = now();
    for (const [key, entry] of byKey) if (entry.expiresMs <= t) drop(key);
  }

  function sizeFor(owner) {
    let n = 0;
    for (const entry of byKey.values()) if (entry.owner === owner) n += 1;
    return n;
  }

  function propose({ owner, sessionKey, tool, args, card }) {
    sweep();
    const key = createHash('sha256').update(canonical([owner, sessionKey, tool, args])).digest('hex');
    const expiresMs = now() + ttlMs;
    const existing = byKey.get(key);
    if (existing) {
      existing.expiresMs = expiresMs;
      existing.expires_at = new Date(expiresMs).toISOString();
      existing.card = card;
      return existing;
    }
    if (sizeFor(owner) >= maxPerOwner) {
      for (const [k, entry] of byKey) {
        if (entry.owner === owner) { drop(k); break; }
      }
    }
    if (byKey.size >= maxTotal) return null;
    const entry = {
      action_id: randomBytes(16).toString('hex'),
      owner,
      sessionKey,
      tool,
      args,
      card,
      expiresMs,
      expires_at: new Date(expiresMs).toISOString(),
    };
    byKey.set(key, entry);
    byId.set(entry.action_id, key);
    return entry;
  }

  /** Retirada síncrona (8.4): quem chega primeiro leva; outra conta ou sessão não mexe na pendência. */
  function take(actionId, { owner, sessionKey }) {
    if (typeof actionId !== 'string') return null;
    const key = byId.get(actionId);
    if (!key) return null;
    const entry = byKey.get(key);
    if (!entry || entry.owner !== owner || entry.sessionKey !== sessionKey) return null;
    drop(key);
    if (entry.expiresMs <= now()) return null;
    return entry;
  }

  return { propose, take, size: () => byKey.size, sizeFor };
}

const short = (text, max = 80) => {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
};
const quote = (text, max) => `“${short(text, max)}”`;
const dayMonth = (ymd) => (typeof ymd === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}` : '');

function findHabit(nodes, id) {
  for (const node of Array.isArray(nodes) ? nodes : []) {
    if (node?.id === id) return node;
    const child = findHabit(node?.children, id);
    if (child) return child;
  }
  return null;
}

const STATUS_CARDS = Object.freeze({
  completed: ['Concluir tarefa', 'Concluir a tarefa'],
  pending: ['Reabrir tarefa', 'Reabrir a tarefa'],
  in_progress: ['Começar tarefa', 'Começar a tarefa'],
  not_today: ['Adiar tarefa', 'Adiar para amanhã a tarefa'],
});
const EVENT_KINDS = Object.freeze({ nota: 'nota', entrega: 'entrega', decisao: 'decisão' });

/**
 * Cartão do servidor: { label, summary, done, link } ou null quando o alvo não existe.
 * `done` é o resumo de quando a criação executa direto.
 */
async function buildCard(name, args, { services, today }) {
  const link = TOOL_LINKS[name];
  switch (name) {
    case 'praxis.tasks.create': {
      const date = args.date ?? today;
      const when = args.date && args.date !== today ? ` para ${dayMonth(args.date)}` : '';
      return { label: 'Criar tarefa', summary: `Criar a tarefa ${quote(args.title)}${when}.`, done: `Tarefa criada: ${quote(args.title)} (${dayMonth(date)}).`, link };
    }
    case 'praxis.tasks.set_status': {
      const found = await services.tasks.get(args.id);
      if (!found || found.status !== 200 || !found.body?.title) return null;
      const [label, verb] = STATUS_CARDS[args.status];
      const summary = `${verb} ${quote(found.body.title)}.`;
      return { label, summary, done: summary, link };
    }
    case 'praxis.habits.log': {
      const listed = await services.habits.list({ status: 'all' });
      const habit = findHabit(listed?.body, args.habit_id);
      if (!habit?.title) return null;
      const outcome = args.outcome === 'done' ? 'feito' : 'não rolou';
      const summary = `Marcar ${quote(habit.title)} como ${outcome} em ${dayMonth(args.date)}.`;
      const done = args.date === today ? `${quote(habit.title)} marcado como ${outcome} hoje.` : summary;
      return { label: 'Marcar hábito', summary, done, link };
    }
    case 'praxis.captures.add_text':
      return { label: 'Guardar captura', summary: `Guardar a captura ${quote(args.text, 60)}.`, done: `Captura guardada: ${quote(args.text, 60)}.`, link };
    case 'praxis.purchases.add':
      return { label: 'Lista de compras', summary: `Pôr ${quote(args.title)} na lista de compras.`, done: `${quote(args.title)} entrou na lista de compras.`, link };
    case 'praxis.business.events.create': {
      const found = args.entity_type === 'client'
        ? (await services.business.getClient(args.entity_id))?.client
        : (await services.business.getDeal(args.entity_id))?.deal;
      const target = found?.name ?? found?.title;
      if (!target) return null;
      const summary = `Registrar ${EVENT_KINDS[args.kind]} em ${quote(target)}: ${quote(args.summary, 120)}.`;
      return { label: 'Registrar em negócios', summary, done: summary, link };
    }
    default:
      return { label: 'Ação', summary: 'Ação sem resumo conhecido.', done: 'Feito.', link: null };
  }
}

const ownerKeyOf = (req) => req.praxisOwner ?? null;
export function sessionKeyOf(req) {
  if (req?.praxisAuth?.type === 'session') return `s:${req.praxisAuth.session_id}`;
  return AGENT_KEY_SESSION;
}
const isOwnerAuth = (req) => req?.praxisAuth?.type === 'api_key' || req?.praxisAuth?.user?.legacy_owner === true;

function card(status, tool, fields = {}) {
  const out = { status, tool, label: fields.label ?? 'Ação', summary: fields.summary ?? '' };
  if (fields.link && isInternalLink(fields.link)) out.link = fields.link;
  if (status === 'pending' && fields.action_id) {
    out.action_id = fields.action_id;
    out.expires_at = fields.expires_at;
  }
  if (fields.reason) out.reason = fields.reason;
  return out;
}

/**
 * @param {object} deps
 * @param {import('better-sqlite3').Database} deps.controlDb banco de controle (sessões e contas)
 * @param {object} deps.tenant runAs por conta
 * @param {object} deps.services serviços reais (os mesmos do MCP)
 * @param {object} [deps.planGate] accessFor(userId) para reconferir o plano no confirm
 * @param {object} [deps.accountActivity] isDeleting(userId)
 * @param {() => string} deps.getLocalDateString data de hoje em Fortaleza
 * @param {object} deps.pending createPendingActions()
 */
export function createPraxiaActions({
  controlDb,
  tenant,
  services,
  planGate = null,
  accountActivity = null,
  getLocalDateString,
  pending,
  now = () => Date.now(),
  tools = buildTools(),
  log = console,
}) {
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  const sessionAlive = controlDb.prepare("SELECT 1 FROM praxis_sessions WHERE id = ? AND user_id = ? AND datetime(expires_at) > datetime('now')");
  const accountRow = controlDb.prepare('SELECT * FROM praxis_users WHERE id = ?');

  /** Direito do plano: só existe com enforcement (o portão deixa req.praxisAccess) e fora do titular e da demo. */
  function planDenied(access, toolName, kind) {
    const entitlement = MCP_TOOL_ENTITLEMENTS[toolName];
    if (!access || !entitlement) return false;
    if (access.entitlements?.includes(entitlement)) return false;
    if (kind === 'read' && access.read_only?.includes(entitlement)) return false;
    return true;
  }

  /** Ferramentas que o modelo pode ver para esta pessoa (unidade 4): sem as de outro plano e sem as do titular. */
  function toolsFor(req) {
    return tools.filter((tool) => !(tool.ownerOnly && !isOwnerAuth(req)) && !planDenied(req.praxisAccess, tool.name, tool.kind));
  }

  async function execute(owner, tool, args) {
    const ctx = { services, now, auth: null };
    return tenant.runAs(owner, () => tool.handler(args, ctx));
  }

  /**
   * Decide e (quando a política manda) executa uma chamada de ferramenta pedida na conversa.
   * @returns {Promise<object>} ação com status; `result` só em leitura ou escrita direta (vai para o modelo cortado).
   */
  async function run(req, { name, args = {}, register = false, directCount = 0 } = {}) {
    const owner = ownerKeyOf(req);
    const forbidden = FORBIDDEN_ACTION_LINKS[name];
    if (forbidden) return card('blocked', name, { label: 'Só no app', summary: forbidden.label, link: forbidden.path, reason: forbidden.label });
    const tool = byName.get(name);
    if (!tool || !owner) return card('failed', String(name ?? ''), { label: 'Ação', summary: 'Essa ação não existe aqui.' });
    if (tool.ownerOnly && !isOwnerAuth(req)) {
      return card('blocked', name, { label: 'Só do titular', summary: 'Esta consulta é só da conta do titular.', reason: 'owner_only' });
    }
    if (planDenied(req.praxisAccess, name, tool.kind)) {
      return card('blocked', name, { label: 'Plano', summary: 'Isso faz parte de outro plano.', link: '/assinatura', reason: 'plan_required' });
    }
    const parsed = tool.inputSchema.safeParse(args ?? {});
    if (!parsed.success) return card('failed', name, { label: 'Ação', summary: 'Os dados dessa ação não vieram certos.', reason: 'invalid_input' });
    const valid = parsed.data;

    if (tool.kind === 'read') {
      try {
        const result = await execute(owner, tool, valid);
        return { ...card('done', name, { label: 'Consulta', summary: 'Consulta feita.' }), kind: 'read', result };
      } catch (err) {
        return { ...card('failed', name, { label: 'Consulta', summary: 'Não consegui ler esse dado agora.' }), kind: 'read' };
      }
    }

    const today = getLocalDateString();
    let built;
    try {
      built = await tenant.runAs(owner, () => buildCard(name, valid, { services, today }));
    } catch {
      built = null;
    }
    if (!built) return card('failed', name, { label: 'Ação', summary: 'Não achei esse item.', reason: 'not_found' });

    const direct = DIRECT_CREATE_TOOLS.has(name)
      && (name !== 'praxis.habits.log' || valid.date === today)
      && register === true
      && directCount < DIRECT_WRITES_PER_REQUEST;
    if (direct) {
      try {
        const result = await execute(owner, tool, valid);
        return { ...card('done', name, { label: built.label, summary: built.done, link: built.link }), kind: 'write', direct: true, result };
      } catch (err) {
        return { ...card('failed', name, { label: built.label, summary: 'Não consegui salvar agora.' }), kind: 'write' };
      }
    }

    if (req.praxisAuth?.type !== 'session') {
      return {
        ...card('blocked', name, {
          label: built.label,
          summary: built.summary,
          link: built.link,
          reason: 'Confirme no app: pela chave dos agentes esta ação não é confirmada.',
        }),
        kind: 'write',
      };
    }
    const entry = pending.propose({ owner, sessionKey: sessionKeyOf(req), tool: name, args: valid, card: built });
    if (!entry) return { ...card('failed', name, { label: built.label, summary: 'Muitas ações esperando agora. Tente de novo daqui a pouco.' }), kind: 'write' };
    return { ...card('pending', name, { ...built, action_id: entry.action_id, expires_at: entry.expires_at }), kind: 'write' };
  }

  /** Por que a confirmação não pode seguir agora (8.4), ou null. Lê o estado atual do banco. */
  function recheck(req, entry) {
    const auth = req.praxisAuth;
    const userId = auth?.user?.id;
    if (auth?.type !== 'session' || !userId) return 'needs_session';
    if (!sessionAlive.get(auth.session_id, userId)) return 'session_gone';
    const row = accountRow.get(userId);
    if (!row) return 'account_gone';
    if (accountActivity?.isDeleting?.(userId)) return 'account_deleting';
    if (termsStatus(row).needs_acceptance) return 'terms_required';
    if (req.praxisAccess && planGate?.accessFor) {
      const fresh = planGate.accessFor(userId);
      if (planDenied(fresh, entry.tool, 'write')) return 'plan_required';
    }
    return null;
  }

  /**
   * Confirma ou cancela. null = 404 action_not_found. A retirada é síncrona: nenhum await antes do `take`.
   */
  async function confirm(req, { action_id: actionId, decision }) {
    const entry = pending.take(actionId, { owner: ownerKeyOf(req), sessionKey: sessionKeyOf(req) });
    if (!entry) return null;
    const { label, summary, link } = entry.card;
    if (decision === 'cancel') return card('canceled', entry.tool, { label, summary, link });
    const problem = recheck(req, entry);
    if (problem) {
      const toPlan = problem === 'plan_required';
      return card('blocked', entry.tool, {
        label,
        summary,
        link: toPlan ? '/assinatura' : link,
        reason: toPlan ? 'Isso faz parte de outro plano.' : 'Não deu para confirmar agora. Entre de novo e peça outra vez.',
      });
    }
    const tool = byName.get(entry.tool);
    try {
      await execute(entry.owner, tool, entry.args);
      return card('done', entry.tool, { label, summary, link });
    } catch (err) {
      log.warn?.(`[praxia] confirmação falhou em ${entry.tool}: ${err?.code ?? 'erro'}`);
      return card('failed', entry.tool, { label, summary: 'Não consegui fazer isso agora. Nada foi mudado.', link });
    }
  }

  /** O que volta para o modelo (8.6): status e resumo, nunca action_id nem link de confirmação. */
  function forModel(action) {
    const out = { tool: action.tool, status: action.status, summary: action.summary };
    if (action.status === 'pending') out.note = 'A pessoa confirma no botão do app. Você não confirma.';
    if (action.status === 'blocked' && action.reason) out.reason = action.reason;
    if (action.result !== undefined) out.result = action.result;
    return out;
  }

  /** O que vai para a tela em actions[]: só escritas (leitura não vira cartão). */
  function forClient(action) {
    return card(action.status, action.tool, action);
  }

  return { run, confirm, forModel, forClient, toolsFor, sessionKeyOf };
}
