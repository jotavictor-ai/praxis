import React, { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { SectionLoadError, SectionLoading } from '@/components/shared/SectionRead';
import { Card } from '@/components/ui/card';
import { FOCUS_RING } from '@/components/business/BusinessBits';
import { fortalezaDateKey } from '@/lib/dates';
import {
  allocatedDealIds,
  groupReceivables,
  monthCosts,
  monthLabel,
  monthName,
  monthOf,
  ownDealIds,
  receivablePositionTag,
  resolveMonth,
  secondaryNumbers,
  shiftMonth,
  topNumbers,
} from '@/lib/businessMoney';
import { cn } from '@/lib/utils';
import { Money, NoData, NumberStrip, scrollToId } from './MoneyBits';
import { ConcentrationChart, MoneyHistory, UnallocatedChart } from './MoneyCharts';
import { CostsSection, MarginsSection, ReceivablesSection } from './MoneySections';
import AllocationDialog from './AllocationDialog';
import { useBusinessMoney } from './useBusinessMoney';

const ARROW = cn(
  'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-white/[0.06] hover:text-foreground',
  FOCUS_RING,
);

/** Mês anterior, o mês na tela e o próximo. O mês vai na URL (mes=AAAA-MM); o atual não suja a URL. */
function MonthPicker({ month, current, onChange }) {
  const prev = shiftMonth(month, -1);
  const next = shiftMonth(month, 1);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-2" data-testid="dinheiro-mes">
      <button type="button" className={ARROW} onClick={() => onChange(prev)} aria-label={`Mês anterior, ${monthLabel(prev)}`}>
        <ChevronLeft className="h-4 w-4" aria-hidden />
      </button>
      <h2 className="praxis-title min-w-[9.5rem] text-center text-lg font-semibold first-letter:uppercase" aria-live="polite">
        {monthLabel(month)}
      </h2>
      <button type="button" className={ARROW} onClick={() => onChange(next)} aria-label={`Próximo mês, ${monthLabel(next)}`}>
        <ChevronRight className="h-4 w-4" aria-hidden />
      </button>
      {month !== current ? (
        <button
          type="button"
          onClick={() => onChange(current)}
          className={cn('ml-1 inline-flex h-9 items-center rounded-full border border-white/10 px-3.5 text-xs font-medium text-stone-200 hover:border-white/20 hover:bg-white/[0.05]', FOCUS_RING)}
        >
          Voltar para {monthName(current)}
        </button>
      ) : null}
    </div>
  );
}

/**
 * A receber e em negociação: abaixo dos quatro números, menores, e nunca somados ao recebido.
 * A receber e o atrasado são a situação de hoje: fora do mês atual, a faixa leva a data de hoje.
 */
function SecondaryStrip({ summary, month, today, hidden, hasParcels }) {
  const { receivable, pipeline } = secondaryNumbers(summary);
  const parcelas = receivable.count === 1 ? '1 parcela em aberto' : `${receivable.count} parcelas em aberto`;
  const position = receivablePositionTag(month, today);
  return (
    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2" data-testid="dinheiro-faixa">
      <div className="min-w-0 rounded-2xl border border-white/[0.06] px-4 py-3" data-testid="dinheiro-a-receber">
        <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-xs font-medium text-muted-foreground">
          <span>A receber, ainda não entrou</span>
          {position ? (
            <>
              <span className="sr-only">, </span>
              <span className="tabular-nums text-stone-300" data-testid="dinheiro-a-receber-hoje">{position}</span>
            </>
          ) : null}
        </p>
        <p className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          {hasParcels ? <Money cents={receivable.cents} hidden={hidden} className="praxis-stat-value text-stone-100" /> : <NoData />}
          <span className="text-xs text-muted-foreground">{hasParcels ? parcelas : 'O Midas ainda não mandou parcelas.'}</span>
        </p>
        {receivable.overdueCents > 0 ? (
          <p className="mt-1 flex items-center gap-1.5 text-xs font-medium text-domain-gold" data-testid="dinheiro-atrasado">
            <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-domain-gold" />
            <Money cents={receivable.overdueCents} hidden={hidden} unitClassName="text-[1em] text-domain-gold" />
            <span>atrasado</span>
            <button type="button" onClick={() => scrollToId('dinheiro-atrasadas')} className={cn('ml-1 underline decoration-domain-gold/40 underline-offset-4 hover:decoration-domain-gold', FOCUS_RING)}>
              {receivable.overdueCount === 1 ? 'ver a parcela' : `ver as ${receivable.overdueCount}`}
            </button>
          </p>
        ) : null}
      </div>
      <div className="min-w-0 rounded-2xl border border-white/[0.06] px-4 py-3" data-testid="dinheiro-pipeline">
        <p className="text-xs font-medium text-muted-foreground">Em negociação, estimado e não fechado</p>
        <p className="mt-1">
          {pipeline.cents === null ? <NoData className="text-base" /> : <Money cents={pipeline.cents} hidden={hidden} className="praxis-stat-value text-stone-100" />}
        </p>
        {pipeline.note ? <p className="mt-0.5 text-xs text-stone-300/80">{pipeline.note}</p> : null}
      </div>
    </div>
  );
}

function TabSkeleton() {
  return (
    <div className="space-y-5">
      <SectionLoading className="h-10 w-64" label="Carregando o dinheiro" />
      <SectionLoading className="h-[10.5rem] lg:h-[6rem]" label="Carregando os números do mês" />
      <SectionLoading className="h-[10.5rem] sm:h-[5.5rem]" label="Carregando o que falta receber" />
      <SectionLoading className="h-56" label="Carregando as parcelas" />
    </div>
  );
}

/**
 * Aba Dinheiro de Negócios. Sem parcela, custo nem valor de negócio: o "Sem leitura" que a página já tinha
 * (`noReading`). Com dado: mês, quatro números, faixa do que falta entrar, parcelas, custos, margem e origem.
 */
export default function BusinessMoneyTab({ hidden, onOpenDeal, noReading }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const today = fortalezaDateKey();
  const current = monthOf(today);
  const month = resolveMonth(searchParams.get('mes'), today);
  const money = useBusinessMoney(month, { keepMonth: true });
  const [allocating, setAllocating] = useState(null);

  const pickMonth = (next) => {
    if (next === month) return;
    const params = new URLSearchParams(searchParams);
    if (next === current) params.delete('mes');
    else params.set('mes', next);
    setSearchParams(params);
  };

  const previousMonth = () => pickMonth(shiftMonth(month, -1));
  const day = money.summary?.today || today;
  const groups = useMemo(() => groupReceivables(money.receivables, month, day), [money.receivables, month, day]);
  const costs = useMemo(() => monthCosts(money.costs), [money.costs]);
  const allocated = useMemo(() => allocatedDealIds(money.costs), [money.costs]);
  const own = useMemo(() => ownDealIds(money.deals), [money.deals]);

  if (money.state === 'error') return <SectionLoadError what="o dinheiro" read={money.read} testId="dinheiro-erro" />;
  if (money.state === 'loading') return <TabSkeleton />;
  if (money.state === 'empty') return noReading;

  const numbers = topNumbers(money.summary, { receivables: money.receivables.length, costs: money.costs.length }).map((item) => {
    if (item.key === 'recebido') return { ...item, onPick: () => scrollToId('dinheiro-recebidas'), pickLabel: 'Ver as parcelas recebidas' };
    if (item.key === 'custos') return { ...item, onPick: () => scrollToId('dinheiro-custos'), pickLabel: 'Ver os custos' };
    return item;
  });
  const received = numbers[0];

  return (
    <div className="space-y-7" data-testid="dinheiro" aria-busy={money.switching || undefined}>
      <div className="space-y-4">
        <MonthPicker month={month} current={current} onChange={pickMonth} />
        <div className={cn('space-y-3 transition-opacity duration-200 motion-reduce:transition-none', money.switching && 'opacity-60')}>
          <div className="grid items-stretch gap-3 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
            <Card data-testid="dinheiro-numero-recebido" data-reading={received.cents === null ? 'none' : 'value'} className="relative min-w-0 overflow-hidden border-domain-gold/25 bg-domain-gold/[0.055] p-5 sm:p-6">
              <div data-testid="dinheiro-caixa" className="relative flex h-full min-w-0 flex-col justify-between gap-8">
                <p className="praxis-stat-label text-domain-gold">Entrou no caixa</p>
                <div>
                  <p className="min-w-0 text-[clamp(2.6rem,5vw,4.6rem)] font-semibold leading-none tracking-tight text-stone-50">
                    {received.cents === null ? <NoData className="text-2xl" /> : <Money cents={received.cents} hidden={hidden} unitClassName="text-[0.48em] text-domain-gold" />}
                  </p>
                  <p className="mt-3 text-sm text-stone-300">{received.note}</p>
                  {money.summary.received_count > 0 && received.onPick ? <button type="button" onClick={received.onPick} className={cn('mt-5 inline-flex min-h-11 items-center rounded-full border border-domain-gold/30 px-4 text-sm font-medium text-domain-gold transition-colors hover:bg-domain-gold/10 motion-reduce:transition-none', FOCUS_RING)}>
                    Ver parcelas recebidas <span aria-hidden className="ml-2">↓</span>
                  </button> : null}
                </div>
              </div>
            </Card>
            <MoneyHistory month={month} counts={{ receivables: money.receivables.length, costs: money.costs.length }} hidden={hidden} />
          </div>
          <NumberStrip items={numbers.slice(1)} hidden={hidden} support testId="dinheiro-numeros" />
        </div>
      </div>

      <div className={cn('space-y-8 transition-opacity duration-200 motion-reduce:transition-none', money.switching && 'opacity-60')}>
        <SecondaryStrip summary={money.summary} month={month} today={day} hidden={hidden} hasParcels={money.receivables.length > 0} />
        <div className="grid items-start gap-4 xl:grid-cols-2">
          <ConcentrationChart entries={money.summary.concentration} hidden={hidden} />
          <UnallocatedChart costs={money.costs} hidden={hidden} />
        </div>
        <MarginsSection margins={money.summary.margins || []} allocated={allocated} own={own} hidden={hidden} onOpenDeal={onOpenDeal} />
        <ReceivablesSection onPreviousMonth={previousMonth} groups={groups} monthName={monthName(month)} today={day} hidden={hidden} onOpenDeal={onOpenDeal} />
        <CostsSection onPreviousMonth={previousMonth} costs={costs} registered={money.costs.length} hidden={hidden} onAllocate={setAllocating} />

      </div>

      <AllocationDialog cost={allocating} deals={money.deals} hidden={hidden} onClose={() => setAllocating(null)} />
    </div>
  );
}
