import React from 'react';
import { ArrowUpRight } from 'lucide-react';
import { SectionLoadError, SectionLoading } from '@/components/shared/SectionRead';
import { fortalezaDateKey } from '@/lib/dates';
import { monthName, monthOf, secondaryNumbers, topNumbers } from '@/lib/businessMoney';
import { cn } from '@/lib/utils';
import { LINK_BUTTON, Money, NumberStrip } from './MoneyBits';
import { useBusinessMoney } from './useBusinessMoney';

/**
 * Bloco Dinheiro da visão geral: os quatro números do mês (ou "sem dado") e o atrasado, com caminho
 * para a aba. Lê e falha sozinho, sem segurar o resto da visão geral. Sem dado nenhum: `noReading`.
 */
export default function BusinessMoneyBlock({ hidden, onGoTab, noReading }) {
  const month = monthOf(fortalezaDateKey());
  const money = useBusinessMoney(month);

  if (money.read.status === 'error') {
    return <SectionLoadError what="o dinheiro" read={money.read} testId="visao-dinheiro-erro" className="h-full" />;
  }
  if (!money.loaded) return <SectionLoading className="h-[13.5rem]" label="Carregando o dinheiro" />;
  if (!money.hasReading) return noReading;

  const numbers = topNumbers(money.summary, { receivables: money.receivables.length, costs: money.costs.length });
  const { receivable } = secondaryNumbers(money.summary);
  return (
    <section className="min-w-0 space-y-3 rounded-2xl border border-white/[0.07] bg-card/20 p-3" data-testid="visao-dinheiro" data-reading="value" aria-labelledby="visao-dinheiro-titulo">
      <div className="flex min-h-9 items-center justify-between gap-3 pl-1">
        <h3 id="visao-dinheiro-titulo" className="flex min-w-0 items-baseline gap-2 text-sm font-semibold text-stone-100">
          Dinheiro
          <span className="truncate text-xs font-medium text-muted-foreground">{monthName(month)}</span>
        </h3>
        <button type="button" className={cn(LINK_BUTTON, 'gap-1')} onClick={() => onGoTab('dinheiro')}>
          Abrir Dinheiro
          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
        </button>
      </div>
      <NumberStrip items={numbers} hidden={hidden} compact testId="visao-dinheiro-numeros" />
      {receivable.overdueCents > 0 ? (
        <p className="flex flex-wrap items-center gap-x-1.5 px-1 text-xs font-medium text-domain-gold" data-testid="visao-dinheiro-atrasado">
          <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-domain-gold" />
          <Money cents={receivable.overdueCents} hidden={hidden} unitClassName="text-[1em] text-domain-gold" />
          <span>atrasado</span>
          <span className="font-normal text-domain-gold/80">
            {receivable.overdueCount === 1 ? 'em 1 parcela' : `em ${receivable.overdueCount} parcelas`}
          </span>
        </p>
      ) : null}
    </section>
  );
}
