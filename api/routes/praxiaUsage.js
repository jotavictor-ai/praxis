/**
 * Franquia e medidor da PraxIA (FROZEN Fase 5, seção 3, com 8.5 e 8.11).
 * - GET /api/praxia/usage: a própria conta (sessão web ou chave dos agentes, que é o titular).
 * - GET /api/praxia/usage/owners?from&to: só o titular (sessão dele ou chave dos agentes); por conta com
 *   account_ref = o mesmo hash curto da conciliação da Fase 3, chamadas, tokens e custo por dia e modelo.
 *   Sem nome, e-mail, id em claro ou texto.
 * Toda resposta: Cache-Control private, no-store.
 */
import { aiUsageFor, dailyLimitFor, ownerRefOf, usageDay, usageResetsAt } from '../lib/aiUsage.js';
import { accountRef } from './billing.js';

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RANGE_DAYS = 366;

const isYmd = (value) => typeof value === 'string' && YMD.test(value) && new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value;
const isOwnerAuth = (auth) => auth?.type === 'api_key' || (auth?.type === 'session' && auth.user?.legacy_owner === true);

/** Resumo do dia para a tela (também usado pela conversa). limit_today null = titular, sem teto de plano. */
export function usageSnapshot(app, req, now = Date.now()) {
  const usage = aiUsageFor(app);
  const ownerRef = ownerRefOf(req);
  const { limit, kind } = dailyLimitFor(req);
  return {
    used_today: usage.usedToday(ownerRef),
    limit_today: kind === 'owner' ? null : limit,
    resets_at: usageResetsAt(now),
  };
}

export function registerPraxiaUsageRoutes(app, { now = () => Date.now() } = {}) {
  app.get('/api/praxia/usage', (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const usage = aiUsageFor(app);
    res.json({ ...usageSnapshot(app, req, now()), by_route: usage.byRoute(ownerRefOf(req)) });
  });

  app.get('/api/praxia/usage/owners', (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    if (!isOwnerAuth(req.praxisAuth)) {
      return res.status(403).json({ error: 'Só a conta principal vê o uso de todas as contas.', code: 'owner_only' });
    }
    const to = req.query.to === undefined ? usageDay(now()) : req.query.to;
    const from = req.query.from === undefined ? new Date(Date.parse(`${to}T12:00:00Z`) - 29 * DAY_MS).toISOString().slice(0, 10) : req.query.from;
    if (!isYmd(from) || !isYmd(to) || from > to
      || (Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY_MS >= MAX_RANGE_DAYS) {
      return res.status(400).json({ error: 'Período inválido. Use from e to no formato AAAA-MM-DD, até 366 dias.', code: 'invalid_range' });
    }
    const rows = aiUsageFor(app).ownersReport({ from, to }).map((row) => ({
      account_ref: accountRef(row.owner_ref),
      day: row.day,
      model: row.model,
      calls: row.calls,
      input_tokens: row.input_tokens,
      output_tokens: row.output_tokens,
      est_cost_micros: row.est_cost_micros,
    }));
    return res.json({ from, to, rows });
  });
}
