/**
 * Webhook do Asaas (FROZEN LF2/3 6.6 com a revisão do Argos 12.3 a 12.10, 12.13 e 12.17).
 *
 * Travas, nesta ordem: cobrança ligada (503) → token em tempo constante (401) → corpo com id e event (400; 64 KB no
 * parser montado antes do express.json global) → reivindicação do event_id (duplicado = 200 duplicate, nunca 409) →
 * serialização por conta dentro do processo (12.9), com a rebusca dentro → rebusca no Asaas pelo id (nada do corpo além
 * dos ids) → efeitos numa transação.
 * Rebusca com falha: evento `failed` e 200 (12.6); `retryFailed` (no runPortaCleanup) tenta de novo com intervalo
 * crescente e alerta no log depois de 5 falhas. Nunca grava nem escreve em log nome, e-mail, documento ou cartão.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import express from 'express';
import { AsaasError, createAsaasClient, reaisFromCents, safeAsaasUrl } from './asaasClient.js';
import { billingConfig } from './config.js';
import { addMonths, dateInFortaleza, endOfDayFortaleza } from './dates.js';
import { planRank, priceFor, PURCHASABLE_PLANS } from '../plans.js';

export const WEBHOOK_PATH = '/api/billing/webhook/asaas';
export const WEBHOOK_BODY_LIMIT = '64kb';
export const STALE_PROCESSING_MS = 5 * 60 * 1000;
export const ALERT_AFTER_FAILURES = 5;
const MAX_BACKOFF_MS = 6 * 60 * 60 * 1000;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const PAID = new Set(PURCHASABLE_PLANS);
const CYCLES = new Set(['monthly', 'yearly']);
const CONFIRMED = new Set(['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH']);
// A234-1: só estorno e chargeback pedido tiram o período. Disputa em aberto (CHARGEBACK_DISPUTE) e disputa ganha pela
// loja (AWAITING_CHARGEBACK_REVERSAL, o dinheiro está voltando) não mexem na conta.
export const REFUND_STATUSES = new Set(['REFUNDED', 'CHARGEBACK_REQUESTED']);
const SUBSCRIPTION_OVER = new Set(['INACTIVE', 'EXPIRED']);

const isOwner = (row) => Number(row?.legacy_owner) === 1 || row?.legacy_owner === true;
const isDemo = (row) => Number(row?.is_demo) === 1 || row?.is_demo === true;
const isFounder = (row) => Number(row?.is_founder) === 1 || row?.is_founder === true;
const safeId = (value) => (typeof value === 'string' && ID_PATTERN.test(value) ? value : null);
const iso = (ms) => new Date(ms).toISOString();

/** Parser do webhook: 64 KB, montado em server.js ANTES do express.json global (12.17). */
export function webhookBodyParser() {
  return [
    express.json({ limit: WEBHOOK_BODY_LIMIT }),
    (err, _req, res, next) => {
      if (!err) return next();
      res.set('Cache-Control', 'no-store');
      if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Corpo grande demais.', code: 'payload_too_large' });
      return res.status(400).json({ error: 'Evento inválido.', code: 'invalid_event' });
    },
  ];
}

/** Comparação em tempo constante sobre hashes de tamanho fixo. */
export function webhookTokenMatches(given, expected) {
  if (typeof given !== 'string' || !given || typeof expected !== 'string' || !expected) return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

export function backoffMs(attempts) {
  return Math.min(MAX_BACKOFF_MS, 60_000 * 2 ** Math.max(0, attempts - 1));
}

/** Só os ids do corpo (nada mais do corpo é usado). */
function idsFromBody(body) {
  const payment = body?.payment && typeof body.payment === 'object' ? body.payment : null;
  const subscription = body?.subscription && typeof body.subscription === 'object' ? body.subscription : null;
  return {
    payment: safeId(payment?.id),
    subscription: safeId(payment?.subscription) ?? safeId(subscription?.id),
    customer: safeId(payment?.customer) ?? safeId(subscription?.customer),
  };
}

export function createAsaasWebhook({
  controlDb,
  fetch: fetchImpl = globalThis.fetch,
  config = () => billingConfig(),
  now = () => Date.now(),
  log = console,
  asaas = null,
} = {}) {
  const client = asaas ?? createAsaasClient({ fetch: fetchImpl, config });
  const locks = new Map();
  const running = new Set();

  const q = {
    claim: controlDb.prepare(`INSERT OR IGNORE INTO praxis_billing_events (event_id, provider, event_type, payment_id,
      subscription_id, customer_id, status, received_at, claimed_at, attempts) VALUES (?, 'asaas', ?, ?, ?, ?, 'processing', ?, ?, 0)`),
    existing: controlDb.prepare('SELECT status FROM praxis_billing_events WHERE event_id = ?'),
    // 12.10: retomada atômica; só um pedido ganha (changes = 1).
    reclaim: controlDb.prepare(`UPDATE praxis_billing_events SET status = 'processing', claimed_at = ?
      WHERE event_id = ? AND (status = 'failed' OR (status = 'processing' AND received_at < ?))`),
    finish: controlDb.prepare(`UPDATE praxis_billing_events SET status = @status, reason = @reason, processed_at = @processed_at,
      user_id = @user_id, payment_id = COALESCE(@payment_id, payment_id), subscription_id = COALESCE(@subscription_id, subscription_id),
      customer_id = COALESCE(@customer_id, customer_id), value_cents = @value_cents, payment_status = @payment_status,
      due_date = @due_date, extended_until = @extended_until, paid_until_before = @paid_until_before, plan_before = @plan_before,
      billing_type = COALESCE(@billing_type, billing_type), invoice_url = COALESCE(@invoice_url, invoice_url),
      receipt_url = COALESCE(@receipt_url, receipt_url), cycle_before = @cycle_before,
      next_retry_at = NULL WHERE event_id = @event_id`),
    fail: controlDb.prepare(`UPDATE praxis_billing_events SET status = 'failed', reason = ?, attempts = attempts + 1,
      next_retry_at = ? WHERE event_id = ? RETURNING attempts`),
    failDeleted: controlDb.prepare(`UPDATE praxis_billing_events SET status = 'failed', reason = 'deleted_account',
      processed_at = ?, payment_id = ?, subscription_id = ?, customer_id = ?, value_cents = ?, payment_status = ?, due_date = ?,
      next_retry_at = NULL WHERE event_id = ?`),
    attempts: controlDb.prepare('SELECT attempts FROM praxis_billing_events WHERE event_id = ?'),
    bySubscription: controlDb.prepare('SELECT * FROM praxis_users WHERE asaas_subscription_id = ?'),
    byCustomer: controlDb.prepare('SELECT * FROM praxis_users WHERE asaas_customer_id = ?'),
    pendingCancel: controlDb.prepare('SELECT 1 FROM praxis_pending_billing_cancels WHERE subscription_id = ? LIMIT 1'),
    // O efeito mais recente do pagamento: se ele voltou a ser confirmado depois de um estorno (chargeback revertido),
    // um estorno novo desfaz de novo.
    extending: controlDb.prepare(`SELECT rowid AS seq, * FROM praxis_billing_events WHERE payment_id = ? AND status = 'processed'
      AND extended_until IS NOT NULL ORDER BY rowid DESC LIMIT 1`),
    undone: controlDb.prepare(`SELECT rowid AS seq FROM praxis_billing_events WHERE payment_id = ? AND status = 'processed'
      AND reason = 'refund_undone' ORDER BY rowid DESC LIMIT 1`),
    userById: controlDb.prepare('SELECT * FROM praxis_users WHERE id = ?'),
    due: controlDb.prepare(`SELECT event_id, event_type, payment_id, subscription_id, customer_id FROM praxis_billing_events
      WHERE status = 'failed' AND COALESCE(reason, '') <> 'deleted_account' AND (next_retry_at IS NULL OR next_retry_at <= ?)
      ORDER BY received_at LIMIT 20`),
  };

  /** Reivindica o evento. true = este pedido processa; false = duplicado. */
  function claimEvent(eventId, eventType, ids) {
    const at = iso(now());
    if (q.claim.run(eventId, eventType, ids.payment ?? null, ids.subscription ?? null, ids.customer ?? null, at, at).changes === 1) return true;
    const row = q.existing.get(eventId);
    if (!row || row.status === 'processed' || row.status === 'ignored') return false;
    if (running.has(eventId)) return false;
    return q.reclaim.run(at, eventId, iso(now() - STALE_PROCESSING_MS)).changes === 1;
  }

  /** 12.9: uma fila por conta (chave = cliente do Asaas; cai no id do evento). */
  async function serialized(key, fn) {
    const previous = locks.get(key) ?? Promise.resolve();
    let release;
    const mine = new Promise((resolve) => { release = resolve; });
    const tail = previous.then(() => mine);
    locks.set(key, tail);
    await previous;
    try {
      return await fn();
    } finally {
      release();
      if (locks.get(key) === tail) locks.delete(key);
    }
  }

  function finish(eventId, status, reason, fields = {}) {
    q.finish.run({
      event_id: eventId, status, reason, processed_at: iso(now()), user_id: null, payment_id: null, subscription_id: null,
      customer_id: null, value_cents: null, payment_status: null, due_date: null, extended_until: null, paid_until_before: null,
      plan_before: null, billing_type: null, invoice_url: null, receipt_url: null, cycle_before: null, ...fields,
    });
    return { status, reason };
  }

  function failEvent(eventId, err) {
    const code = err instanceof AsaasError ? err.code : 'erro_interno';
    const current = q.attempts.get(eventId)?.attempts ?? 0;
    const row = q.fail.get(code, iso(now() + backoffMs(current + 1)), eventId);
    const attempts = row?.attempts ?? current + 1;
    log.warn(`[billing] evento ${eventId} falhou (${code}), tentativa ${attempts}`);
    if (attempts === ALERT_AFTER_FAILURES) {
      log.error(`[billing] ALERTA: evento ${eventId} falhou ${attempts} vezes seguidas (${code}); confira a fila no painel do Asaas.`);
    }
    return { status: 'failed', reason: code };
  }

  /** Conta dona do pagamento/assinatura rebuscado (12.8), ou o motivo para ignorar. */
  function accountFor({ subscriptionId, customerId, externalReference }) {
    let row = null;
    if (subscriptionId) {
      row = q.bySubscription.get(subscriptionId);
      if (!row) {
        const sameCustomer = customerId ? q.byCustomer.get(customerId) : null;
        return { reason: sameCustomer ? 'stale_subscription' : 'account_not_found' };
      }
    } else if (customerId) {
      row = q.byCustomer.get(customerId);
      if (!row) return { reason: 'account_not_found' };
    } else {
      return { reason: 'account_not_found' };
    }
    if (typeof externalReference === 'string' && externalReference && externalReference !== row.id) {
      return { reason: 'reference_mismatch' };
    }
    if (isOwner(row) || isDemo(row) || isFounder(row)) return { reason: 'internal_account' };
    return { row };
  }

  /** Dona do período estendido pelo pagamento estornado, do mesmo cliente (A234-1). */
  function refundOwner(paymentId, customerId) {
    const ext = paymentId ? q.extending.get(paymentId) : null;
    const row = ext?.user_id ? q.userById.get(ext.user_id) : null;
    if (!row || !customerId || row.asaas_customer_id !== customerId || isOwner(row) || isDemo(row) || isFounder(row)) return null;
    return { row };
  }

  function applyPayment(eventId, payment, subscription) {
    const subscriptionId = safeId(payment.subscription);
    const customerId = safeId(payment.customer);
    const valueCents = Number.isFinite(Number(payment.value)) ? Math.round(Number(payment.value) * 100) : null;
    const dueDate = typeof payment.dueDate === 'string' && YMD.test(payment.dueDate) ? payment.dueDate : null;
    const status = typeof payment.status === 'string' ? payment.status : null;
    const billingType = typeof payment.billingType === 'string' ? payment.billingType : null;
    const invoiceUrl = safeAsaasUrl(payment.invoiceUrl);
    const receiptUrl = safeAsaasUrl(payment.transactionReceiptUrl) ?? invoiceUrl ?? safeAsaasUrl(payment.bankSlipUrl);
    const base = {
      payment_id: safeId(payment.id), subscription_id: subscriptionId, customer_id: customerId,
      value_cents: valueCents, payment_status: status, due_date: dueDate,
      billing_type: billingType, invoice_url: invoiceUrl, receipt_url: receiptUrl,
    };

    // Anual da Praxis nunca é parcelado: ignora qualquer cobrança com parcelamento.
    if (Boolean(payment.installment) || (Number.isFinite(Number(payment.installmentCount)) && Number(payment.installmentCount) > 1)) {
      return finish(eventId, 'ignored', 'installment_not_allowed', base);
    }

    // 12.7: conta apagada com a assinatura na fila de cancelamento. Pagamento confirmado = reembolso manual.
    if (subscriptionId && CONFIRMED.has(status) && !q.bySubscription.get(subscriptionId) && q.pendingCancel.get(subscriptionId)) {
      q.failDeleted.run(iso(now()), base.payment_id, subscriptionId, customerId, valueCents, status, dueDate, eventId);
      log.error(`[billing] ALERTA: pagamento ${base.payment_id} confirmado de conta apagada (assinatura ${subscriptionId}); reembolso manual no painel do Asaas.`);
      return { status: 'failed', reason: 'deleted_account' };
    }

    let found = accountFor({ subscriptionId, customerId, externalReference: payment.externalReference });
    // A234-1: estorno de pagamento que estendeu o período de uma conta que já cancelou (assinatura limpa) ainda desfaz.
    if (!found.row && REFUND_STATUSES.has(status) && found.reason === 'stale_subscription') {
      found = refundOwner(base.payment_id, customerId) ?? found;
    }
    if (!found.row) return finish(eventId, 'ignored', found.reason, base);
    const row = found.row;
    const fields = { ...base, user_id: row.id };

    if (CONFIRMED.has(status)) {
      if (!dueDate || valueCents === null) return finish(eventId, 'ignored', 'invalid_payment', fields);
      const current = PAID.has(row.plan) ? row.plan : null;
      const currentCycle = row.billing_cycle === 'yearly' ? 'yearly' : 'monthly';
      const pendingPlan = PAID.has(row.pending_plan) && CYCLES.has(row.pending_plan_cycle) ? row.pending_plan : null;
      const paidUntilMs = row.paid_until ? Date.parse(row.paid_until) : NaN;
      const isMatchedPending = Boolean(base.payment_id && row.asaas_pending_payment_id && row.asaas_pending_payment_id === base.payment_id);
      const pendingKind = isMatchedPending ? row.pending_payment_kind : null;
      let plan = current;
      let cycle = row.billing_cycle ?? null;
      let promoted = false;
      let postAction = null;
      let clearSubId = false;

      if (pendingPlan && isMatchedPending && (pendingKind === 'upgrade_diff' || pendingKind === 'annual_upgrade')) {
        const pendingCycle = row.pending_plan_cycle;
        const expectedCents = Number.isInteger(row.pending_payment_cents) && row.pending_payment_cents > 0
          ? row.pending_payment_cents
          : priceFor(pendingPlan, pendingCycle);
        if (Number.isInteger(expectedCents) && valueCents >= expectedCents) {
          plan = pendingPlan;
          cycle = pendingCycle;
          promoted = true;
          if (pendingKind === 'annual_upgrade' && row.asaas_subscription_id) {
            clearSubId = true;
            postAction = { cancelSubscriptionId: row.asaas_subscription_id };
          } else if (pendingKind === 'upgrade_diff' && row.asaas_subscription_id && pendingCycle === 'monthly') {
            postAction = {
              updateSubscription: {
                id: row.asaas_subscription_id,
                fields: { value: reaisFromCents(priceFor(pendingPlan, 'monthly')), cycle: 'MONTHLY', updatePendingPayments: false },
              },
            };
          }
        }
      } else if (pendingPlan) {
        const pendingCycle = row.pending_plan_cycle;
        const price = priceFor(pendingPlan, pendingCycle);
        const upgrade = !current || planRank(pendingPlan) > planRank(current)
          || (planRank(pendingPlan) === planRank(current) && pendingCycle === 'yearly' && currentCycle === 'monthly');
        // 12.13: descida só no pagamento de período que começa depois do pedido de troca e em paid_until ou depois.
        // A fatura atrasada do período corrente (vencida antes do pedido) segue no plano maior e não adianta a troca.
        const requestedMs = row.plan_changed_at ? Date.parse(row.plan_changed_at) : NaN;
        const afterRequest = !Number.isFinite(requestedMs) || dueDate > dateInFortaleza(requestedMs);
        const nextPeriod = afterRequest && (!Number.isFinite(paidUntilMs) || dueDate >= dateInFortaleza(paidUntilMs));
        // 12.3: só pro|business com preço numérico conhecido.
        if (Number.isInteger(price) && valueCents >= price && (upgrade || nextPeriod)) {
          plan = pendingPlan;
          cycle = pendingCycle;
          promoted = true;
        }
      }
      if (!plan) return finish(eventId, 'ignored', 'value_below_price', fields);
      // I1 (reforço): sem promoção, o pagamento só estende se pagar o plano atual no ciclo atual; o preço travado da
      // conta (price_cents) vale como no checkout.
      if (!promoted) {
        const lockedPrice = Number.isInteger(row.price_cents) && row.price_cents > 0 ? row.price_cents : null;
        const planPrice = lockedPrice ?? priceFor(plan, currentCycle);
        if (!Number.isInteger(planPrice) || valueCents < planPrice) return finish(eventId, 'ignored', 'value_below_price', fields);
      }

      const before = Number.isFinite(paidUntilMs) ? paidUntilMs : -Infinity;
      let candidate;
      if (promoted && pendingKind === 'upgrade_diff') {
        // Diferença proporcional no mesmo ciclo preserva o paid_until já pago (ou estende se já vencido).
        const fallbackEnd = endOfDayFortaleza(addMonths(dueDate, cycle === 'yearly' ? 12 : 1));
        candidate = Number.isFinite(paidUntilMs) && paidUntilMs > now() ? paidUntilMs : fallbackEnd;
      } else if (promoted && pendingKind === 'annual_upgrade') {
        candidate = endOfDayFortaleza(addMonths(dueDate, 12));
      } else {
        // 12.4: período pelo ciclo da assinatura rebuscada ou cobrança única anual à vista; 1 ano só se pagar o anual.
        const yearlyPrice = priceFor(plan, 'yearly');
        const isOneShotAnnual = !subscriptionId && (cycle === 'yearly' || pendingKind === 'annual');
        const yearly = (subscription?.cycle === 'YEARLY' || isOneShotAnnual) && Number.isInteger(yearlyPrice) && valueCents >= yearlyPrice;
        candidate = endOfDayFortaleza(addMonths(dueDate, yearly ? 12 : 1));
      }

      const newPaidUntil = Math.max(before, candidate);
      const extended = candidate > before;
      const changedAt = promoted ? iso(now()) : row.plan_changed_at;
      const clearPending = promoted || isMatchedPending;
      const prevHighest = PAID.has(row.highest_paid_plan) ? row.highest_paid_plan : (PAID.has(row.plan) ? row.plan : null);
      const nextHighest = !prevHighest || planRank(plan) > planRank(prevHighest) ? plan : prevHighest;
      controlDb.prepare(`UPDATE praxis_users SET plan = ?, billing_cycle = ?, pending_plan = ?, pending_plan_cycle = ?,
        paid_until = ?, plan_status = 'active', overdue_since = NULL, had_paid_plan = 1, highest_paid_plan = ?, plan_changed_at = ?,
        asaas_subscription_id = ?, asaas_pending_payment_id = ?, pending_payment_cents = ?,
        pending_payment_kind = ?, pending_billing_type = ?, pending_checkout_ref = ? WHERE id = ?`)
        .run(
          plan, cycle,
          promoted ? null : row.pending_plan,
          promoted ? null : row.pending_plan_cycle,
          iso(newPaidUntil), nextHighest, changedAt,
          clearSubId ? null : row.asaas_subscription_id,
          clearPending ? null : row.asaas_pending_payment_id,
          clearPending ? null : row.pending_payment_cents,
          clearPending ? null : row.pending_payment_kind,
          clearPending ? null : row.pending_billing_type,
          clearPending ? null : row.pending_checkout_ref,
          row.id,
        );
      const moved = extended || promoted;
      const result = finish(eventId, 'processed', promoted ? 'promoted' : (extended ? 'extended' : 'already_covered'), {
        ...fields,
        extended_until: moved ? iso(newPaidUntil) : null,
        paid_until_before: moved ? (row.paid_until ?? null) : null,
        plan_before: moved ? (row.plan ?? null) : null,
        cycle_before: moved ? (row.billing_cycle ?? null) : null,
      });
      return postAction ? { ...result, postAction } : result;
    }

    if (status === 'OVERDUE') {
      controlDb.prepare(`UPDATE praxis_users SET overdue_since = COALESCE(overdue_since, ?), plan_status = 'past_due'
        WHERE id = ?`).run(dueDate, row.id);
      return finish(eventId, 'processed', 'overdue', fields);
    }

    if (REFUND_STATUSES.has(status)) {
      const ext = base.payment_id ? q.extending.get(base.payment_id) : null;
      const undone = base.payment_id ? q.undone.get(base.payment_id) : null;
      if (undone && (!ext || undone.seq > ext.seq)) return finish(eventId, 'ignored', 'already_undone', fields);
      if (!ext || ext.user_id !== row.id) return finish(eventId, 'ignored', 'nothing_to_undo', fields);
      // Só desfaz se foi este pagamento que definiu o período atual; outro pagamento que cobre mais segue valendo.
      if (row.paid_until !== ext.extended_until) return finish(eventId, 'processed', 'covered_by_other_payment', fields);
      // A234-1: a assinatura segue ativa no Asaas e vai cobrar de novo. O plano estornado fica como troca pendente para
      // o próximo pagamento confirmado com valor pelo menos igual ao preço promover outra vez (a troca já pendente vale).
      const restoredPlan = ext.plan_before ?? null;
      const restoredCycle = ext.cycle_before ?? row.billing_cycle;
      const refundedPlan = PAID.has(row.plan) ? row.plan : null;
      const subscriptionActive = Boolean(subscriptionId) && row.asaas_subscription_id === subscriptionId
        && subscription?.deleted !== true && !SUBSCRIPTION_OVER.has(subscription?.status);
      const keepPending = PAID.has(row.pending_plan) && CYCLES.has(row.pending_plan_cycle);
      const schedule = subscriptionActive && refundedPlan && refundedPlan !== restoredPlan && !keepPending;
      controlDb.prepare(`UPDATE praxis_users SET paid_until = ?, plan = ?, billing_cycle = ?, plan_status = 'refunded', overdue_since = NULL,
        pending_plan = ?, pending_plan_cycle = ? WHERE id = ?`).run(
        ext.paid_until_before ?? null, restoredPlan, restoredCycle,
        schedule ? refundedPlan : row.pending_plan, schedule ? (row.billing_cycle === 'yearly' ? 'yearly' : 'monthly') : row.pending_plan_cycle,
        row.id,
      );
      return finish(eventId, 'processed', 'refund_undone', fields);
    }

    return finish(eventId, 'ignored', 'no_effect', fields);
  }

  function applySubscription(eventId, subscription) {
    const subscriptionId = safeId(subscription.id);
    const customerId = safeId(subscription.customer);
    const base = { subscription_id: subscriptionId, customer_id: customerId };
    const found = accountFor({ subscriptionId, customerId, externalReference: subscription.externalReference });
    if (!found.row) return finish(eventId, 'ignored', found.reason, base);
    const fields = { ...base, user_id: found.row.id };
    if (subscription.deleted === true || SUBSCRIPTION_OVER.has(subscription.status)) {
      controlDb.prepare(`UPDATE praxis_users SET plan_status = 'canceled', asaas_subscription_id = NULL, pending_plan = NULL,
        pending_plan_cycle = NULL WHERE id = ?`).run(found.row.id);
      return finish(eventId, 'processed', 'canceled', fields);
    }
    return finish(eventId, 'ignored', 'subscription_active', fields);
  }

  /** Rebusca e efeitos de um evento já reivindicado. */
  async function processEvent(eventId, eventType, ids) {
    try {
      if (eventType.startsWith('PAYMENT_')) {
        if (!ids.payment) return finish(eventId, 'ignored', 'missing_id');
        let payment;
        try {
          payment = await client.getPayment(ids.payment);
        } catch (err) {
          if (err instanceof AsaasError && err.kind === 'not_found') return finish(eventId, 'ignored', 'not_found', { payment_id: ids.payment });
          return failEvent(eventId, err);
        }
        let subscription = null;
        const subscriptionId = safeId(payment?.subscription);
        if (subscriptionId) {
          try {
            subscription = await client.getSubscription(subscriptionId);
          } catch (err) {
            if (!(err instanceof AsaasError && err.kind === 'not_found')) return failEvent(eventId, err);
          }
        }
        const applied = controlDb.transaction(() => applyPayment(eventId, payment ?? {}, subscription))();
        if (applied?.postAction?.cancelSubscriptionId) {
          try {
            await client.deleteSubscription(applied.postAction.cancelSubscriptionId);
          } catch (err) {
            if (!(err instanceof AsaasError && err.kind === 'not_found')) {
              log.warn(`[billing] cancelamento da assinatura antiga após anual falhou (${err instanceof AsaasError ? err.code : 'erro'}); enfileirado.`);
              try {
                controlDb.prepare(`INSERT INTO praxis_pending_billing_cancels (subscription_id, customer_id, created_at, attempts)
                  VALUES (?, NULL, ?, 0)`).run(applied.postAction.cancelSubscriptionId, iso(now()));
              } catch { /* melhor esforço */ }
            }
          }
        }
        if (applied?.postAction?.updateSubscription) {
          try {
            await client.updateSubscription(applied.postAction.updateSubscription.id, applied.postAction.updateSubscription.fields);
          } catch (err) {
            log.warn(`[billing] ajuste da assinatura mensal após upgrade falhou (${err instanceof AsaasError ? err.code : 'erro'}).`);
          }
        }
        return applied;
      }
      if (eventType.startsWith('SUBSCRIPTION_')) {
        if (!ids.subscription) return finish(eventId, 'ignored', 'missing_id');
        let subscription;
        try {
          subscription = await client.getSubscription(ids.subscription);
        } catch (err) {
          if (err instanceof AsaasError && err.kind === 'not_found') return finish(eventId, 'ignored', 'not_found', { subscription_id: ids.subscription });
          return failEvent(eventId, err);
        }
        return controlDb.transaction(() => applySubscription(eventId, subscription ?? {}))();
      }
      return finish(eventId, 'ignored', 'unsupported_event');
    } catch (err) {
      log.error(`[billing] evento ${eventId}: erro ao aplicar (${err?.code || err?.name || 'Error'})`);
      return failEvent(eventId, err);
    }
  }

  async function run(eventId, eventType, ids) {
    running.add(eventId);
    try {
      return await serialized(ids.customer ?? ids.subscription ?? `evento:${eventId}`, () => processEvent(eventId, eventType, ids));
    } finally {
      running.delete(eventId);
    }
  }

  async function handler(req, res) {
    res.set('Cache-Control', 'no-store');
    const cfg = config();
    if (!cfg.enabled) return res.status(503).json({ error: 'Cobrança desligada.', code: 'billing_disabled' });
    if (!webhookTokenMatches(req.get('asaas-access-token'), cfg.webhookToken)) {
      return res.status(401).json({ error: 'Token inválido.', code: 'invalid_token' });
    }
    const body = req.body;
    const valid = body && typeof body === 'object' && !Array.isArray(body)
      && typeof body.id === 'string' && body.id.length > 0 && body.id.length <= 128
      && typeof body.event === 'string' && /^[A-Z_]{1,64}$/.test(body.event);
    if (!valid) return res.status(400).json({ error: 'Evento inválido.', code: 'invalid_event' });
    const ids = idsFromBody(body);
    if (!claimEvent(body.id, body.event, ids)) return res.json({ received: true, duplicate: true });
    const result = await run(body.id, body.event, ids);
    return res.json({ received: true, status: result.status });
  }

  /** 12.6: reprocessa os `failed` vencidos (intervalo crescente). Sem cobrança ligada, não faz nada. */
  async function retryFailed() {
    if (!config().enabled) return 0;
    let done = 0;
    for (const event of q.due.all(iso(now()))) {
      if (!claimEvent(event.event_id, event.event_type, {})) continue;
      await run(event.event_id, event.event_type, {
        payment: event.payment_id, subscription: event.subscription_id, customer: event.customer_id,
      });
      done += 1;
    }
    return done;
  }

  return { handler, retryFailed, processEvent };
}
