/**
 * resolveAccess (FROZEN LF2/3 seção 4.1): direitos da conta como função pura das colunas de praxis_users
 * e do relógio. Nunca lê o último evento de cobrança: eventos chegam tarde, duas vezes e fora de ordem.
 * Relógio sempre injetado (`now` em ms ou Date). Sem enforcement, todo mundo segue com o acesso de hoje.
 */
import { ENTITLEMENTS, normalizePlan, planEntitlements, planRank } from './plans.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const PAID_PLANS = new Set(['pro', 'business']);
export const DEFAULT_GRACE_DAYS = 7;

function toMs(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

const isoOrNull = (ms) => (ms === null ? null : new Date(ms).toISOString());
const STATUSES = new Set(['active', 'trialing', 'past_due', 'canceled', 'refunded']);

function baseAccess(account, plan, enforced) {
  const pending = typeof account?.pending_plan === 'string' && account.pending_plan ? account.pending_plan : null;
  return {
    plan,
    effective_plan: plan,
    status: STATUSES.has(account?.plan_status) ? account.plan_status : 'active',
    enforced,
    entitlements: [],
    read_only: [],
    paid_until: account?.paid_until ?? null,
    trial_ends_at: account?.trial_ends_at ?? null,
    overdue_since: account?.overdue_since ?? null,
    grace_ends_at: null,
    pending_plan: pending,
    cancel_at_period_end: false,
    reason: null,
  };
}

/** Maior plano pago que a conta já teve (usado para preservar leitura ao descer Business → Pro → Free). */
function highestPaidPlanFor(account, currentPlan) {
  if (Number(account?.had_paid_plan) !== 1) return null;
  const recorded = PAID_PLANS.has(account?.highest_paid_plan) ? account.highest_paid_plan : null;
  const current = PAID_PLANS.has(currentPlan) ? currentPlan : null;
  if (recorded && current) return planRank(recorded) >= planRank(current) ? recorded : current;
  return recorded ?? current;
}

/** Direitos de um plano maior já pago que a conta perdeu ao descer (Business → Pro ou qualquer pago → Free). */
function lostEntitlements(account, effectivePlan, currentPlan) {
  const highest = highestPaidPlanFor(account, currentPlan);
  if (!highest || planRank(highest) <= planRank(effectivePlan)) return [];
  const active = new Set(planEntitlements(effectivePlan));
  return planEntitlements(highest).filter((id) => !active.has(id));
}

/**
 * @param {object} account linha de praxis_users (colunas da 2.1)
 * @param {{ now?: number|Date, enforcement?: boolean, graceDays?: number }} [options]
 */
export function resolveAccess(account, { now = Date.now(), enforcement = false, graceDays = DEFAULT_GRACE_DAYS } = {}) {
  const enforced = Boolean(enforcement);
  const nowMs = toMs(now) ?? Date.now();

  // 1. Titular: interno, tudo, sempre. Nunca muda por cobrança.
  if (account?.legacy_owner === true || Number(account?.legacy_owner) === 1) {
    return {
      ...baseAccess(null, 'interno', enforced),
      entitlements: [...ENTITLEMENTS],
      reason: 'legacy_owner',
    };
  }
  // 2. Demonstração: tudo (a demo já é desarmada por outras travas).
  if (account?.is_demo === true || Number(account?.is_demo) === 1) {
    return { ...baseAccess(null, 'demo', enforced), entitlements: [...ENTITLEMENTS], reason: 'demo' };
  }
  // 2.5. Founders: Business grátis sem prazo (por convite marcado pelo titular). Nunca expira por cobrança.
  if (account?.is_founder === true || Number(account?.is_founder) === 1) {
    return {
      ...baseAccess(account, 'business', enforced),
      plan: 'business',
      effective_plan: 'business',
      status: 'active',
      entitlements: planEntitlements('business'),
      read_only: [],
      paid_until: null,
      cancel_at_period_end: false,
      reason: 'founder',
    };
  }

  // 12.3: interno/demo gravado numa conta que não é titular nem demo vale como free.
  const plan = normalizePlan(account?.plan === 'interno' || account?.plan === 'demo' ? 'free' : account?.plan);
  const access = baseAccess(account, plan, enforced);
  const described = describe(account, access, nowMs, graceDays);

  // 3. Sem enforcement: o acesso de hoje (tudo); os demais campos descrevem o plano gravado.
  if (!enforced) return { ...described, entitlements: [...ENTITLEMENTS], read_only: [] };
  return described;
}

/** Regras 4 a 8 sobre o plano gravado. */
function describe(account, access, nowMs, graceDays) {
  const plan = access.plan;
  const trialEnds = toMs(account?.trial_ends_at);
  const paidUntil = toMs(account?.paid_until);
  const canceled = access.status === 'canceled';
  // 12.5: estorno/chargeback não tem fatura em aberto nem carência, como o cancelado.
  const refunded = access.status === 'refunded';
  const grace = Math.max(0, Number.isFinite(Number(graceDays)) ? Number(graceDays) : DEFAULT_GRACE_DAYS) * DAY_MS;

  // 4. Teste em andamento.
  if (access.status === 'trialing' && trialEnds !== null && nowMs < trialEnds) {
    return { ...access, entitlements: planEntitlements(plan), reason: 'trial' };
  }

  if (PAID_PLANS.has(plan) && paidUntil !== null) {
    // 5. Período pago no futuro (cancelar mantém até o fim do período).
    // Se a conta já teve plano maior (ex.: Business → Pro), módulos do plano anterior ficam em só leitura.
    if (nowMs < paidUntil) {
      return {
        ...access,
        entitlements: planEntitlements(plan),
        read_only: lostEntitlements(account, plan, plan),
        cancel_at_period_end: canceled,
        reason: canceled ? 'canceled_until_period_end' : 'paid',
      };
    }
    // 7 (12.12: antes das regras 5 e 6 quando now >= paid_until). Downgrade agendado vale a partir de
    // paid_until: o efetivo passa a ser o plano menor, e a carência e a queda passam a ser sobre ele.
    const pending = access.pending_plan;
    const downgrade = pending && PAID_PLANS.has(pending) && planRank(pending) < planRank(plan) ? pending : null;
    const periodPlan = downgrade ?? plan;
    if (canceled || refunded) {
      // Cancelado ou estornado não tem fatura em aberto: acabou o período, volta para Free, sem carência.
      return {
        ...access,
        effective_plan: 'free',
        entitlements: planEntitlements('free'),
        read_only: lostEntitlements(account, 'free', plan),
        reason: canceled ? 'canceled_expired' : 'refunded',
      };
    }
    const graceEnds = paidUntil + grace;
    // 6. Carência: direitos do plano, status past_due. Em downgrade agendado, direitos do plano anterior ficam em só leitura.
    if (nowMs < graceEnds) {
      return {
        ...access,
        effective_plan: periodPlan,
        status: 'past_due',
        entitlements: planEntitlements(periodPlan),
        read_only: lostEntitlements(account, periodPlan, plan),
        grace_ends_at: isoOrNull(graceEnds),
        reason: downgrade ? 'pending_downgrade_grace' : 'grace',
      };
    }
    return {
      ...access,
      effective_plan: 'free',
      status: 'past_due',
      entitlements: planEntitlements('free'),
      read_only: lostEntitlements(account, 'free', plan),
      grace_ends_at: isoOrNull(graceEnds),
      reason: 'grace_expired',
    };
  }

  // 8. Resto.
  return {
    ...access,
    effective_plan: 'free',
    entitlements: planEntitlements('free'),
    read_only: lostEntitlements(account, 'free', plan),
    reason: 'free',
  };
}

/** Resumo para GET /api/auth/me (6.8). */
export function summarizeAccess(access) {
  return {
    plan: access.plan,
    effective_plan: access.effective_plan,
    status: access.status,
    enforced: access.enforced,
    entitlements: access.entitlements,
    read_only: access.read_only,
  };
}

/** Resumo do próprio plano na exportação da conta (2.2): sem ids do Asaas, preço nem eventos. */
export function planExportSummary(account) {
  if (!account) return null;
  const access = resolveAccess(account, { enforcement: false });
  return {
    plan: access.plan,
    plan_status: access.status,
    billing_cycle: account.billing_cycle ?? null,
    paid_until: account.paid_until ?? null,
    trial_ends_at: account.trial_ends_at ?? null,
  };
}
