import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Heart, Plus, RefreshCw, Timer, Wallet } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { Button } from '@/components/ui/button';
import { useHideMoney } from '@/hooks/useHideMoney';
import { buildSectionRead } from '@/lib/readState';
import { cn } from '@/lib/utils';
import {
  formatFocusCardSummary,
  formatWellnessCardSummary,
  resolveFinanceCardModel,
  resolvePulseGridSpans,
} from '@/lib/todayPanel';
import SpendSheet from '@/components/finance/SpendSheet';
import WellnessCheckSheet from '@/components/dashboard/WellnessCheckSheet';

const EVENING_HOUR = 18;

/**
 * Faixa de cards de pulso do painel Hoje:
 * Finanças do mês (destaque col-span-2; some se o módulo não estiver ativo na conta),
 * Bem-estar (check-in de hoje ou botão para registrar) e Foco (minutos de hoje).
 * Grade lg:grid-cols-4 / sm:grid-cols-2 sempre fechada sem card órfão.
 */
export default function TodayPulseGrid({
  today,
  clock,
  financeEnabled = true,
  summaryQuery,
  todayCheck = null,
  wellnessQuery,
  onSaveWellness,
}) {
  const { money } = useHideMoney();
  const [spendOpen, setSpendOpen] = useState(false);
  const [checkinOpen, setCheckinOpen] = useState(false);
  const [savedCheck, setSavedCheck] = useState(null);

  const summary = summaryQuery?.data || null;
  const shouldReadFinance = Boolean(financeEnabled && summary?.finance_module_enabled !== false);

  const financeOverviewQuery = useQuery({
    queryKey: ['finance', 'overview'],
    queryFn: () => praxisApi.finance.overview(),
    enabled: shouldReadFinance,
    retry: 1,
    staleTime: 30_000,
  });

  const financeModel = resolveFinanceCardModel({
    financeEnabled,
    summary,
    overview: financeOverviewQuery.data || null,
    loading: Boolean(summaryQuery?.isLoading && financeOverviewQuery.isLoading),
    error: Boolean(summaryQuery?.isError && financeOverviewQuery.isError),
  });

  const spans = resolvePulseGridSpans({ showFinance: financeModel.visible });

  const effectiveCheck = todayCheck || savedCheck || summary?.wellness_today || null;
  const wellnessRead = buildSectionRead([wellnessQuery]);
  const wellnessFailed = !effectiveCheck && wellnessRead.status === 'error';
  const wellnessLoading = !effectiveCheck && wellnessRead.status === 'loading';
  const wellnessSummary = formatWellnessCardSummary(effectiveCheck);
  const eveningHighlight = !effectiveCheck && !wellnessFailed && Number(String(clock || '').slice(0, 2)) >= EVENING_HOUR;

  const focusLoading = Boolean(summaryQuery?.isLoading && !summary);
  const focusFailed = Boolean(summaryQuery?.isError && !summary);
  const focusSummary = formatFocusCardSummary({
    minutes: summary?.focus_today?.minutes ?? 0,
    sessions: summary?.focus_today?.sessions ?? 0,
    weekMinutes: summary?.week?.focus_minutes ?? null,
  });

  const hasAccountsForSpend = Boolean(financeOverviewQuery.data?.accounts?.length);

  return (
    <section
      aria-label="Pulso do dia"
      data-testid="today-pulse-grid"
      className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-4"
    >
      {financeModel.visible ? (
        <article
          data-testid="panel-finance"
          data-card-span={spans.finance}
          style={{ '--rise-delay': '100ms' }}
          className={cn(
            'praxis-panel praxis-rise flex min-w-0 flex-col justify-between gap-4 rounded-2xl border border-primary/20 bg-[linear-gradient(145deg,hsl(var(--primary)/0.08),hsl(var(--card)/0.95)_58%)] p-4 sm:p-5',
            spans.finance,
          )}
        >
          <div className="flex min-w-0 items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="grid size-8 shrink-0 place-items-center rounded-xl border border-primary/30 bg-primary/12 text-primary" aria-hidden>
                  <Wallet className="size-4" />
                </span>
                <h2 className="praxis-title break-words text-base font-semibold leading-snug text-foreground" data-testid="panel-card-title">
                  Finanças do mês
                </h2>
              </div>
              <p className="mt-2 text-xs font-medium text-muted-foreground">
                {financeModel.status === 'ready' ? financeModel.label : 'Situação atual'}
              </p>
            </div>
            <Link
              to="/financas"
              className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-white/[0.04] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span>Ver tudo</span>
              <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          </div>

          <div className="min-w-0">
            {financeModel.status === 'loading' ? (
              <div className="space-y-2" aria-label="Carregando finanças">
                <div className="praxis-skel h-9 w-40 rounded-lg" />
                <div className="praxis-skel h-3.5 w-52 rounded-md" />
              </div>
            ) : financeModel.status === 'error' ? (
              <p className="text-sm text-muted-foreground">{financeModel.reason}</p>
            ) : financeModel.status === 'ready' ? (
              <>
                <p
                  data-testid="panel-finance-value"
                  className="font-display text-3xl font-semibold leading-none tracking-[-0.025em] tabular-nums text-foreground sm:text-4xl"
                >
                  {money(financeModel.amount)}
                </p>
                {financeModel.secondaryAmount != null ? (
                  <p className="mt-1.5 text-xs tabular-nums text-muted-foreground">
                    {financeModel.secondaryPrefix}: {money(financeModel.secondaryAmount)}
                  </p>
                ) : financeModel.reason ? (
                  <p className="mt-1.5 text-xs text-muted-foreground">{financeModel.reason}</p>
                ) : null}
              </>
            ) : (
              <>
                <p
                  data-testid="panel-finance-value"
                  className="font-display text-2xl font-semibold leading-tight tracking-[-0.02em] text-foreground"
                >
                  {financeModel.valueText}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{financeModel.reason}</p>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {financeModel.status === 'error' ? (
              <Button
                type="button"
                variant="outline"
                shape="pill"
                className="min-h-11 rounded-full"
                onClick={() => {
                  summaryQuery?.refetch?.();
                  financeOverviewQuery.refetch();
                }}
              >
                <RefreshCw className="mr-1.5 size-3.5" aria-hidden />
                Tentar novamente
              </Button>
            ) : hasAccountsForSpend ? (
              <Button
                type="button"
                shape="pill"
                className="min-h-11 rounded-full px-5 font-semibold"
                onClick={() => setSpendOpen(true)}
              >
                <Plus className="mr-1.5 size-4" aria-hidden />
                Lançar gasto
              </Button>
            ) : (
              <Button asChild variant="outline" shape="pill" className="min-h-11 rounded-full px-5 font-semibold">
                <Link to="/financas">Abrir finanças</Link>
              </Button>
            )}
          </div>

          {financeOverviewQuery.data ? (
            <SpendSheet
              open={spendOpen}
              onOpenChange={setSpendOpen}
              accounts={financeOverviewQuery.data.accounts}
              today={financeOverviewQuery.data.today || today}
            />
          ) : null}
        </article>
      ) : null}

      <article
        data-testid="panel-wellness"
        data-card-span={spans.wellness}
        style={{ '--rise-delay': '140ms' }}
        className={cn(
          'praxis-panel praxis-rise flex min-w-0 flex-col justify-between gap-4 rounded-2xl p-4 sm:p-5',
          eveningHighlight && 'border-primary/35 shadow-[inset_0_0_0_1px_hsl(var(--primary)/0.25)]',
          spans.wellness,
        )}
      >
        <div className="flex items-center gap-2">
          <span
            className={cn(
              'grid size-8 shrink-0 place-items-center rounded-xl border',
              eveningHighlight
                ? 'border-primary/35 bg-primary/12 text-primary'
                : 'border-domain-wellness/30 bg-domain-wellness/12 text-domain-wellness',
            )}
            aria-hidden
          >
            <Heart className="size-4" />
          </span>
          <h2 className="praxis-title break-words text-base font-semibold leading-snug text-foreground" data-testid="panel-card-title">
            Bem-estar
          </h2>
        </div>

        <div className="min-w-0">
          {wellnessLoading ? (
            <div className="space-y-2" aria-label="Carregando bem-estar">
              <div className="praxis-skel h-7 w-28 rounded-lg" />
              <div className="praxis-skel h-3.5 w-36 rounded-md" />
            </div>
          ) : wellnessFailed ? (
            <p className="text-sm text-muted-foreground">Não deu para carregar o check-in de hoje.</p>
          ) : (
            <>
              <p
                data-testid="panel-wellness-value"
                className="font-display text-2xl font-semibold leading-tight tracking-[-0.02em] text-foreground"
              >
                {wellnessSummary.headline}
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                {wellnessSummary.detail}
              </p>
            </>
          )}
        </div>

        <div className="pt-1">
          {wellnessFailed ? (
            <Button
              type="button"
              variant="outline"
              shape="pill"
              className="min-h-11 w-full rounded-full"
              disabled={wellnessRead.retrying}
              onClick={() => wellnessRead.retry?.()}
            >
              <RefreshCw className="mr-1.5 size-3.5" aria-hidden />
              Tentar novamente
            </Button>
          ) : (
            <Button
              type="button"
              variant={wellnessSummary.done ? 'secondary' : 'default'}
              shape="pill"
              className="min-h-11 w-full rounded-full font-semibold"
              onClick={() => setCheckinOpen(true)}
            >
              {wellnessSummary.done ? 'Editar check-in' : 'Fazer check-in'}
            </Button>
          )}
        </div>

        <WellnessCheckSheet
          open={checkinOpen}
          onOpenChange={setCheckinOpen}
          todayCheck={effectiveCheck}
          onSave={onSaveWellness}
          onSaved={setSavedCheck}
        />
      </article>

      <article
        data-testid="panel-focus"
        data-card-span={spans.focus}
        style={{ '--rise-delay': '180ms' }}
        className={cn(
          'praxis-panel praxis-rise flex min-w-0 flex-col justify-between gap-4 rounded-2xl border border-ai/25 bg-[linear-gradient(145deg,hsl(var(--ai)/0.09),hsl(var(--card)/0.95)_62%)] p-4 sm:p-5',
          spans.focus,
        )}
      >
        <div className="flex items-center gap-2">
          <span className="grid size-8 shrink-0 place-items-center rounded-xl border border-ai/35 bg-ai/15 text-ai-foreground" aria-hidden>
            <Timer className="size-4" />
          </span>
          <h2 className="praxis-title break-words text-base font-semibold leading-snug text-foreground" data-testid="panel-card-title">
            Foco
          </h2>
        </div>

        <div className="min-w-0">
          {focusLoading ? (
            <div className="space-y-2" aria-label="Carregando foco de hoje">
              <div className="praxis-skel h-7 w-24 rounded-lg" />
              <div className="praxis-skel h-3.5 w-32 rounded-md" />
            </div>
          ) : focusFailed ? (
            <p className="text-sm text-muted-foreground">Não deu para carregar o foco de hoje.</p>
          ) : (
            <>
              <p
                data-testid="panel-focus-value"
                className="font-display text-2xl font-semibold leading-tight tracking-[-0.02em] tabular-nums text-foreground sm:text-3xl"
              >
                {focusSummary.valueText}
              </p>
              <p className="mt-1.5 text-xs leading-relaxed tabular-nums text-muted-foreground">
                {focusSummary.detail}
              </p>
            </>
          )}
        </div>

        <div className="pt-1">
          {focusFailed ? (
            <Button
              type="button"
              variant="outline"
              shape="pill"
              className="min-h-11 w-full rounded-full"
              onClick={() => summaryQuery?.refetch?.()}
            >
              <RefreshCw className="mr-1.5 size-3.5" aria-hidden />
              Tentar novamente
            </Button>
          ) : (
            <Button asChild variant="ai" shape="pill" className="min-h-11 w-full rounded-full font-semibold">
              <Link to="/foco">Iniciar foco</Link>
            </Button>
          )}
        </div>
      </article>
    </section>
  );
}
