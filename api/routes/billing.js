/**
 * Rotas de cobrança (FROZEN LF2/3 seção 6 + Fase F Unidade 2).
 *
 * - Todas pedem sessão web, menos a conciliação (titular: sessão dele ou chave dos agentes). Demo: 403 demo_account.
 *   Titular nas compras: 409 internal_plan. Toda resposta: Cache-Control private, no-store.
 * - Nada aqui muda `plan`: o plano só muda pelo estado rebuscado do Asaas no webhook (ou pela troca agendada na data).
 * - O documento (CPF/CNPJ) só passa pelo pedido ao Asaas; nunca vai para banco nem log. Dados de cartão são recusados.
 * - Mensal vira assinatura (POST /subscriptions); anual é cobrança única à vista (POST /payments, sem parcelamento).
 */
import { createHash } from 'node:crypto';
import { Router } from 'express';
import { createAsaasClient, AsaasError, reaisFromCents, safeAsaasUrl } from '../lib/billing/asaasClient.js';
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
const DAY_MS = 24 * HOUR_MS;
const SUBSCRIPTION_CACHE_MS = 60 * 1000;
const PAYMENTS_CACHE_MS = 30 * 1000;
const MIN_PAYMENT_CENTS = 500; // Mínimo do Asaas (R$ 5,00)

const CARD_DATA_KEYS = [
  'creditCard', 'credit_card', 'creditCardHolderInfo', 'credit_card_holder_info',
  'creditCardToken', 'credit_card_token', 'card_number', 'cardNumber',
  'cvv', 'ccv', 'security_code', 'securityCode', 'expiryMonth', 'expiryYear', 'card_expiry',
];
const INSTALLMENT_KEYS = [
  'installmentCount', 'installment_count', 'installmentValue', 'installment_value',
  'installments', 'parcelas', 'totalValue', 'total_value',
];

const isOwner = (user) => user?.legacy_owner === true || Number(user?.legacy_owner) === 1;
const isDemo = (user) => user?.is_demo === true || Number(user?.is_demo) === 1;
const isFounder = (user) => user?.is_founder === true || Number(user?.is_founder) === 1;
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

function hasForbiddenKey(body, keys) {
  if (!body || typeof body !== 'object') return false;
  return keys.some((key) => body[key] !== undefined && body[key] !== null);
}

function readIdempotencyKey(req) {
  const raw = req.get?.('idempotency-key') ?? req.body?.idempotency_key ?? '';
  if (typeof raw !== 'string') return null;
  const clean = raw.trim();
  if (!clean || clean.length > 128 || /[\u0000-\u001F\u007F]/.test(clean)) return null;
  return clean;
}

/**
 * Diferença em centavos para subir de plano ou ir para o anual à vista.
 * Função pura: usa crédito proporcional ao período restante e respeita o mínimo de R$ 5,00 do Asaas.
 */
export function computeUpgradeDifferenceCents({
  currentPlan,
  currentCycle,
  targetPlan,
  targetCycle,
  paidUntilMs,
  nowMs,
  lockedPriceCents = null,
}) {
  const currentPrice = Number.isInteger(lockedPriceCents) && lockedPriceCents > 0
    ? lockedPriceCents
    : priceFor(currentPlan, currentCycle);
  const targetPrice = priceFor(targetPlan, targetCycle);
  if (!Number.isInteger(targetPrice) || targetPrice <= 0) return null;
  if (!Number.isInteger(currentPrice) || currentPrice <= 0) return targetPrice;

  const periodDays = currentCycle === 'yearly' ? 365 : 30;
  const remainingRatio = Number.isFinite(paidUntilMs) && paidUntilMs > nowMs
    ? Math.min(1, Math.max(0, (paidUntilMs - nowMs) / (periodDays * DAY_MS)))
    : 0;

  if (currentCycle === 'monthly' && targetCycle === 'yearly') {
    const unusedCredit = Math.round(currentPrice * remainingRatio);
    return Math.max(MIN_PAYMENT_CENTS, targetPrice - unusedCredit);
  }
  if (remainingRatio <= 0) return targetPrice;
  const delta = Math.max(0, targetPrice - currentPrice);
  return Math.max(MIN_PAYMENT_CENTS, Math.round(delta * remainingRatio));
}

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
  const inFlightOps = new Map();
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

  /** Compra (checkout, troca, cancelamento): titular e Founders 409 e cobrança desligada 503 antes de qualquer validação. */
  function purchaseAccount(req, res) {
    const row = sessionAccount(req, res);
    if (!row) return null;
    if (isOwner(row)) { fail(res, 409, 'internal_plan', 'A conta principal não usa assinatura.'); return null; }
    if (isFounder(row)) { fail(res, 409, 'founder_plan', 'Sua conta Founders já tem tudo liberado sem cobrança.'); return null; }
    if (!config().enabled) { fail(res, 503, 'billing_disabled', 'A assinatura ainda não está aberta. Sua conta segue liberada no beta.'); return null; }
    return row;
  }

  /** Primeira cobrança em aberto da assinatura (a mais antiga), ou null. */
  async function openPayment(subscriptionId) {
    const list = await client.listSubscriptionPayments(subscriptionId);
    const open = (Array.isArray(list?.data) ? list.data : [])
      .filter((p) => !p?.deleted && OPEN_PAYMENT.has(p?.status))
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

  async function safeGetPayment(paymentId, op) {
    try {
      const payment = await client.getPayment(paymentId);
      return payment && !payment.deleted ? payment : null;
    } catch (err) {
      log.warn(`[billing] ${op} falhou: ${err instanceof AsaasError ? err.code : 'asaas_erro'}`);
      return null;
    }
  }

  /** Enriquece a cobrança aberta com Pix (QR + copia e cola) ou boleto (linha digitável + PDF). */
  async function enrichPayment(payment) {
    if (!payment || typeof payment !== 'object') {
      return {
        payment_id: null,
        billing_type: null,
        value_cents: null,
        due_date: null,
        status: null,
        invoice_url: null,
        pix: null,
        boleto: null,
      };
    }
    const invoiceUrl = safeAsaasUrl(payment.invoiceUrl);
    const billingType = typeof payment.billingType === 'string' ? payment.billingType : null;
    const dueDate = typeof payment.dueDate === 'string' ? payment.dueDate : null;
    const valueCents = Number.isFinite(Number(payment.value)) ? Math.round(Number(payment.value) * 100) : null;
    let pix = null;
    let boleto = null;

    if (payment.id && OPEN_PAYMENT.has(payment.status)) {
      if (billingType === 'PIX') {
        try {
          const qr = await client.getPixQrCode(payment.id);
          if (qr && (qr.encodedImage || qr.payload)) {
            pix = {
              encoded_image: typeof qr.encodedImage === 'string' ? qr.encodedImage : null,
              payload: typeof qr.payload === 'string' ? qr.payload : null,
              expiration_date: typeof qr.expirationDate === 'string' ? qr.expirationDate : null,
            };
          }
        } catch (err) {
          log.warn(`[billing] pix qrcode falhou: ${err instanceof AsaasError ? err.code : 'asaas_erro'}`);
        }
      } else if (billingType === 'BOLETO') {
        let field = null;
        try {
          field = await client.getBoletoIdentificationField(payment.id);
        } catch (err) {
          log.warn(`[billing] linha digitável falhou: ${err instanceof AsaasError ? err.code : 'asaas_erro'}`);
        }
        boleto = {
          identification_field: typeof field?.identificationField === 'string' ? field.identificationField : null,
          bar_code: typeof field?.barCode === 'string' ? field.barCode : null,
          bank_slip_url: safeAsaasUrl(payment.bankSlipUrl) ?? invoiceUrl,
          due_date: dueDate,
        };
      }
    }

    return {
      payment_id: typeof payment.id === 'string' ? payment.id : null,
      billing_type: billingType,
      value_cents: valueCents,
      due_date: dueDate,
      status: typeof payment.status === 'string' ? payment.status : null,
      invoice_url: invoiceUrl,
      pix,
      boleto,
    };
  }

  /** Busca a cobrança aberta atual da conta (avulsa pendente ou assinatura mensal). */
  async function fetchActivePendingPayment(row, op) {
    let raw = null;
    if (row.asaas_pending_payment_id) {
      const found = await safeGetPayment(row.asaas_pending_payment_id, op);
      if (found && OPEN_PAYMENT.has(found.status)) raw = found;
    }
    if (!raw && row.asaas_subscription_id) {
      raw = await safeOpenPayment(row.asaas_subscription_id, op);
    }
    return raw ? enrichPayment(raw) : null;
  }

  // A234-3: a leitura da fatura em aberto no GET /subscription fica 60 s por conta (a promessa, então pedidos
  // simultâneos viram uma leitura). A chave inclui assinatura, cobrança pendente e estado gravado.
  const subscriptionCache = new Map();
  const paymentsCache = new Map();

  function invalidateAccountCaches(userId) {
    subscriptionCache.delete(userId);
    paymentsCache.delete(userId);
  }

  function cachedPendingPayment(row) {
    const at = now();
    const key = [row.asaas_subscription_id, row.asaas_pending_payment_id, row.paid_until, row.plan,
      row.plan_status, row.pending_plan, row.pending_plan_cycle, row.billing_cycle].join('|');
    const hit = subscriptionCache.get(row.id);
    if (hit && hit.key === key && at - hit.at < SUBSCRIPTION_CACHE_MS) return hit.promise;
    if (subscriptionCache.size >= 1000) {
      for (const [id, entry] of subscriptionCache) if (at - entry.at >= SUBSCRIPTION_CACHE_MS) subscriptionCache.delete(id);
      if (subscriptionCache.size >= 1000) subscriptionCache.clear();
    }
    const promise = fetchActivePendingPayment(row, 'assinatura');
    subscriptionCache.set(row.id, { key, at, promise });
    return promise;
  }

  function hasActiveAnnualOrPaidPeriod(row) {
    if (!PAID.has(row.plan) || row.plan_status === 'canceled' || row.plan_status === 'refunded') return false;
    const paidUntilMs = row.paid_until ? Date.parse(row.paid_until) : NaN;
    return Number.isFinite(paidUntilMs) && paidUntilMs > now();
  }

  function localPaymentsFor(userId) {
    const rows = controlDb.prepare(`
      SELECT payment_id, value_cents, payment_status, due_date, received_at, processed_at,
             billing_type, invoice_url, receipt_url
      FROM praxis_billing_events
      WHERE user_id = ? AND payment_id IS NOT NULL AND status = 'processed'
      ORDER BY received_at DESC, rowid DESC
      LIMIT 100
    `).all(userId);
    const seen = new Set();
    const list = [];
    for (const r of rows) {
      if (seen.has(r.payment_id)) continue;
      seen.add(r.payment_id);
      const date = r.due_date ?? (typeof r.received_at === 'string' ? r.received_at.slice(0, 10) : null);
      const paidAt = CONFIRMED_STATUSES.has(r.payment_status)
        ? (typeof r.processed_at === 'string' ? r.processed_at.slice(0, 10) : date)
        : null;
      list.push({
        id: r.payment_id,
        value_cents: r.value_cents ?? null,
        date,
        due_date: r.due_date ?? null,
        paid_at: paidAt,
        billing_type: r.billing_type ?? null,
        status: r.payment_status ?? null,
        description: null,
        invoice_url: safeAsaasUrl(r.invoice_url),
        receipt_url: safeAsaasUrl(r.receipt_url) ?? safeAsaasUrl(r.invoice_url),
      });
    }
    return list;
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
    const founder = !owner && isFounder(row);
    const exemptFromBilling = owner || founder;
    let nextDue = null;
    let invoiceUrl = null;
    let pendingPayment = null;
    if (!exemptFromBilling && cfg.enabled && (row.asaas_subscription_id || row.asaas_pending_payment_id)) {
      pendingPayment = await cachedPendingPayment(row);
      nextDue = pendingPayment?.due_date ?? null;
      invoiceUrl = pendingPayment?.invoice_url ?? null;
    } else if (!exemptFromBilling) {
      nextDue = controlDb.prepare(`SELECT due_date FROM praxis_billing_events WHERE user_id = ? AND due_date IS NOT NULL
        ORDER BY received_at DESC LIMIT 1`).pluck().get(row.id) ?? null;
    }
    const activeManageable = !exemptFromBilling && cfg.enabled && (Boolean(row.asaas_subscription_id) || hasActiveAnnualOrPaidPeriod(row));
    return res.json({
      access: accessOf(row),
      is_founder: founder,
      billing_enabled: Boolean(cfg.enabled),
      cycle: exemptFromBilling ? null : (row.billing_cycle ?? null),
      next_due_date: nextDue,
      invoice_url: invoiceUrl,
      pending_payment: pendingPayment,
      can_cancel: activeManageable,
      can_change: activeManageable && PAID.has(row.plan),
    });
  });

  // Recibos da própria conta (Fase F Unidade 2)
  router.get('/payments', async (req, res) => {
    const row = sessionAccount(req, res);
    if (!row) return undefined;
    if (isOwner(row) || isFounder(row)) return res.json({ payments: [] });
    const cfg = config();
    if (!cfg.enabled || !row.asaas_customer_id) {
      return res.json({ payments: localPaymentsFor(row.id) });
    }
    const at = now();
    const key = [row.asaas_customer_id, row.asaas_subscription_id, row.asaas_pending_payment_id, row.paid_until, row.plan_status].join('|');
    const hit = paymentsCache.get(row.id);
    if (hit && hit.key === key && at - hit.at < PAYMENTS_CACHE_MS) {
      return res.json({ payments: await hit.promise });
    }
    const load = (async () => {
      try {
        const list = await client.listCustomerPayments(row.asaas_customer_id, { limit: 50, offset: 0 });
        const raw = Array.isArray(list?.data) ? list.data : [];
        // Isolamento estrito por conta: só devolve cobranças do mesmo cliente Asaas e sem externalReference divergente.
        const own = raw.filter((p) => p && typeof p === 'object' && !p.deleted
          && p.customer === row.asaas_customer_id
          && (!p.externalReference || p.externalReference === row.id));
        return own
          .map((p) => {
            const invoiceUrl = safeAsaasUrl(p.invoiceUrl);
            const bankSlipUrl = safeAsaasUrl(p.bankSlipUrl);
            const receiptUrl = safeAsaasUrl(p.transactionReceiptUrl) ?? invoiceUrl ?? bankSlipUrl;
            const paidAt = typeof p.paymentDate === 'string' && p.paymentDate
              ? p.paymentDate
              : (typeof p.confirmedDate === 'string' && p.confirmedDate ? p.confirmedDate : null);
            const dueDate = typeof p.dueDate === 'string' ? p.dueDate : null;
            return {
              id: typeof p.id === 'string' ? p.id : null,
              value_cents: Number.isFinite(Number(p.value)) ? Math.round(Number(p.value) * 100) : null,
              date: paidAt ?? dueDate,
              due_date: dueDate,
              paid_at: paidAt,
              billing_type: typeof p.billingType === 'string' ? p.billingType : null,
              status: typeof p.status === 'string' ? p.status : null,
              description: typeof p.description === 'string' ? p.description : null,
              invoice_url: invoiceUrl,
              receipt_url: receiptUrl,
            };
          })
          .filter((p) => Boolean(p.id))
          .sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')) || String(b.id).localeCompare(String(a.id)));
      } catch (err) {
        log.warn(`[billing] recibos falhou: ${err instanceof AsaasError ? err.code : 'asaas_erro'}`);
        return localPaymentsFor(row.id);
      }
    })();
    if (paymentsCache.size >= 1000) paymentsCache.clear();
    paymentsCache.set(row.id, { key, at, promise: load });
    return res.json({ payments: await load });
  });

  // 6.3
  router.post('/checkout', async (req, res) => {
    const row = purchaseAccount(req, res);
    if (!row) return undefined;
    if (hasForbiddenKey(req.body, CARD_DATA_KEYS)) {
      return fail(res, 400, 'card_data_forbidden', 'Os dados do cartão são informados apenas na página segura de pagamento.');
    }
    if (hasForbiddenKey(req.body, INSTALLMENT_KEYS)) {
      return fail(res, 400, 'installments_not_allowed', 'O plano anual é sempre pagamento único à vista, sem parcelamento.');
    }
    const { plan, cycle, cpf_cnpj: document } = req.body ?? {};
    const billingType = req.body?.billing_type ?? 'PIX';
    if (!validPlan(plan) || !validCycle(cycle)) return fail(res, 400, 'invalid_plan', 'Escolha Pro ou Business, mensal ou anual.');
    if (typeof billingType !== 'string' || !BILLING_TYPES.has(billingType)) {
      return fail(res, 400, 'invalid_billing_type', 'Forma de pagamento inválida.');
    }
    if (!isValidDocument(document)) return fail(res, 400, 'invalid_document', 'CPF ou CNPJ inválido.');

    const idempotencyKey = readIdempotencyKey(req);
    const intent = `checkout|${plan}|${cycle}|${billingType}`;

    // Clique duplo simultâneo com a mesma intenção compartilha a mesma promessa e cria uma cobrança só.
    const flying = inFlightOps.get(row.id);
    if (flying) {
      if (flying.intent === intent && (!idempotencyKey || !flying.idempotencyKey || flying.idempotencyKey === idempotencyKey)) {
        const result = await flying.promise;
        return res.status(result.status).json(result.status === 200 ? { ...result.body, idempotent: true } : result.body);
      }
      if (idempotencyKey && flying.idempotencyKey && flying.idempotencyKey === idempotencyKey) {
        return fail(res, 409, 'idempotency_conflict', 'Esta chave já foi usada para outra escolha de plano.');
      }
      return fail(res, 409, 'checkout_in_progress', 'Já estamos criando sua assinatura.');
    }

    const hasPendingRef = Boolean(row.asaas_subscription_id || row.asaas_pending_payment_id);
    const activePaid = PAID.has(row.plan) && accessOf(row).reason === 'paid';
    if (hasPendingRef) {
      if (row.pending_plan && !activePaid) {
        const sameIntent = row.pending_plan === plan
          && row.pending_plan_cycle === cycle
          && (!row.pending_billing_type || row.pending_billing_type === billingType);
        if (idempotencyKey && row.pending_checkout_ref && idempotencyKey === row.pending_checkout_ref && !sameIntent) {
          return fail(res, 409, 'idempotency_conflict', 'Esta chave já foi usada para outra escolha de plano.');
        }
        const details = await fetchActivePendingPayment(row, 'checkout aguardando');
        if (sameIntent) {
          return res.json({
            ...(details ?? { invoice_url: null, payment_id: null, billing_type: billingType, value_cents: null, due_date: null, pix: null, boleto: null }),
            plan,
            cycle,
            subscription_status: 'awaiting_payment',
            idempotent: true,
          });
        }
        return res.status(409).json({
          error: 'Sua assinatura está aguardando o pagamento.',
          code: 'awaiting_payment',
          invoice_url: details?.invoice_url ?? null,
          payment_id: details?.payment_id ?? null,
          pix: details?.pix ?? null,
          boleto: details?.boleto ?? null,
        });
      }
      return fail(res, 409, 'already_subscribed', 'Você já tem uma assinatura. Use a troca de plano.');
    }
    if (activePaid) {
      return fail(res, 409, 'already_subscribed', 'Você já tem uma assinatura. Use a troca de plano.');
    }

    const verdict = limiter.consume(row.id);
    if (!verdict.allowed) {
      res.set('Retry-After', String(verdict.retryAfterSeconds));
      return fail(res, 429, 'rate_limited', 'Muitas tentativas. Tente de novo mais tarde.');
    }

    const execute = (async () => {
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
          return errorResult(err, log, 'cliente');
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

      let paymentRaw = null;
      if (cycle === 'yearly') {
        // Anual é SEMPRE cobrança única à vista (POST /payments, nunca assinatura e nunca parcelado).
        try {
          paymentRaw = await client.createPayment({
            customer: customerId,
            billingType,
            value: reaisFromCents(valueCents),
            dueDate: nextDueDate,
            description: `Praxis ${planName(plan)} (Anual à vista)`,
            externalReference: row.id,
          });
          if (typeof paymentRaw?.id !== 'string' || !paymentRaw.id) throw new AsaasError('server', 200);
        } catch (err) {
          return errorResult(err, log, 'pagamento anual');
        }
        controlDb.prepare(`UPDATE praxis_users SET asaas_subscription_id = NULL, asaas_pending_payment_id = ?,
          pending_plan = ?, pending_plan_cycle = 'yearly', pending_payment_cents = ?, pending_payment_kind = 'annual',
          pending_billing_type = ?, pending_checkout_ref = ? WHERE id = ?`)
          .run(paymentRaw.id, plan, valueCents, billingType, idempotencyKey, row.id);
      } else {
        let subscription;
        try {
          subscription = await client.createSubscription({
            customer: customerId,
            billingType,
            cycle: 'MONTHLY',
            value: reaisFromCents(valueCents),
            nextDueDate,
            description: `Praxis ${planName(plan)}`,
            externalReference: row.id,
          });
          if (typeof subscription?.id !== 'string' || !subscription.id) throw new AsaasError('server', 200);
        } catch (err) {
          return errorResult(err, log, 'assinatura');
        }
        controlDb.prepare(`UPDATE praxis_users SET asaas_subscription_id = ?, asaas_pending_payment_id = NULL,
          pending_plan = ?, pending_plan_cycle = 'monthly', pending_payment_cents = ?, pending_payment_kind = NULL,
          pending_billing_type = ?, pending_checkout_ref = ? WHERE id = ?`)
          .run(subscription.id, plan, valueCents, billingType, idempotencyKey, row.id);
        paymentRaw = await safeOpenPayment(subscription.id, 'fatura');
      }

      invalidateAccountCaches(row.id);
      const details = await enrichPayment(paymentRaw);
      return {
        status: 200,
        body: {
          ...details,
          plan,
          cycle,
          subscription_status: 'awaiting_payment',
          idempotent: false,
        },
      };
    })();

    inFlightOps.set(row.id, { intent, idempotencyKey, promise: execute });
    try {
      const result = await execute;
      return res.status(result.status).json(result.body);
    } finally {
      inFlightOps.delete(row.id);
    }
  });

  function errorResult(err, logger, op) {
    const code = err instanceof AsaasError ? err.code : 'asaas_erro';
    logger.warn(`[billing] ${op} falhou: ${code}`);
    if (err instanceof AsaasError && (err.kind === 'client' || err.kind === 'not_found' || err.kind === 'invalid_id')) {
      return { status: 400, body: { error: 'A cobrança recusou os dados. Confira e tente de novo.', code: 'billing_rejected' } };
    }
    return { status: 502, body: { error: 'A cobrança está fora do ar agora. Tente de novo em instantes.', code: 'billing_unavailable' } };
  }

  async function cancelSubscription(row, res) {
    const activeAnnual = hasActiveAnnualOrPaidPeriod(row);
    const hasPending = Boolean(row.asaas_pending_payment_id);
    if (!row.asaas_subscription_id && !activeAnnual && !hasPending) {
      return fail(res, 409, 'no_subscription', 'Você não tem assinatura ativa.');
    }
    if (row.asaas_subscription_id) {
      try {
        await client.deleteSubscription(row.asaas_subscription_id);
      } catch (err) {
        // 404: já não existe no Asaas (apagada no painel) = cancelada.
        if (!(err instanceof AsaasError && err.kind === 'not_found')) return asaasFailure(res, err, log, 'cancelamento');
      }
    }
    if (row.asaas_pending_payment_id) {
      try {
        await client.deletePayment(row.asaas_pending_payment_id);
      } catch (err) {
        if (!(err instanceof AsaasError && err.kind === 'not_found')) {
          if (!row.asaas_subscription_id && !activeAnnual) return asaasFailure(res, err, log, 'cancelamento');
          log.warn(`[billing] remoção da cobrança pendente no cancelamento falhou: ${err instanceof AsaasError ? err.code : 'asaas_erro'}`);
        }
      }
    }
    const nextStatus = PAID.has(row.plan) || Boolean(row.asaas_subscription_id) ? 'canceled' : (row.plan_status ?? null);
    controlDb.prepare(`UPDATE praxis_users SET plan_status = ?, asaas_subscription_id = NULL, asaas_pending_payment_id = NULL,
      pending_plan = NULL, pending_plan_cycle = NULL, pending_payment_cents = NULL, pending_payment_kind = NULL,
      pending_billing_type = NULL, pending_checkout_ref = NULL, plan_changed_at = ? WHERE id = ?`)
      .run(nextStatus, new Date(now()).toISOString(), row.id);
    invalidateAccountCaches(row.id);
    return res.json({ access: accessOf(findAccount.get(row.id)) });
  }

  // 6.4
  router.post('/change', async (req, res) => {
    const row = purchaseAccount(req, res);
    if (!row) return undefined;
    if (hasForbiddenKey(req.body, CARD_DATA_KEYS)) {
      return fail(res, 400, 'card_data_forbidden', 'Os dados do cartão são informados apenas na página segura de pagamento.');
    }
    if (hasForbiddenKey(req.body, INSTALLMENT_KEYS)) {
      return fail(res, 400, 'installments_not_allowed', 'O plano anual é sempre pagamento único à vista, sem parcelamento.');
    }
    const { plan, cycle } = req.body ?? {};
    const billingType = req.body?.billing_type ?? row.pending_billing_type ?? 'PIX';
    if (!validPlan(plan, { allowFree: true }) || (plan !== 'free' && !validCycle(cycle))
      || (plan === 'free' && cycle !== undefined && !validCycle(cycle))) {
      return fail(res, 400, 'invalid_plan', 'Escolha Free, Pro ou Business, mensal ou anual.');
    }
    if (typeof billingType !== 'string' || !BILLING_TYPES.has(billingType)) {
      return fail(res, 400, 'invalid_billing_type', 'Forma de pagamento inválida.');
    }
    if (plan === 'free') return cancelSubscription(row, res);

    const activeAnnual = hasActiveAnnualOrPaidPeriod(row);
    if (!row.asaas_subscription_id && !activeAnnual) {
      return fail(res, 409, 'no_subscription', 'Você não tem assinatura ativa.');
    }

    const currentPlan = PAID.has(row.plan) ? row.plan : 'free';
    const currentCycle = row.billing_cycle === 'yearly' ? 'yearly' : 'monthly';
    if (plan === currentPlan && cycle === currentCycle && !row.pending_plan) {
      return fail(res, 409, 'same_plan', 'Este já é o seu plano.');
    }

    const upgrade = planRank(plan) > planRank(currentPlan)
      || (planRank(plan) === planRank(currentPlan) && cycle === 'yearly' && currentCycle === 'monthly');
    // PCF-1 (Argos): quem está no anual só sobe para outro anual. Subir para um plano mensal a partir do anual
    // fazia a diferença cair no mínimo (o mensal de cima custa menos que o anual de baixo) e o pagamento manter
    // o período anual inteiro. A diferença é sempre calculada dentro do ciclo atual da pessoa.
    if (upgrade && currentCycle === 'yearly' && cycle === 'monthly') {
      return fail(res, 409, 'annual_upgrade_only',
        'No plano anual, a troca de plano é no anual: você paga só a diferença do tempo que falta.');
    }
    const idempotencyKey = readIdempotencyKey(req);
    const intent = `change|${plan}|${cycle}|${upgrade ? billingType : 'downgrade'}`;

    const flying = inFlightOps.get(row.id);
    if (flying) {
      if (flying.intent === intent && (!idempotencyKey || !flying.idempotencyKey || flying.idempotencyKey === idempotencyKey)) {
        const result = await flying.promise;
        return res.status(result.status).json(result.status === 200 ? { ...result.body, idempotent: true } : result.body);
      }
      if (idempotencyKey && flying.idempotencyKey && flying.idempotencyKey === idempotencyKey) {
        return fail(res, 409, 'idempotency_conflict', 'Esta chave já foi usada para outra troca de plano.');
      }
      return fail(res, 409, 'change_in_progress', 'Já estamos atualizando seu plano.');
    }

    const samePending = row.pending_plan === plan
      && row.pending_plan_cycle === cycle
      && (!upgrade || (Boolean(row.asaas_pending_payment_id) && (!row.pending_billing_type || row.pending_billing_type === billingType)));
    if (idempotencyKey && row.pending_checkout_ref && idempotencyKey === row.pending_checkout_ref && !samePending) {
      return fail(res, 409, 'idempotency_conflict', 'Esta chave já foi usada para outra troca de plano.');
    }
    if (samePending) {
      if (upgrade) {
        const details = await fetchActivePendingPayment(row, 'troca idempotente');
        return res.json({
          access: accessOf(row),
          scheduled: 'now_after_payment',
          ...(details ?? {}),
          idempotent: true,
        });
      }
      return res.json({ access: accessOf(row), scheduled: 'at_period_end', idempotent: true });
    }

    const execute = (async () => {
      const nowIso = new Date(now()).toISOString();
      if (upgrade) {
        if (!row.asaas_customer_id) {
          return { status: 409, body: { error: 'Você não tem assinatura ativa.', code: 'no_subscription' } };
        }
        // Se havia uma tentativa anterior de upgrade em aberto, limpa a cobrança antiga antes de gerar a nova.
        if (row.asaas_pending_payment_id) {
          try { await client.deletePayment(row.asaas_pending_payment_id); } catch { /* melhor esforço */ }
        }
        const paidUntilMs = row.paid_until ? Date.parse(row.paid_until) : NaN;
        const lockedPrice = Number.isInteger(row.price_cents) && row.price_cents > 0 ? row.price_cents : null;
        const diffCents = computeUpgradeDifferenceCents({
          currentPlan,
          currentCycle,
          targetPlan: plan,
          targetCycle: cycle,
          paidUntilMs,
          nowMs: now(),
          lockedPriceCents: lockedPrice,
        });
        const kind = cycle === 'yearly' && currentCycle === 'monthly' ? 'annual_upgrade' : 'upgrade_diff';
        const desc = cycle === 'yearly'
          ? `Praxis ${planName(plan)} (Anual à vista · diferença)`
          : `Praxis ${planName(plan)} (Diferença de plano)`;

        let paymentRaw;
        try {
          paymentRaw = await client.createPayment({
            customer: row.asaas_customer_id,
            billingType,
            value: reaisFromCents(diffCents),
            dueDate: todayInFortaleza(now()),
            description: desc,
            externalReference: row.id,
          });
          if (typeof paymentRaw?.id !== 'string' || !paymentRaw.id) throw new AsaasError('server', 200);
        } catch (err) {
          return errorResult(err, log, 'troca');
        }
        controlDb.prepare(`UPDATE praxis_users SET asaas_pending_payment_id = ?, pending_plan = ?, pending_plan_cycle = ?,
          pending_payment_cents = ?, pending_payment_kind = ?, pending_billing_type = ?, pending_checkout_ref = ?,
          plan_changed_at = ? WHERE id = ?`)
          .run(paymentRaw.id, plan, cycle, diffCents, kind, billingType, idempotencyKey, nowIso, row.id);
        invalidateAccountCaches(row.id);
        const details = await enrichPayment(paymentRaw);
        return {
          status: 200,
          body: {
            access: accessOf(findAccount.get(row.id)),
            scheduled: 'now_after_payment',
            ...details,
            idempotent: false,
          },
        };
      }

      // Downgrade: vale só no fim do período pago (12.13: nunca reduz a fatura do período corrente).
      if (row.asaas_pending_payment_id) {
        try { await client.deletePayment(row.asaas_pending_payment_id); } catch { /* melhor esforço */ }
      }
      if (row.asaas_subscription_id && cycle === 'monthly') {
        try {
          await client.updateSubscription(row.asaas_subscription_id, {
            value: reaisFromCents(priceFor(plan, 'monthly')),
            cycle: 'MONTHLY',
            updatePendingPayments: false,
          });
        } catch (err) {
          return errorResult(err, log, 'troca');
        }
      }
      controlDb.prepare(`UPDATE praxis_users SET asaas_pending_payment_id = NULL, pending_plan = ?, pending_plan_cycle = ?,
        pending_payment_cents = NULL, pending_payment_kind = NULL, pending_billing_type = NULL,
        pending_checkout_ref = ?, plan_changed_at = ? WHERE id = ?`)
        .run(plan, cycle, idempotencyKey, nowIso, row.id);
      invalidateAccountCaches(row.id);
      return {
        status: 200,
        body: {
          access: accessOf(findAccount.get(row.id)),
          scheduled: 'at_period_end',
          idempotent: false,
        },
      };
    })();

    inFlightOps.set(row.id, { intent, idempotencyKey, promise: execute });
    try {
      const result = await execute;
      return res.status(result.status).json(result.body);
    } finally {
      inFlightOps.delete(row.id);
    }
  });

  // 6.5
  router.post('/cancel', async (req, res) => {
    const row = purchaseAccount(req, res);
    if (!row) return undefined;
    // PCF-2 (Argos): cancelar no meio de uma compra ou troca em andamento esperava "sem assinatura" e a
    // assinatura nascia logo depois. Espera a operação em voo terminar e cancela sobre o estado novo.
    const flying = inFlightOps.get(row.id);
    if (flying) {
      try { await flying.promise; } catch { /* o resultado da compra não muda o pedido de cancelamento */ }
      const fresh = findAccount.get(row.id);
      if (!fresh) return fail(res, 404, 'not_found', 'Conta não encontrada.');
      return cancelSubscription(fresh, res);
    }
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
