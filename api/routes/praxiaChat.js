/**
 * POST /api/praxia/chat (FROZEN F5 seção 2, com a revisão do Argos na seção 8).
 *
 * Sessão web ou chave dos agentes (escopo legado). `Cache-Control: private, no-store`. Nenhum texto da conversa
 * fica guardado no servidor: a tela manda o histórico curto a cada pedido.
 * - `confirm` (lido só deste campo, 8.6): não chama modelo; chave dos agentes → 403 needs_session (8.1).
 * - Rota local: responde dos serviços, sem modelo e sem gastar franquia.
 * - Conversa e planejamento com o modelo: ver `chatWithModel` (unidade 4).
 */
import { routeMessage } from '../lib/praxiaRouter.js';
import { answerLocal } from '../lib/praxiaLocal.js';
import { usageSnapshot } from './praxiaUsage.js';

export const CHAT_LIMITS = Object.freeze({ message: 1000, historyItems: 8, historyText: 2000, actionId: 128 });

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** Valida o corpo do pedido. Devolve { message, history, confirm } ou null (400 invalid_message). */
export function parseChatBody(body) {
  if (!isPlainObject(body)) return null;
  let confirm = null;
  if (body.confirm !== undefined) {
    const c = body.confirm;
    if (!isPlainObject(c)) return null;
    if (typeof c.action_id !== 'string' || !c.action_id || c.action_id.length > CHAT_LIMITS.actionId) return null;
    if (c.decision !== 'confirm' && c.decision !== 'cancel') return null;
    confirm = { action_id: c.action_id, decision: c.decision };
  }
  let message = null;
  if (body.message !== undefined || !confirm) {
    if (typeof body.message !== 'string') return null;
    message = body.message.trim();
    if (!message || message.length > CHAT_LIMITS.message) return null;
  }
  let history = [];
  if (body.history !== undefined) {
    if (!Array.isArray(body.history) || body.history.length > CHAT_LIMITS.historyItems) return null;
    for (const item of body.history) {
      if (!isPlainObject(item)) return null;
      if (item.role !== 'user' && item.role !== 'assistant') return null;
      if (typeof item.text !== 'string' || item.text.length > CHAT_LIMITS.historyText) return null;
    }
    history = body.history.map((item) => ({ role: item.role, text: item.text }));
  }
  return { message, history, confirm };
}

const CONFIRM_REPLIES = Object.freeze({
  done: 'Pronto, feito.',
  canceled: 'Cancelado. Nada foi mudado.',
  blocked: 'Não deu para fazer isso agora. Nada foi mudado.',
  failed: 'Não consegui fazer isso agora. Nada foi mudado.',
});

/**
 * @param {import('express').Express} app
 * @param {object} deps
 * @param {object} deps.actions createPraxiaActions(...)
 * @param {object} deps.services serviços reais
 * @param {object} deps.insights serviço de insights (rota local)
 * @param {() => string} deps.getLocalDateString
 * @param {string} [deps.geminiApiKey]
 * @param {(ctx: object) => Promise<object>} [deps.chatWithModel] conversa com o modelo (unidade 4)
 */
export function registerPraxiaChatRoutes(app, {
  actions,
  services,
  insights,
  getLocalDateString,
  geminiApiKey = '',
  chatWithModel = null,
  now = () => Date.now(),
}) {
  const usage = (req) => usageSnapshot(app, req, now());

  app.post('/api/praxia/chat', async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const parsed = parseChatBody(req.body);
    if (!parsed) return res.status(400).json({ error: 'Mensagem inválida.', code: 'invalid_message' });

    if (parsed.confirm) {
      if (req.praxisAuth?.type !== 'session') {
        return res.status(403).json({ error: 'Confirme no app, com a sua sessão aberta.', code: 'needs_session' });
      }
      const action = await actions.confirm(req, parsed.confirm);
      if (!action) return res.status(404).json({ error: 'Essa ação expirou ou já foi usada. Peça de novo.', code: 'action_not_found' });
      return res.json({ reply: CONFIRM_REPLIES[action.status] ?? '', route: 'confirm', actions: [action], usage: usage(req) });
    }

    const routed = routeMessage(parsed.message);
    if (routed.route === 'local') {
      try {
        const { reply, facts } = await answerLocal(routed.intent, { services, insights, today: getLocalDateString() });
        return res.json({ reply, route: 'local', actions: [], usage: usage(req), facts });
      } catch (err) {
        console.warn(`[praxia] resposta local falhou (${routed.intent}): ${err?.message ?? 'erro'}`);
        return res.status(500).json({ error: 'Não consegui montar a resposta agora.', code: 'local_failed' });
      }
    }

    if (!geminiApiKey || typeof chatWithModel !== 'function') {
      return res.status(503).json({ error: 'A praxIA está sem acesso ao modelo agora.', code: 'ai_unavailable' });
    }
    return chatWithModel({ req, res, parsed, routed, usage });
  });
}
