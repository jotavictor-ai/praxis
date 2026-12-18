import React, { useEffect, useId, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  Check,
  Clock,
  CreditCard,
  Crown,
  ExternalLink,
  Loader2,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { useAuth } from '@/lib/AuthContext';
import { failureMessage } from '@/lib/apiFailure';
import { formatCpfCnpj, validateCpfCnpj } from '@/lib/cpfCnpj';
import { isDemoUser } from '@/lib/demoUser';
import { motionTransition } from '@/lib/motion';
import { isLegacyOwnerUser, planDisplayName, summarizeReadOnlyAccess } from '@/lib/planAccess';
import { buildSectionRead } from '@/lib/readState';
import { SectionRead } from '@/components/shared/SectionRead';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  BILLING_TYPES,
  cycleLabel,
  deriveSubscriptionViewState,
  describePlanAction,
  formatBrlCents,
  formatFortalezaDate,
  planRankOf,
  safeInvoiceUrl,
  yearlyDiscountPercent,
  yearlySavingsCents,
} from '@/components/settings/subscriptionLogic';
import { PaymentsHistoryCard, PendingPaymentPanel } from '@/components/settings/PaymentDetailsPanel';
import { cn } from '@/lib/utils';

const PLANS_KEY = ['billing', 'plans'];
const SUB_KEY = ['billing', 'subscription'];
const PAYMENTS_KEY = ['billing', 'payments'];

function makeIdempotencyKey(prefix) {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${prefix}-${crypto.randomUUID()}`;
    }
  } catch {
    // Fallback abaixo.
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function SubscriptionSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-busy="true" aria-label="Carregando assinatura">
      <Skeleton className="h-28 w-full rounded-2xl" />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Skeleton className="h-64 w-full rounded-2xl" />
        <Skeleton className="h-64 w-full rounded-2xl" />
        <Skeleton className="h-64 w-full rounded-2xl" />
      </div>
    </div>
  );
}

function PlanPriceDisplay({ plan, cycle, pricesVisible, reduced }) {
  if (!pricesVisible || !plan?.prices) return null;

  const isYearly = cycle === 'yearly';
  const cents = isYearly ? plan.prices.yearly_cents : plan.prices.monthly_cents;
  const formatted = formatBrlCents(cents);
  if (!formatted) return null;

  const isFree = Number(cents) === 0;
  const monthlyEquivalent = isYearly && Number(cents) > 0
    ? formatBrlCents(Math.round(Number(cents) / 12))
    : null;
  const savingsCents = isYearly ? yearlySavingsCents(plan.prices) : null;
  const savingsFormatted = savingsCents ? formatBrlCents(savingsCents) : null;
  const discount = isYearly ? yearlyDiscountPercent(plan.prices) : null;
  const transition = motionTransition('feedback', reduced);

  return (
    <div className="mt-3 min-h-[68px]" data-testid={`plan-price-${plan.id}`}>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={`${plan.id}-${cycle}`}
          initial={reduced ? false : { opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
          transition={transition}
          className="space-y-1.5"
        >
          <div className="flex flex-wrap items-baseline gap-1.5">
            <span className="font-display text-3xl font-bold tracking-[-0.03em] tabular-nums text-foreground">
              {formatted}
            </span>
            {!isFree ? (
              <span className="text-xs font-medium text-muted-foreground">
                {isYearly ? '/ano, à vista' : '/mês'}
              </span>
            ) : null}
          </div>
          {monthlyEquivalent ? (
            <div className="space-y-1">
              <p className="text-xs tabular-nums text-muted-foreground">
                Pagamento único; dá {monthlyEquivalent} por mês
              </p>
              {savingsFormatted ? (
                <p className="flex flex-wrap items-center gap-1.5 text-xs tabular-nums">
                  <span
                    data-testid={`plan-savings-${plan.id}`}
                    className="inline-flex items-center rounded-full border border-success/30 bg-success/12 px-2.5 py-0.5 text-[11px] font-medium text-success-foreground"
                  >
                    Economize {savingsFormatted}
                  </span>
                  {discount ? (
                    <span className="text-[11px] text-muted-foreground">
                      ({discount}% menos)
                    </span>
                  ) : null}
                </p>
              ) : null}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              {isFree ? 'Sem cobrança mensal' : 'Cobrança mensal'}
            </p>
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

function CheckoutDialog({
  open,
  onOpenChange,
  plan,
  cycle,
  pricesVisible,
  onSuccess,
}) {
  const docInputId = useId();
  const docErrorId = useId();
  const [cpfCnpj, setCpfCnpj] = useState('');
  const [billingType, setBillingType] = useState('PIX');
  const [docError, setDocError] = useState('');
  const [serverError, setServerError] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => makeIdempotencyKey('chk'));

  useEffect(() => {
    if (open) {
      setDocError('');
      setServerError('');
      setIdempotencyKey(makeIdempotencyKey('chk'));
    } else {
      // Dado pessoal mínimo: limpa o documento ao fechar o diálogo (FROZEN 1.5).
      setCpfCnpj('');
    }
  }, [open, plan?.id, cycle]);

  const checkoutMutation = useMutation({
    mutationFn: ({ payload, key }) => praxisApi.billing.checkout(payload, { idempotencyKey: key }),
    onSuccess: (data, { payload }) => {
      setCpfCnpj('');
      onSuccess?.({
        payment_id: data?.payment_id || null,
        billing_type: data?.billing_type || payload.billing_type,
        value_cents: data?.value_cents ?? null,
        due_date: data?.due_date || null,
        invoice_url: data?.invoice_url || null,
        pix: data?.pix || null,
        boleto: data?.boleto || null,
        subscription_status: data?.subscription_status || 'awaiting_payment',
        plan: payload.plan,
        cycle: payload.cycle,
      });
      onOpenChange(false);
    },
    onError: (err) => {
      setServerError(failureMessage(err, 'Não deu para iniciar o pagamento agora. Tente de novo.'));
    },
  });

  if (!plan) return null;

  const planName = plan.name || planDisplayName(plan.id);
  const priceCents = pricesVisible && plan.prices
    ? (cycle === 'yearly' ? plan.prices.yearly_cents : plan.prices.monthly_cents)
    : null;
  const priceText = formatBrlCents(priceCents);

  const handleSubmit = (event) => {
    event.preventDefault();
    if (checkoutMutation.isPending) return;
    setServerError('');
    const check = validateCpfCnpj(cpfCnpj);
    if (!check.valid) {
      setDocError(check.error || 'CPF ou CNPJ inválido.');
      return;
    }
    setDocError('');
    checkoutMutation.mutate({
      payload: {
        plan: plan.id,
        cycle,
        billing_type: billingType,
        cpf_cnpj: check.digits,
      },
      key: idempotencyKey,
    });
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!checkoutMutation.isPending) onOpenChange(next); }}>
      <DialogContent
        data-testid="subscription-checkout-dialog"
        className="max-h-[90dvh] max-w-[calc(100vw-2rem)] overflow-x-hidden overflow-y-auto rounded-2xl border-white/10 bg-card [scrollbar-width:none] sm:max-w-md [&::-webkit-scrollbar]:hidden"
      >
        <DialogHeader>
          <DialogTitle>Assinar {planName}</DialogTitle>
          <DialogDescription>
            {priceText
              ? cycle === 'yearly'
                ? `Plano ${planName} anual por ${priceText} em pagamento único à vista, sem parcelamento.`
                : `Plano ${planName} mensal por ${priceText}. Informe seus dados para gerar a cobrança.`
              : `Plano ${planName} (${cycleLabel(cycle).toLowerCase()}). Informe seus dados para gerar a cobrança.`}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <Label htmlFor={docInputId} className="text-sm font-medium text-foreground">
              CPF ou CNPJ
            </Label>
            <Input
              id={docInputId}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              spellCheck={false}
              value={cpfCnpj}
              disabled={checkoutMutation.isPending}
              aria-invalid={Boolean(docError)}
              aria-describedby={docError ? docErrorId : undefined}
              placeholder="000.000.000-00"
              onChange={(event) => {
                setCpfCnpj(formatCpfCnpj(event.target.value));
                if (docError) setDocError('');
                if (serverError) setServerError('');
              }}
              className="h-11 bg-background/70 text-base tabular-nums sm:text-sm"
            />
            {docError ? (
              <p id={docErrorId} role="alert" className="text-xs font-medium text-destructive">
                {docError}
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                Usado apenas para emitir sua cobrança. Não fica guardado no seu perfil.
              </p>
            )}
          </div>

          <fieldset className="space-y-2" disabled={checkoutMutation.isPending}>
            <legend className="text-sm font-medium text-foreground">Forma de pagamento</legend>
            <div className="grid grid-cols-1 gap-2">
              {BILLING_TYPES.map((option) => {
                const selected = billingType === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    data-billing-type={option.id}
                    onClick={() => {
                      setBillingType(option.id);
                      setIdempotencyKey(makeIdempotencyKey('chk'));
                    }}
                    className={cn(
                      'flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-[border-color,background-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                      selected
                        ? 'border-primary/60 bg-primary/12'
                        : 'border-border bg-background/40 hover:border-white/20',
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-foreground">{option.label}</span>
                      <span className="block text-xs text-muted-foreground">{option.hint}</span>
                    </span>
                    <span
                      aria-hidden="true"
                      className={cn(
                        'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border',
                        selected ? 'border-primary bg-primary text-primary-foreground' : 'border-border',
                      )}
                    >
                      {selected ? <Check className="h-3 w-3 stroke-[2.75]" /> : null}
                    </span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          {serverError ? (
            <div role="alert" className="rounded-xl border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-sm text-foreground">
              {serverError}
            </div>
          ) : null}

          <DialogFooter className="gap-2 pt-1 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              shape="pill"
              disabled={checkoutMutation.isPending}
              onClick={() => onOpenChange(false)}
              className="min-h-11"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              shape="pill"
              disabled={checkoutMutation.isPending}
              className="min-h-11 px-5 font-semibold"
            >
              {checkoutMutation.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Gerando cobrança…</span>
                </>
              ) : (
                <>
                  <span>Gerar cobrança</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function SubscriptionCard({ standalone = false, highlightPlan = null }) {
  const { user, updateUserAccess } = useAuth();
  const queryClient = useQueryClient();
  const prefersReducedMotion = Boolean(useReducedMotion());

  const isDemo = isDemoUser(user);
  const isOwner = isLegacyOwnerUser(user);

  const [cycle, setCycle] = useState('monthly');
  const [checkoutPlan, setCheckoutPlan] = useState(null);
  const [recentCheckout, setRecentCheckout] = useState(null);
  const [changeNotice, setChangeNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [refreshStatus, setRefreshStatus] = useState('');
  const [cancelStep, setCancelStep] = useState(0); // 0 fechado | 1 aviso | 2 confirmação final

  const plansQuery = useQuery({
    queryKey: PLANS_KEY,
    queryFn: () => praxisApi.billing.plans(),
    enabled: !isDemo,
    retry: false,
    staleTime: 60_000,
  });

  const subscriptionQuery = useQuery({
    queryKey: SUB_KEY,
    queryFn: () => praxisApi.billing.subscription(),
    enabled: !isDemo,
    retry: false,
    staleTime: 15_000,
  });

  const subscription = subscriptionQuery.data || null;
  const plansData = plansQuery.data || null;

  const billingEnabledEarly = Boolean(subscription?.billing_enabled ?? plansData?.billing_enabled);
  const isFounderEarly = Boolean(user?.is_founder || subscription?.is_founder || subscription?.access?.reason === 'founder');

  const paymentsQuery = useQuery({
    queryKey: PAYMENTS_KEY,
    queryFn: () => praxisApi.billing.payments(),
    enabled: !isDemo && !isOwner && !isFounderEarly && billingEnabledEarly,
    retry: false,
    staleTime: 30_000,
  });

  // Mantém o ciclo inicial coerente com o ciclo atual da assinatura quando existir.
  useEffect(() => {
    if (subscription?.cycle === 'yearly' || subscription?.cycle === 'monthly') {
      setCycle(subscription.cycle);
    }
  }, [subscription?.cycle]);

  const changeMutation = useMutation({
    mutationFn: (payload) => praxisApi.billing.change(payload, { idempotencyKey: makeIdempotencyKey('chg') }),
    onSuccess: (data, variables) => {
      setActionError('');
      const targetName = planDisplayName(variables.plan);
      if (data?.scheduled === 'now_after_payment') {
        setChangeNotice(`Troca para ${targetName} iniciada. Assim que o pagamento cair, seu plano liga sozinho.`);
        if (data?.payment_id || data?.invoice_url || data?.pix || data?.boleto) {
          setRecentCheckout({
            payment_id: data?.payment_id || null,
            billing_type: data?.billing_type || variables.billing_type || null,
            value_cents: data?.value_cents ?? null,
            due_date: data?.due_date || null,
            invoice_url: data?.invoice_url || null,
            pix: data?.pix || null,
            boleto: data?.boleto || null,
            plan: variables.plan,
            cycle: variables.cycle,
          });
        }
      } else {
        setRecentCheckout(null);
        setChangeNotice(`Troca para ${targetName} agendada para o fim do período atual.`);
      }
      if (data?.access) {
        updateUserAccess?.(data.access);
        queryClient.setQueryData(SUB_KEY, (old) => (old ? { ...old, access: data.access } : old));
      }
      queryClient.invalidateQueries({ queryKey: SUB_KEY });
      queryClient.invalidateQueries({ queryKey: PAYMENTS_KEY });
    },
    onError: (err) => {
      setActionError(failureMessage(err, 'Não deu para trocar de plano agora. Tente de novo.'));
    },
  });

  const cancelMutation = useMutation({
    mutationFn: () => praxisApi.billing.cancel(),
    onSuccess: (data) => {
      setActionError('');
      setCancelStep(0);
      const until = formatFortalezaDate(data?.access?.paid_until || subscription?.access?.paid_until);
      setChangeNotice(
        until
          ? `Assinatura cancelada. Seu plano segue liberado até ${until}.`
          : 'Assinatura cancelada.',
      );
      if (data?.access) {
        updateUserAccess?.(data.access);
        queryClient.setQueryData(SUB_KEY, (old) => (old ? { ...old, access: data.access, can_cancel: false } : old));
      }
      queryClient.invalidateQueries({ queryKey: SUB_KEY });
    },
    onError: (err) => {
      setCancelStep(0);
      setActionError(failureMessage(err, 'Não deu para cancelar agora. Tente de novo.'));
    },
  });

  const handleAlreadyPaid = async () => {
    setActionError('');
    setRefreshStatus('');
    const result = await subscriptionQuery.refetch();
    queryClient.invalidateQueries({ queryKey: PAYMENTS_KEY });
    const freshAccess = result?.data?.access;
    if (freshAccess) updateUserAccess?.(freshAccess);
    if (freshAccess && freshAccess.effective_plan !== 'free' && freshAccess.status === 'active' && !freshAccess.pending_plan) {
      setRecentCheckout(null);
      setRefreshStatus(`Plano ${planDisplayName(freshAccess.effective_plan)} ativo na sua conta.`);
    } else {
      setRefreshStatus('Estado conferido. Assim que o pagamento cair, seu plano liga sozinho.');
    }
  };

  const viewState = useMemo(
    () => deriveSubscriptionViewState({ user, subscription, plansData, recentCheckout }),
    [user, subscription, plansData, recentCheckout],
  );

  const read = buildSectionRead([plansQuery, subscriptionQuery]);
  const access = subscription?.access || user?.access || null;
  const plans = Array.isArray(plansData?.plans) ? plansData.plans : [];
  const pricesVisible = Boolean(plansData?.prices_visible);
  const hasAnyPrice = pricesVisible && plans.some((p) => p?.prices != null);
  const billingEnabled = Boolean(subscription?.billing_enabled ?? plansData?.billing_enabled);

  const effectivePlanId = String(access?.effective_plan || access?.plan || 'free').toLowerCase();
  const effectivePlanName = planDisplayName(effectivePlanId);
  const pendingPlanId = recentCheckout?.plan || access?.pending_plan || null;
  const pendingPlanName = pendingPlanId ? planDisplayName(pendingPlanId) : '';
  const activePendingPayment = recentCheckout?.payment_id || recentCheckout?.pix || recentCheckout?.boleto || recentCheckout?.invoice_url
    ? recentCheckout
    : (subscription?.pending_payment || null);
  const invoiceHref = safeInvoiceUrl(activePendingPayment?.invoice_url || subscription?.invoice_url);
  const paymentsList = Array.isArray(paymentsQuery.data?.payments) ? paymentsQuery.data.payments : [];
  const showPaymentsSection = billingEnabled
    && (paymentsList.length > 0 || paymentsQuery.isLoading || paymentsQuery.isError || ['active', 'past_due', 'canceled', 'read_only'].includes(viewState));
  const nextDueFormatted = formatFortalezaDate(subscription?.next_due_date || access?.paid_until);
  const paidUntilFormatted = formatFortalezaDate(access?.paid_until);
  const graceEndsFormatted = formatFortalezaDate(access?.grace_ends_at);
  const readOnlySummary = useMemo(() => summarizeReadOnlyAccess(access), [access]);

  if (isDemo) {
    return (
      <Card
        role="region"
        aria-labelledby="titulo-assinatura"
        data-testid="subscription-card"
        data-subscription-state="demo"
        className="praxis-panel min-w-0"
      >
        <CardHeader className="pb-3">
          <CardTitle id="titulo-assinatura" className="flex items-center gap-2 text-base">
            <CreditCard className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>Assinatura</span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm leading-relaxed text-muted-foreground">
            A conta de demonstração não usa assinatura. Crie sua própria conta para escolher um plano.
          </p>
        </CardContent>
      </Card>
    );
  }

  // Titular (conta principal): estado curto e sem botões de compra (FROZEN § 8).
  if (isOwner || viewState === 'interno') {
    return (
      <Card
        role="region"
        aria-labelledby="titulo-assinatura"
        data-testid="subscription-card"
        data-subscription-state="interno"
        className="praxis-panel min-w-0 border-primary/25"
      >
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle id="titulo-assinatura" className="flex items-center gap-2 text-base">
              <Crown className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Assinatura</span>
            </CardTitle>
            <StatusBadge tone="gold" icon={ShieldCheck}>Conta principal</StatusBadge>
          </div>
        </CardHeader>
        <CardContent className="space-y-2">
          <p className="text-base font-semibold text-foreground" data-testid="subscription-owner-banner">
            Conta principal · tudo liberado
          </p>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Todos os módulos e recursos da Praxis ficam sempre liberados nesta conta, sem cobrança.
          </p>
        </CardContent>
      </Card>
    );
  }

  // Founders: Business grátis sem prazo, sem botões de cobrança (Fase F Unidade 4).
  if (viewState === 'founder') {
    return (
      <Card
        role="region"
        aria-labelledby="titulo-assinatura"
        data-testid="subscription-card"
        data-subscription-state="founder"
        className="praxis-panel min-w-0 border-primary/30 bg-primary/[0.04]"
      >
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle id="titulo-assinatura" className="flex items-center gap-2 text-base">
              <Crown className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Assinatura</span>
            </CardTitle>
            <StatusBadge tone="gold" icon={Sparkles}>Founders</StatusBadge>
          </div>
        </CardHeader>
        <CardContent className="space-y-2">
          <p className="text-base font-semibold text-foreground" data-testid="subscription-founder-banner">
            Founders · tudo liberado
          </p>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Seu convite Founders garante o plano Business completo sem cobrança e sem prazo de vencimento.
          </p>
        </CardContent>
      </Card>
    );
  }

  const openCheckoutForPlanId = (planId) => {
    const found = plans.find((p) => p.id === planId) || { id: planId, name: planDisplayName(planId), prices: null };
    setActionError('');
    setChangeNotice('');
    setCheckoutPlan(found);
  };

  const handlePlanButtonClick = (plan) => {
    setActionError('');
    setChangeNotice('');
    if (viewState === 'active' || viewState === 'past_due') {
      if (subscription?.can_change === false) return;
      // PCF-1: no anual, subir de plano é sempre no anual (o servidor recusa o mensal).
      const upgradeFromYearly = subscription?.cycle === 'yearly' && planRankOf(plan.id) > planRankOf(effectivePlanId);
      changeMutation.mutate({ plan: plan.id, cycle: upgradeFromYearly ? 'yearly' : cycle });
      return;
    }
    setCheckoutPlan(plan);
  };

  const showPlanActions = billingEnabled && viewState !== 'beta' && viewState !== 'awaiting_payment';

  return (
    <div
      className={cn('min-w-0 space-y-5', !standalone && 'space-y-4')}
      data-testid="subscription-card"
      data-subscription-state={viewState}
    >
      <SectionRead read={read} what="a assinatura" loading={<SubscriptionSkeleton />}>
        {/* 1. Cartão de estado atual (sem card aninhado) */}
        <Card
          className={cn(
            'praxis-panel min-w-0',
            (viewState === 'past_due' || viewState === 'awaiting_payment') && 'border-warning/40 bg-warning/[0.06]',
            (viewState === 'beta' || viewState === 'read_only') && 'border-primary/30 bg-primary/[0.05]',
          )}
        >
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle id="titulo-assinatura" className="flex items-center gap-2 text-base">
                <CreditCard className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>{standalone ? 'Situação da conta' : 'Assinatura'}</span>
              </CardTitle>
              <div className="flex flex-wrap items-center gap-2">
                {viewState === 'beta' ? <StatusBadge tone="gold">Beta</StatusBadge> : null}
                {viewState === 'awaiting_payment' ? (
                  <StatusBadge tone="warning" icon={Clock}>Aguardando pagamento</StatusBadge>
                ) : null}
                {viewState === 'active' ? (
                  <StatusBadge tone="success" dot>
                    {access?.status === 'trialing' ? 'Período de teste' : 'Ativo'}
                  </StatusBadge>
                ) : null}
                {viewState === 'past_due' ? (
                  <StatusBadge tone="warning" icon={AlertTriangle}>Em carência</StatusBadge>
                ) : null}
                {viewState === 'read_only' ? (
                  <StatusBadge tone="warning">Só leitura</StatusBadge>
                ) : null}
                {viewState === 'canceled' ? (
                  <StatusBadge tone="neutral">Cancelado</StatusBadge>
                ) : null}
                {viewState === 'free_billing' ? (
                  <StatusBadge tone="neutral">Plano Free</StatusBadge>
                ) : null}
              </div>
            </div>
          </CardHeader>

          <CardContent className="space-y-3.5 pt-1">
            {/* Estado BETA (billing_enabled: false) */}
            {viewState === 'beta' ? (
              <div className="space-y-1" data-testid="subscription-beta-banner">
                <p className="text-sm font-semibold text-foreground">
                  Plano atual: {effectivePlanName}
                </p>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  A assinatura ainda não está aberta. No beta, quem tem convite usa tudo sem pagar.
                </p>
              </div>
            ) : null}

            {/* Estado FREE com cobrança */}
            {viewState === 'free_billing' ? (
              <div className="space-y-1">
                <p className="text-sm font-semibold text-foreground">Plano atual: Free</p>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  Escolha um plano abaixo para liberar voz, conexões de IA ou os módulos de trabalho.
                </p>
              </div>
            ) : null}

            {/* Estado AGUARDANDO PAGAMENTO */}
            {viewState === 'awaiting_payment' ? (
              <div data-testid="subscription-awaiting-banner" className="space-y-3.5">
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-foreground">
                    {pendingPlanName ? `Plano ${pendingPlanName} aguardando pagamento` : 'Aguardando pagamento'}
                  </p>
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    Assim que o pagamento cair, seu plano liga sozinho.
                  </p>
                </div>

                <PendingPaymentPanel
                  payment={activePendingPayment}
                  fallbackInvoiceUrl={invoiceHref}
                  onAlreadyPaid={handleAlreadyPaid}
                  isRefreshing={subscriptionQuery.isFetching}
                  refreshStatus={refreshStatus}
                />
              </div>
            ) : null}

            {/* Estado PAST_DUE (em carência) */}
            {viewState === 'past_due' ? (
              <div role="alert" data-testid="subscription-past-due-banner" className="space-y-3.5">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning-foreground" aria-hidden="true" />
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-semibold text-foreground">
                      Pagamento em aberto no plano {effectivePlanName}
                    </p>
                    <p className="text-sm leading-relaxed text-warning-foreground">
                      {graceEndsFormatted
                        ? `Seu acesso continua liberado até ${graceEndsFormatted}. Regularize a fatura para evitar a volta para o Free.`
                        : 'Regularize a fatura para manter seu plano ativo.'}
                    </p>
                  </div>
                </div>

                <PendingPaymentPanel
                  payment={activePendingPayment}
                  fallbackInvoiceUrl={invoiceHref}
                  onAlreadyPaid={handleAlreadyPaid}
                  isRefreshing={subscriptionQuery.isFetching}
                  refreshStatus={refreshStatus}
                  compact
                />
              </div>
            ) : null}

            {/* Estado READ_ONLY (caiu para Free após carência) */}
            {viewState === 'read_only' && readOnlySummary ? (
              <div role="alert" data-testid="subscription-readonly-banner" className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm leading-relaxed text-foreground">
                  Seus dados de {readOnlySummary.modulesText} estão guardados e visíveis; para editar de novo, reative o {readOnlySummary.planName}.
                </p>
                {billingEnabled ? (
                  <Button
                    type="button"
                    shape="pill"
                    onClick={() => openCheckoutForPlanId(readOnlySummary.requiredPlan)}
                    className="min-h-11 shrink-0 px-5 font-semibold"
                  >
                    <span>Reativar {readOnlySummary.planName}</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Button>
                ) : null}
              </div>
            ) : null}

            {/* Estado CANCELADO COM PERÍODO */}
            {viewState === 'canceled' ? (
              <div
                data-testid="subscription-canceled-banner"
                className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-semibold text-foreground">
                    {paidUntilFormatted
                      ? `Cancelado · liberado até ${paidUntilFormatted}`
                      : 'Cancelado'}
                  </p>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Seu plano {effectivePlanName} continua funcionando até essa data. Se quiser continuar, basta reativar.
                  </p>
                </div>
                {billingEnabled ? (
                  <Button
                    type="button"
                    shape="pill"
                    onClick={() => openCheckoutForPlanId(effectivePlanId === 'business' ? 'business' : 'pro')}
                    className="min-h-11 shrink-0 px-5 font-semibold"
                  >
                    <span>Reativar</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Button>
                ) : null}
              </div>
            ) : null}

            {/* Estado ATIVO */}
            {viewState === 'active' ? (
              <div className="space-y-3.5" data-testid="subscription-active-banner">
                <div className="grid grid-cols-1 divide-y divide-white/[0.07] rounded-xl border border-white/[0.07] bg-background/40 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                  <div className="px-4 py-3">
                    <p className="text-xs text-muted-foreground">Plano atual</p>
                    <p className="mt-0.5 font-display text-lg font-semibold text-foreground">
                      {effectivePlanName}
                    </p>
                  </div>
                  <div className="px-4 py-3">
                    <p className="text-xs text-muted-foreground">Ciclo</p>
                    <p className="mt-0.5 text-sm font-semibold text-foreground">
                      {cycleLabel(subscription?.cycle) || 'Mensal'}
                    </p>
                  </div>
                  <div className="px-4 py-3">
                    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{subscription?.cycle === 'yearly' ? 'Válido até' : 'Próxima cobrança'}</span>
                    </p>
                    <p className="mt-0.5 text-sm font-semibold tabular-nums text-foreground">
                      {nextDueFormatted || 'Sem cobrança agendada'}
                    </p>
                  </div>
                </div>

                {/* Troca pendente (upgrade aguardando pagamento da diferença ou downgrade agendado) */}
                {access?.pending_plan ? (
                  <div className="space-y-3 rounded-xl border border-primary/30 bg-primary/[0.07] p-3.5">
                    <p className="text-sm text-foreground">
                      {planRankOf(access.pending_plan) > planRankOf(effectivePlanId) || (access.pending_plan === effectivePlanId && recentCheckout?.cycle === 'yearly')
                        ? `Troca para ${planDisplayName(access.pending_plan)} aguardando pagamento da diferença.`
                        : `Troca para ${planDisplayName(access.pending_plan)} agendada para ${paidUntilFormatted || 'o fim do período'}.`}
                    </p>
                    {(planRankOf(access.pending_plan) > planRankOf(effectivePlanId) || (access.pending_plan === effectivePlanId && recentCheckout?.cycle === 'yearly')) ? (
                      <PendingPaymentPanel
                        payment={activePendingPayment}
                        fallbackInvoiceUrl={invoiceHref}
                        onAlreadyPaid={handleAlreadyPaid}
                        isRefreshing={subscriptionQuery.isFetching}
                        refreshStatus={refreshStatus}
                        compact
                      />
                    ) : null}
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  {invoiceHref && !(access?.pending_plan && (planRankOf(access.pending_plan) > planRankOf(effectivePlanId) || (access.pending_plan === effectivePlanId && recentCheckout?.cycle === 'yearly'))) ? (
                    <Button asChild variant="outline" shape="pill" className="min-h-11 px-4">
                      <a href={invoiceHref} target="_blank" rel="noopener noreferrer" data-testid="subscription-invoice-link">
                        <span>Ver fatura</span>
                        <ExternalLink className="h-4 w-4" aria-hidden="true" />
                      </a>
                    </Button>
                  ) : <span />}

                  {subscription?.can_cancel !== false ? (
                    <Button
                      type="button"
                      variant="ghost"
                      shape="pill"
                      disabled={cancelMutation.isPending}
                      onClick={() => setCancelStep(1)}
                      className="min-h-11 px-4 text-destructive hover:bg-destructive/10 hover:text-destructive"
                    >
                      Cancelar assinatura
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : null}

            {/* Mensagens de retorno de troca/cancelamento */}
            {changeNotice ? (
              <p
                role="status"
                aria-live="polite"
                data-testid="subscription-action-notice"
                className="rounded-xl border border-success/30 bg-success/10 px-3.5 py-2.5 text-sm font-medium text-success-foreground"
              >
                {changeNotice}
              </p>
            ) : null}

            {actionError ? (
              <div
                role="alert"
                className="rounded-xl border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-sm text-foreground"
              >
                {actionError}
              </div>
            ) : null}
          </CardContent>
        </Card>

        {/* 2. Comparação dos planos */}
        {plans.length > 0 ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="praxis-card-title text-base text-foreground sm:text-lg">
                  {viewState === 'active' ? 'Trocar plano' : 'Compare os planos'}
                </h3>
                <p className="text-xs text-muted-foreground">
                  {viewState === 'beta'
                    ? (hasAnyPrice
                      ? 'Estes são os preços. A cobrança só começa quando as assinaturas abrirem.'
                      : 'Veja o que cada plano inclui quando as assinaturas abrirem.')
                    : 'Sem fidelidade. Você muda ou cancela quando quiser.'}
                </p>
              </div>

              {hasAnyPrice ? (
                <div
                  role="radiogroup"
                  aria-label="Ciclo de cobrança"
                  className="inline-flex items-center rounded-full border border-border bg-background/60 p-1"
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={cycle === 'monthly'}
                    onClick={() => setCycle('monthly')}
                    className={cn(
                      'inline-flex min-h-11 items-center rounded-full px-4 text-xs font-semibold transition-[background-color,color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                      cycle === 'monthly'
                        ? 'bg-primary text-primary-foreground'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    Mensal
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={cycle === 'yearly'}
                    onClick={() => setCycle('yearly')}
                    className={cn(
                      'inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 text-xs font-semibold transition-[background-color,color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                      cycle === 'yearly'
                        ? 'bg-primary text-primary-foreground'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <span>Anual</span>
                  </button>
                </div>
              ) : null}
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {plans.map((plan) => {
                const isRecommended = plan.id === 'pro';
                const isHighlighted = highlightPlan ? plan.id === highlightPlan : isRecommended;
                const isCurrentPlan = viewState !== 'read_only'
                  && viewState !== 'canceled'
                  && effectivePlanId === plan.id
                  && (viewState !== 'active' || !subscription?.cycle || subscription.cycle === cycle);
                const isPaidPlan = plan.id === 'pro' || plan.id === 'business';
                const canClickAction = showPlanActions
                  && isPaidPlan
                  && !isCurrentPlan
                  && !(viewState === 'active' && subscription?.can_change === false);

                const actionLabel = describePlanAction({
                  targetPlanId: plan.id,
                  currentPlanId: effectivePlanId,
                  targetCycle: cycle,
                  currentCycle: subscription?.cycle || null,
                  viewState,
                });

                return (
                  <Card
                    key={plan.id}
                    data-testid={`plan-card-${plan.id}`}
                    className={cn(
                      'praxis-panel flex min-w-0 flex-col justify-between',
                      isHighlighted && 'border-primary/45 praxis-glow-gold',
                    )}
                  >
                    <CardHeader className="space-y-2 pb-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <CardTitle className="text-lg">{plan.name || planDisplayName(plan.id)}</CardTitle>
                        {isRecommended ? (
                          <StatusBadge tone="gold" icon={Sparkles}>Recomendado</StatusBadge>
                        ) : effectivePlanId === plan.id && viewState !== 'read_only' ? (
                          <StatusBadge tone="neutral">Seu plano</StatusBadge>
                        ) : null}
                      </div>
                      {plan.tagline ? (
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          {plan.tagline}
                        </p>
                      ) : null}
                      <PlanPriceDisplay
                        plan={plan}
                        cycle={cycle}
                        pricesVisible={pricesVisible}
                        reduced={prefersReducedMotion}
                      />
                    </CardHeader>

                    <CardContent className="flex flex-1 flex-col justify-between gap-5 pt-2">
                      <ul className="space-y-2.5 border-t border-white/[0.06] pt-4">
                        {(plan.highlights || []).map((item) => (
                          <li key={item} className="flex items-start gap-2.5 text-sm leading-snug text-secondary-foreground">
                            <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                            <span className="min-w-0">{item}</span>
                          </li>
                        ))}
                      </ul>

                      {canClickAction ? (
                        <Button
                          type="button"
                          variant={isHighlighted ? 'default' : 'outline'}
                          shape="pill"
                          disabled={changeMutation.isPending}
                          onClick={() => handlePlanButtonClick(plan)}
                          className="w-full font-semibold"
                        >
                          {changeMutation.isPending && changeMutation.variables?.plan === plan.id ? (
                            <>
                              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                              <span>Atualizando…</span>
                            </>
                          ) : (
                            actionLabel
                          )}
                        </Button>
                      ) : effectivePlanId === plan.id && viewState !== 'read_only' && viewState !== 'beta' ? (
                        <p className="flex min-h-11 items-center justify-center rounded-full border border-white/[0.08] bg-background/40 px-4 text-xs font-medium text-muted-foreground">
                          Plano atual
                        </p>
                      ) : null}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* 3. Histórico de pagamentos e recibos da própria conta */}
        {showPaymentsSection ? (
          <PaymentsHistoryCard
            payments={paymentsList}
            isLoading={paymentsQuery.isLoading}
            isError={paymentsQuery.isError}
            onRetry={() => paymentsQuery.refetch()}
          />
        ) : null}
      </SectionRead>

      {/* Diálogo de checkout (CPF/CNPJ + forma de pagamento) */}
      <CheckoutDialog
        open={Boolean(checkoutPlan)}
        onOpenChange={(next) => { if (!next) setCheckoutPlan(null); }}
        plan={checkoutPlan}
        cycle={cycle}
        pricesVisible={pricesVisible}
        onSuccess={(result) => {
          setRecentCheckout(result);
          setRefreshStatus('');
          queryClient.invalidateQueries({ queryKey: SUB_KEY });
          queryClient.invalidateQueries({ queryKey: PAYMENTS_KEY });
        }}
      />

      {/* Cancelamento em 2 passos (FROZEN § 8) */}
      <AlertDialog
        open={cancelStep > 0}
        onOpenChange={(isOpen) => {
          if (!isOpen && !cancelMutation.isPending) setCancelStep(0);
        }}
      >
        <AlertDialogContent
          data-testid="subscription-cancel-dialog"
          className="max-w-[calc(100vw-2rem)] overflow-x-hidden rounded-2xl border-white/10 bg-card [scrollbar-width:none] sm:max-w-md [&::-webkit-scrollbar]:hidden"
        >
          {cancelStep === 1 ? (
            <>
              <AlertDialogHeader>
                <p className="text-xs font-medium tabular-nums text-muted-foreground">Passo 1 de 2</p>
                <AlertDialogTitle>Cancelar sua assinatura?</AlertDialogTitle>
                <AlertDialogDescription>
                  {paidUntilFormatted
                    ? `Seu plano ${effectivePlanName} continua liberado até ${paidUntilFormatted}. Depois dessa data, sua conta volta para o Free e seus dados ficam guardados.`
                    : `Seu plano ${effectivePlanName} continua liberado até o fim do período já pago. Depois disso, sua conta volta para o Free.`}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter className="gap-2 sm:gap-2">
                <AlertDialogCancel className="min-h-11 rounded-full">
                  Manter assinatura
                </AlertDialogCancel>
                <Button
                  type="button"
                  variant="outline"
                  shape="pill"
                  onClick={() => setCancelStep(2)}
                  className="min-h-11 border-destructive/35 text-destructive hover:bg-destructive/10"
                >
                  Continuar cancelamento
                </Button>
              </AlertDialogFooter>
            </>
          ) : (
            <>
              <AlertDialogHeader>
                <p className="text-xs font-medium tabular-nums text-muted-foreground">Passo 2 de 2</p>
                <AlertDialogTitle>Confirmar cancelamento</AlertDialogTitle>
                <AlertDialogDescription>
                  {paidUntilFormatted
                    ? `Não haverá novas cobranças. Você segue com tudo do ${effectivePlanName} até ${paidUntilFormatted}.`
                    : 'Não haverá novas cobranças após o fim do período atual.'}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter className="gap-2 sm:gap-2">
                <AlertDialogCancel disabled={cancelMutation.isPending} className="min-h-11 rounded-full">
                  Voltar
                </AlertDialogCancel>
                <AlertDialogAction
                  disabled={cancelMutation.isPending}
                  className={buttonVariants({
                    variant: 'destructive',
                    shape: 'pill',
                    className: 'min-h-11 font-semibold',
                  })}
                  onClick={(event) => {
                    event.preventDefault();
                    cancelMutation.mutate();
                  }}
                >
                  {cancelMutation.isPending ? 'Cancelando…' : 'Confirmar cancelamento'}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
