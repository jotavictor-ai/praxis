/**
 * Rotas de cobrança (FROZEN LF2/3 seção 6, com a revisão do Argos 12.3, 12.11, 12.13 e 12.15).
 *
 * - Todas pedem sessão web, menos a conciliação (titular: sessão dele ou chave dos agentes). Demo: 403 demo_account.
 *   Titular nas compras: 409 internal_plan. Toda resposta: Cache-Control private, no-store.
 * - Nada aqui muda `plan`: o plano só muda pelo estado rebuscado do Asaas no webhook (ou pela troca agendada na data).
 * - O documento (CPF/CNPJ) só passa pelo pedido ao Asaas; nunca vai para banco nem log. Erro do Asaas vira código curto.
 */
import { createHash } from 'node:crypto';
import { Router } from 'express';
import { createAsaasClient, AsaasError, reaisFromCents } from '../lib/billing/asaasClient.js';
import { billingConfig, planEnforcementEnabled } from '../lib/billing/config.js';
import { isValidDocument, onlyDigits } from '../lib/billing/documents.js';
import { dateInFortaleza, isYmd, todayInFortaleza } from '../lib/billing/dates.js';
import { REFUND_STATUSES } from '../lib/billing/webhook.js';
import { resolveAccess } from '../lib/entitlements.js';
import { PLAN_CATALOG, PRICES_CONFIRMED, PURCHASABLE_PLANS, planName, planRank, priceFor } from '../lib/plans.js';
import { createKeyedRateLimiter } from '../lib/keyedLimiter.js';

const CYCLES = Object.freeze({ monthly: 'MONTHLY', yearly: 'YEARLY' });
const BILLING_TYPES = new Set(['PIX', 'BOLETO', 'CREDIT_CARD', 'UNDEFINED']);
const SHOWN_PLANS = ['free', 'pro', 'business'];
const PAID = new Set(PURCHASABLE_PLANS);
const CONFIRMED_STATUSES = new Set(['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH']);
const OPEN_PAYMENT = new Set(['PENDING', 'OVERDUE']);
const HOUR_MS = 60 * 60 * 1000;
const SUBSCRIPTION_CACHE_MS = 60 * 1000;

const isOwner = (user) => user?.legacy_owner === true || Number(user?.legacy_owner) === 1;
const isDemo = (user) => user?.is_demo === true || Number(user?.is_demo) === 1;
export const accountRef = (userId) => (userId ? createHash('sha256').update(String(userId)).digest('hex').slice(0, 12) : null);

function fail(res, status, code, error) {
  return res.status(status).json({ error, code });
}

/** Erro do Asaas para a pessoa: 502 (fora do ar) ou 400 (recusado). Nunca ecoa o texto do Asaas. */
function asaasFailure(res, err, log, op) {
  const code = err instanceof AsaasError ? err.code : 'asaas_erro';
  log.warn(`[billing] ${op} falhou: ${code}`);
  if (err instanceof AsaasError && (err.kind === 'client' || err.kind === 'not_found' || err.kind === 'invalid_id')) {
    return fail(res, 400, 'billing_rejected', 'A cobrança recusou os dados. Confira e tente de novo.');
  }
  return fail(res, 502, 'billing_unavailable', 'A cobrança está fora do ar agora. Tente de novo em instantes.');
}

/** plan/cycle só os do contrato, comparação exata (12.3). */
function validPlan(plan, { allowFree = false } = {}) {
  return typeof plan === 'string' && (PAID.has(plan) || (allowFree && plan === 'free'));
}
const validCycle = (cycle) => typeof cycle === 'string' && Object.hasOwn(CYCLES, cycle);

/**
 * @param {object} options
 * @param {import('better-sqlite3').Database} options.controlDb
 * @param {typeof fetch} [options.fetch] injetável (testes: Asaas falso)
 * @param {() => object} [options.config] billingConfig lido a cada pedido
 */
export function createBillingRouter({
  controlDb,
  fetch: fetchImpl = globalThis.fetch,
  config = () => billingConfig(),
  enforcement = () => planEnforcementEnabled(),
  now = () => Date.now(),
  log = console,
  asaas = null,
  checkoutLimit = 5,
} = {}) {
  const router = Router();
  const client = asaas ?? createAsaasClient({ fetch: fetchImpl, config });
  const limiter = createKeyedRateLimiter({ windowMs: HOUR_MS, max: checkoutLimit, now });
  const inFlight = new Set();
  const findAccount = controlDb.prepare('SELECT * FROM praxis_users WHERE id = ?');

  const accessOf = (row) => resolveAccess(row, { now: now(), enforcement: enforcement(), graceDays: config().graceDays });

  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });

  /** Sessão web de conta comum ou titular; devolve a linha da conta ou responde o erro. */
  function sessionAccount(req, res) {
    const auth = req.praxisAuth;
    if (!auth?.user) { fail(res, 401, 'auth_required', 'Entre na sua conta.'); return null; }
    if (isDemo(auth.user)) { fail(res, 403, 'demo_account', 'A conta de demonstração não tem assinatura.'); return null; }
    if (auth.type !== 'session' || !auth.user.id) { fail(res, 403, 'needs_session', 'Assinatura só pela sua conta na Praxis.'); return null; }
    const row = findAccount.get(auth.user.id);
    if (!row) { fail(res, 401, 'auth_required', 'Entre na sua conta.'); return null; }
    if (isDemo(row)) { fail(res, 403, 'demo_account', 'A conta de demonstração não tem assinatura.'); return null; }
    return row;
  }

  /** Compra (checkout, troca, cancelamento): titular 409 e cobrança desligada 503 antes de qualquer validação. */
  function purchaseAccount(req, res) {
    const row = sessionAccount(req, res);
    if (!row) return null;
    if (isOwner(row)) { fail(res, 409, 'internal_plan', 'A conta principal não usa assinatura.'); return null; }
    if (!config().enabled) { fail(res, 503, 'billing_disabled', 'Os planos pagos abrem em breve.'); return null; }
    return row;
  }

  /** Primeira cobrança em aberto da assinatura (a mais antiga), ou null. */
  async function openPayment(subscriptionId) {
    const list = await client.listSubscriptionPayments(subscriptionId);
    const open = (Array.isArray(list?.data) ? list.data : [])
      .filter((p) => OPEN_PAYMENT.has(p?.status))
      .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));
    return open[0] ?? null;
  }

  async function safeOpenPayment(subscriptionId, op) {
    try {
      return await openPayment(subscriptionId);
    } catch (err) {
      log.warn(`[billing] ${op} falhou: ${err instanceof AsaasError ? err.code : 'asaas_erro'}`);
      return null;
    }
  }

  // A234-3: a leitura da fatura em aberto no GET /subscription fica 60 s por conta (a promessa, então pedidos
  // simultâneos viram uma leitura). A chave inclui a assinatura e o estado gravado: quando o webhook ou uma compra muda a
  // conta, a próxima leitura é nova. Falha também fica o minuto, para não gastar o limite da conta no Asaas.
  const subscriptionCache = new Map();
  function cachedOpenPayment(row) {
    const at = now();
    const key = [row.asaas_subscription_id, row.paid_until, row.plan, row.plan_status, row.pending_plan,
      row.pending_plan_cycle, row.billing_cycle].join('|');
    const hit = subscriptionCache.get(row.id);
    if (hit && hit.key === key && at - hit.at < SUBSCRIPTION_CACHE_MS) return hit.promise;
    if (subscriptionCache.size >= 1000) {
      for (const [id, entry] of subscriptionCache) if (at - entry.at >= SUBSCRIPTION_CACHE_MS) subscriptionCache.delete(id);
      if (subscriptionCache.size >= 1000) subscriptionCache.clear();
    }
    const promise = safeOpenPayment(row.asaas_subscription_id, 'assinatura');
    subscriptionCache.set(row.id, { key, at, promise });
    return promise;
  }

  // 6.1
  router.get('/plans', (req, res) => {
    if (!sessionAccount(req, res)) return undefined;
    const cfg = config();
    // Preço visível: confirmado no catálogo (João, 15/12/2026) ou pela chave antiga. Não abre compra:
    // checkout, troca e cancelamento seguem com 503 enquanto a cobrança estiver desligada.
    const visible = PRICES_CONFIRMED || Boolean(cfg.pricesConfirmed);
    return res.json({
      plans: SHOWN_PLANS.map((id) => {
        const plan = PLAN_CATALOG[id];
        return {
          id,
          name: plan.name,
          tagline: plan.tagline,
          entitlements: [...plan.entitlements],
          highlights: [...plan.highlights],
          prices: visible ? { monthly_cents: plan.prices.monthly_cents, yearly_cents: plan.prices.yearly_cents } : null,
        };
      }),
      prices_visible: visible,
      billing_enabled: Boolean(cfg.enabled),
    });
  });

  // 6.2
  router.get('/subscription', async (req, res) => {
    const row = sessionAccount(req, res);
    if (!row) return undefined;
    const cfg = config();
    const owner = isOwner(row);
    let nextDue = null;
    let invoiceUrl = null;
    if (!owner && cfg.enabled && row.asaas_subscription_id) {
      const payment = await cachedOpenPayment(row);
      nextDue = typeof payment?.dueDate === 'string' ? payment.dueDate : null;
      invoiceUrl = typeof payment?.invoiceUrl === 'string' ? payment.invoiceUrl : null;
    } else if (!owner) {
      nextDue = controlDb.prepare(`SELECT due_date FROM praxis_billing_events WHERE user_id = ? AND due_date IS NOT NULL
        ORDER BY received_at DESC LIMIT 1`).pluck().get(row.id) ?? null;
    }
    const hasSubscription = !owner && cfg.enabled && Boolean(row.asaas_subscription_id);
    return res.json({
      access: accessOf(row),
      billing_enabled: Boolean(cfg.enabled),
      cycle: owner ? null : (row.billing_cycle ?? null),
      next_due_date: nextDue,
      invoice_url: invoiceUrl,
      can_cancel: hasSubscription,
      can_change: hasSubscription && PAID.has(row.plan),
    });
  });

  // 6.3
  router.post('/checkout', async (req, res) => {
    const row = purchaseAccount(req, res);
    if (!row) return undefined;
    const { plan, cycle, cpf_cnpj: document } = req.body ?? {};
    const billingType = req.body?.billing_type ?? 'PIX';
    if (!validPlan(plan) || !validCycle(cycle)) return fail(res, 400, 'invalid_plan', 'Escolha Pro ou Business, mensal ou anual.');
    if (typeof billingType !== 'string' || !BILLING_TYPES.has(billingType)) {
      return fail(res, 400, 'invalid_billing_type', 'Forma de pagamento inválida.');
    }
    if (!isValidDocument(document)) return fail(res, 400, 'invalid_document', 'CPF ou CNPJ inválido.');

    if (row.asaas_subscription_id) {
      if (row.pending_plan && !(PAID.has(row.plan) && accessOf(row).reason === 'paid')) {
        const payment = await safeOpenPayment(row.asaas_subscription_id, 'checkout aguardando');
        return res.status(409).json({
          error: 'Sua assinatura está aguardando o pagamento.',
          code: 'awaiting_payment',
          invoice_url: typeof payment?.invoiceUrl === 'string' ? payment.invoiceUrl : null,
        });
      }
      return fail(res, 409, 'already_subscribed', 'Você já tem uma assinatura. Use a troca de plano.');
    }
    if (inFlight.has(row.id)) return fail(res, 409, 'checkout_in_progress', 'Já estamos criando sua assinatura.');
    const verdict = limiter.consume(row.id);
    if (!verdict.allowed) {
      res.set('Retry-After', String(verdict.retryAfterSeconds));
      return fail(res, 429, 'rate_limited', 'Muitas tentativas. Tente de novo mais tarde.');
    }

    inFlight.add(row.id);
    try {
      let customerId = row.asaas_customer_id;
      if (!customerId) {
        try {
          const customer = await client.createCustomer({
            name: row.display_name || row.username,
            cpfCnpj: onlyDigits(document),
            externalReference: row.id,
          });
          customerId = customer?.id;
          if (typeof customerId !== 'string' || !customerId) throw new AsaasError('server', 200);
        } catch (err) {
          return asaasFailure(res, err, log, 'cliente');
        }
        // Na hora: a próxima tentativa reaproveita o cliente.
        controlDb.prepare('UPDATE praxis_users SET asaas_customer_id = ? WHERE id = ?').run(customerId, row.id);
      }

      const lockedPrice = Number.isInteger(row.price_cents) && row.price_cents > 0 && row.plan === plan && row.billing_cycle === cycle
        ? row.price_cents : null;
      const valueCents = lockedPrice ?? priceFor(plan, cycle);
      // 12.11: reativar não cobra de novo um período já pago.
      const today = todayInFortaleza(now());
      const paidUntilMs = row.paid_until ? Date.parse(row.paid_until) : NaN;
      const paidDay = Number.isFinite(paidUntilMs) ? dateInFortaleza(paidUntilMs) : null;
      const nextDueDate = paidDay && paidDay > today ? paidDay : today;

      let subscription;
      try {
        subscription = await client.createSubscription({
          customer: customerId,
          billingType,
          cycle: CYCLES[cycle],
          value: reaisFromCents(valueCents),
          nextDueDate,
          description: `Praxis ${planName(plan)}`,
          externalReference: row.id,
        });
        if (typeof subscription?.id !== 'string' || !subscription.id) throw new AsaasError('server', 200);
      } catch (err) {
        return asaasFailure(res, err, log, 'assinatura');
      }
      controlDb.prepare(`UPDATE praxis_users SET asaas_subscription_id = ?, pending_plan = ?, pending_plan_cycle = ?
        WHERE id = ?`).run(subscription.id, plan, cycle, row.id);

      const payment = await safeOpenPayment(subscription.id, 'fatura');
      return res.json({
        invoice_url: typeof payment?.invoiceUrl === 'string' ? payment.invoiceUrl : null,
        subscription_status: 'awaiting_payment',
      });
    } finally {
      inFlight.delete(row.id);
    }
  });

  async function cancelSubscription(row, res) {
    if (!row.asaas_subscription_id) return fail(res, 409, 'no_subscription', 'Você não tem assinatura ativa.');
    try {
      await client.deleteSubscription(row.asaas_subscription_id);
    } catch (err) {
      // 404: já não existe no Asaas (apagada no painel) = cancelada.
      if (!(err instanceof AsaasError && err.kind === 'not_found')) return asaasFailure(res, err, log, 'cancelamento');
    }
    controlDb.prepare(`UPDATE praxis_users SET plan_status = 'canceled', asaas_subscription_id = NULL, pending_plan = NULL,
      pending_plan_cycle = NULL, plan_changed_at = ? WHERE id = ?`).run(new Date(now()).toISOString(), row.id);
    return res.json({ access: accessOf(findAccount.get(row.id)) });
  }

  // 6.4
  router.post('/change', async (req, res) => {
    const row = purchaseAccount(req, res);
    if (!row) return undefined;
    const { plan, cycle } = req.body ?? {};
    if (!validPlan(plan, { allowFree: true }) || (plan !== 'free' && !validCycle(cycle))
      || (plan === 'free' && cycle !== undefined && !validCycle(cycle))) {
      return fail(res, 400, 'invalid_plan', 'Escolha Free, Pro ou Business, mensal ou anual.');
    }
    if (plan === 'free') return cancelSubscription(row, res);
    if (!row.asaas_subscription_id) return fail(res, 409, 'no_subscription', 'Você não tem assinatura ativa.');

    const currentPlan = PAID.has(row.plan) ? row.plan : 'free';
    const currentCycle = row.billing_cycle === 'yearly' ? 'yearly' : 'monthly';
    if (plan === currentPlan && cycle === currentCycle && !row.pending_plan) {
      return fail(res, 409, 'same_plan', 'Este já é o seu plano.');
    }
    const upgrade = planRank(plan) > planRank(currentPlan)
      || (planRank(plan) === planRank(currentPlan) && cycle === 'yearly' && currentCycle === 'monthly');
    try {
      await client.updateSubscription(row.asaas_subscription_id, {
        value: reaisFromCents(priceFor(plan, cycle)),
        cycle: CYCLES[cycle],
        // 12.13: na descida, a fatura do período corrente não baixa.
        updatePendingPayments: upgrade,
      });
    } catch (err) {
      return asaasFailure(res, err, log, 'troca');
    }
    controlDb.prepare('UPDATE praxis_users SET pending_plan = ?, pending_plan_cycle = ?, plan_changed_at = ? WHERE id = ?')
      .run(plan, cycle, new Date(now()).toISOString(), row.id);
    return res.json({ access: accessOf(findAccount.get(row.id)), scheduled: upgrade ? 'now_after_payment' : 'at_period_end' });
  });

  // 6.5
  router.post('/cancel', async (req, res) => {
    const row = purchaseAccount(req, res);
    if (!row) return undefined;
    return cancelSubscription(row, res);
  });

  // 6.7
  router.get('/reconciliation', (req, res) => {
    const auth = req.praxisAuth;
    const owner = auth?.type === 'api_key' || (auth?.type === 'session' && isOwner(auth.user));
    if (!owner) return fail(res, 403, 'owner_only', 'Só a conta principal confere a cobrança.');
    const today = todayInFortaleza(now());
    const from = req.query.from ?? dateInFortaleza(now() - 30 * 24 * HOUR_MS);
    const to = req.query.to ?? today;
    if (!isYmd(from) || !isYmd(to) || from > to) return fail(res, 400, 'invalid_range', 'Use from e to no formato AAAA-MM-DD.');
    const rows = controlDb.prepare(`SELECT event_id, event_type, payment_id, subscription_id, user_id, value_cents, status,
      received_at, payment_status FROM praxis_billing_events WHERE substr(received_at, 1, 10) BETWEEN ? AND ?
      ORDER BY received_at, event_id`).all(from, to);
    const confirmed = new Map();
    const refunded = new Map();
    for (const row of rows) {
      if (row.status !== 'processed' || !row.payment_id) continue;
      // Em ordem: confirmado de novo depois do estorno (chargeback revertido) volta a valer como recebido (A234-1).
      if (CONFIRMED_STATUSES.has(row.payment_status)) { confirmed.set(row.payment_id, row.value_cents ?? 0); refunded.delete(row.payment_id); }
      if (REFUND_STATUSES.has(row.payment_status)) refunded.set(row.payment_id, row.value_cents ?? 0);
    }
    const sum = (map) => [...map.values()].reduce((total, value) => total + value, 0);
    return res.json({
      events: rows.map((row) => ({
        event_id: row.event_id,
        event_type: row.event_type,
        payment_id: row.payment_id,
        subscription_id: row.subscription_id,
        account_ref: accountRef(row.user_id),
        value_cents: row.value_cents,
        status: row.status,
        received_at: row.received_at,
      })),
      totals: { confirmed_cents: sum(confirmed), refunded_cents: sum(refunded), count: rows.length },
    });
  });

  return router;
}
