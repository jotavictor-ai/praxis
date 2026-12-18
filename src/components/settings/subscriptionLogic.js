/**
 * Regras puras de exibição e estados da tela de Assinatura (FROZEN seções 6 e 8).
 * Sem React e só imports relativos com extensão .js para rodar direto no Node.
 */
import { isDemoAccess, isFounderUser, isLegacyOwnerUser, planDisplayName } from '../../lib/planAccess.js';

const FORTALEZA_DATE = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Fortaleza',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

const BRL_FORMAT = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
});

const PLAN_RANK = Object.freeze({
  free: 0,
  pro: 1,
  business: 2,
});

export const BILLING_TYPES = Object.freeze([
  { id: 'PIX', label: 'Pix', hint: 'QR Code e código copia e cola' },
  { id: 'CREDIT_CARD', label: 'Cartão de crédito', hint: 'Você informa o cartão na página segura' },
  { id: 'BOLETO', label: 'Boleto', hint: 'Linha digitável e link do boleto' },
]);

/** Formata data ISO ou YYYY-MM-DD em dd/MM/yyyy no fuso America/Fortaleza. */
export function formatFortalezaDate(value) {
  if (!value) return '';
  const raw = String(value).trim();
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T12:00:00-03:00` : raw;
  const date = new Date(normalized);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = Object.fromEntries(
    FORTALEZA_DATE.formatToParts(date)
      .filter((p) => p.type !== 'literal')
      .map((p) => [p.type, p.value]),
  );
  if (!parts.day || !parts.month || !parts.year) return '';
  return `${parts.day}/${parts.month}/${parts.year}`;
}

/** Formata centavos inteiros em Real brasileiro. Retorna null se valor ausente. */
export function formatBrlCents(cents) {
  if (cents === null || cents === undefined || !Number.isFinite(Number(cents))) return null;
  const value = Number(cents);
  if (value === 0) return 'Grátis';
  return BRL_FORMAT.format(value / 100);
}

/** Calcula desconto percentual do anual sobre 12 mensalidades, sem inventar preço. */
export function yearlyDiscountPercent(prices) {
  const monthly = Number(prices?.monthly_cents);
  const yearly = Number(prices?.yearly_cents);
  if (!Number.isFinite(monthly) || !Number.isFinite(yearly) || monthly <= 0 || yearly <= 0) return null;
  const fullYear = monthly * 12;
  if (yearly >= fullYear) return null;
  const pct = Math.round(((fullYear - yearly) / fullYear) * 100);
  return pct > 0 ? pct : null;
}

/** Calcula economia em centavos do plano anual à vista sobre 12 mensalidades, sem hardcode. */
export function yearlySavingsCents(prices) {
  const monthly = Number(prices?.monthly_cents);
  const yearly = Number(prices?.yearly_cents);
  if (!Number.isFinite(monthly) || !Number.isFinite(yearly) || monthly <= 0 || yearly <= 0) return null;
  const savings = monthly * 12 - yearly;
  return savings > 0 ? savings : null;
}

/** Sanitiza imagem PNG base64 de QR Code Pix (rejeita SVG, URL externa ou conteúdo suspeito). */
export function safePixQrDataUrl(encodedImage) {
  if (typeof encodedImage !== 'string') return null;
  const trimmed = encodedImage.trim();
  if (!trimmed || trimmed.length > 500_000) return null;
  let b64 = trimmed;
  if (trimmed.startsWith('data:')) {
    const prefix = 'data:image/png;base64,';
    if (!trimmed.toLowerCase().startsWith(prefix)) return null;
    b64 = trimmed.slice(prefix.length).trim();
  }
  const clean = b64.replace(/\s+/g, '');
  if (!clean || !/^[A-Za-z0-9+/]+=*$/.test(clean)) return null;
  return `data:image/png;base64,${clean}`;
}

export function paymentMethodLabel(billingType) {
  const key = String(billingType || '').trim().toUpperCase();
  if (key === 'PIX') return 'Pix';
  if (key === 'CREDIT_CARD') return 'Cartão de crédito';
  if (key === 'BOLETO') return 'Boleto';
  return 'Pagamento';
}

export function paymentStatusMeta(status) {
  const key = String(status || '').trim().toUpperCase();
  if (key === 'CONFIRMED' || key === 'RECEIVED' || key === 'RECEIVED_IN_CASH') {
    return { label: 'Pago', tone: 'success', paid: true };
  }
  if (key === 'PENDING') {
    return { label: 'Aguardando', tone: 'warning', paid: false };
  }
  if (key === 'OVERDUE') {
    return { label: 'Em atraso', tone: 'danger', paid: false };
  }
  if (key === 'REFUNDED' || key === 'CHARGEBACK_REQUESTED' || key === 'REFUND_REQUESTED') {
    return { label: 'Estornado', tone: 'neutral', paid: false };
  }
  return { label: 'Registrado', tone: 'neutral', paid: false };
}

/** Fatura só abre se for https e do Asaas (asaas.com ou subdomínio), conforme a auditoria do Argos (I2). */
export function safeInvoiceUrl(url) {
  const clean = typeof url === 'string' ? url.trim() : '';
  let parsed;
  try { parsed = new URL(clean); } catch { return null; }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
  const host = parsed.hostname.toLowerCase();
  return host === 'asaas.com' || host.endsWith('.asaas.com') ? parsed.href : null;
}

export function cycleLabel(cycle) {
  const key = String(cycle || '').trim().toLowerCase();
  if (key === 'yearly') return 'Anual';
  if (key === 'monthly') return 'Mensal';
  return '';
}

export function planRankOf(planId) {
  return PLAN_RANK[String(planId || '').toLowerCase()] ?? 0;
}

/**
 * Resolve o estado principal da tela de Assinatura conforme tabela da seção 8 do FROZEN:
 * `'demo' | 'interno' | 'beta' | 'awaiting_payment' | 'past_due' | 'read_only' | 'canceled' | 'active' | 'free_billing'`
 */
export function deriveSubscriptionViewState({
  user = null,
  subscription = null,
  plansData = null,
  recentCheckout = null,
} = {}) {
  const access = subscription?.access || user?.access || null;

  if (isDemoAccess(user) || isDemoAccess(access)) return 'demo';
  if (isLegacyOwnerUser(user) || isLegacyOwnerUser(access)) return 'interno';
  if (isFounderUser(user) || subscription?.is_founder === true || access?.reason === 'founder') return 'founder';

  const billingEnabled = subscription?.billing_enabled ?? plansData?.billing_enabled ?? false;
  if (!billingEnabled) return 'beta';

  const effective = String(access?.effective_plan || access?.plan || 'free').toLowerCase();
  const status = String(access?.status || 'active').toLowerCase();
  const readOnly = Array.isArray(access?.read_only) ? access.read_only : [];

  const hasRecentPayment = Boolean(
    recentCheckout?.invoice_url || recentCheckout?.pix || recentCheckout?.boleto || recentCheckout?.payment_id,
  );
  if (hasRecentPayment && effective === 'free') return 'awaiting_payment';
  if (effective === 'free' && access?.pending_plan) return 'awaiting_payment';

  if (status === 'past_due' && effective !== 'free') return 'past_due';
  if (effective === 'free' && readOnly.length > 0) return 'read_only';
  if ((access?.cancel_at_period_end || status === 'canceled') && effective !== 'free') return 'canceled';
  if (effective === 'pro' || effective === 'business') return 'active';

  return 'free_billing';
}

/**
 * Classifica o tipo de troca de plano (upgrade vs downgrade vs ciclo) para texto do botão.
 */
export function describePlanAction({ targetPlanId, currentPlanId, targetCycle, currentCycle, viewState }) {
  const targetName = planDisplayName(targetPlanId);
  if (viewState === 'canceled' || viewState === 'read_only') {
    return `Reativar ${targetName}`;
  }
  if (viewState === 'active' || viewState === 'past_due') {
    if (targetPlanId === currentPlanId && targetCycle === currentCycle) return 'Plano atual';
    if (targetPlanId === currentPlanId) {
      return targetCycle === 'yearly' ? 'Mudar para anual' : 'Mudar para mensal';
    }
    // PCF-1: no anual, subir de plano é só no anual (a diferença é do tempo que falta no ano).
    if (currentCycle === 'yearly' && targetCycle === 'monthly' && planRankOf(targetPlanId) > planRankOf(currentPlanId)) {
      return `Subir para ${targetName} no anual`;
    }
    return planRankOf(targetPlanId) > planRankOf(currentPlanId)
      ? `Subir para ${targetName}`
      : `Mudar para ${targetName}`;
  }
  return `Assinar ${targetName}`;
}
