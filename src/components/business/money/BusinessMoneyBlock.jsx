import React from 'react';
import { ArrowUpRight } from 'lucide-react';
import { SectionLoadError, SectionLoading } from '@/components/shared/SectionRead';
import { fortalezaDateKey } from '@/lib/dates';
import { monthName, monthOf, secondaryNumbers, topNumbers } from '@/lib/businessMoney';
import { cn } from '@/lib/utils';
import { SectionHeading } from '@/components/layout/PraxisPage';
import { BarTrack, ColorKey } from '../BusinessChart';
import { LINK_BUTTON, Money, NoData } from './MoneyBits';
import { useBusinessMoney } from './useBusinessMoney';

/**
 * Bloco Dinheiro da visão geral: os quatro números do mês (ou "sem dado") e o atrasado, com caminho
 * para a aba. Lê e falha sozinho, sem segurar o resto da visão geral. Sem dado nenhum: `noReading`.
 */
export default function BusinessMoneyBlock({ hidden, onGoTab, noReading }) {
  const month = monthOf(fortalezaDateKey());
  const money = useBusinessMoney(month);

  if (money.state === 'error') {
    return <SectionLoadError what="o dinheiro" read={money.read} testId="visao-dinheiro-erro" className="h-full" />;
  }
  if (money.state === 'loading') return <SectionLoading className="h-[13.5rem]" label="Carregando o dinheiro" />;
  if (money.state === 'empty') return noReading;

  const numbers = topNumbers(money.summary, { receivables: money.receivables.length, costs: money.costs.length });
  const { receivable } = secondaryNumbers(money.summary);
  const [received, recurring, costs, result] = numbers;
  const pending = { key: 'aberto', label: 'A receber', cents: money.receivables.length ? receivable.cents : null, note: 'nenhuma parcela registrada' };
  const measures = [
    { ...received, label: 'Recebido', color: 'hsl(var(--stage-operacao))' },
    { ...pending, color: 'hsl(var(--chart-3))' },
    { ...costs, label: 'Custos', color: 'hsl(var(--chart-1))' },
  ];
  const max = Math.max(...measures.map((item) => item.cents ?? 0));
  const Breakdown = measures.some((item) => item.cents !== null) ? 'figure' : 'div';
  return (
    <section className="praxis-panel min-w-0 space-y-4 rounded-2xl p-4 sm:p-5" data-testid="visao-dinheiro" data-reading="value" aria-labelledby="visao-dinheiro-titulo">
      <SectionHeading title={<span id="visao-dinheiro-titulo">Dinheiro de {monthName(month)}</span>} size="sm"
        action={<button type="button" className={cn(LINK_BUTTON, 'gap-1')} onClick={() => onGoTab('dinheiro')}>
          Abrir Dinheiro <ArrowUpRight className="size-3.5" aria-hidden />
        </button>} />
      <div data-testid="visao-dinheiro-numeros" className="space-y-4">
        <div className="rounded-xl bg-background/30 p-3" data-testid="dinheiro-numero-resultado" data-reading={result.cents === null ? 'none' : 'value'}>
          <p className="praxis-stat-label">{result.label}</p>
          <p className={cn('praxis-stat-value mt-1 text-3xl', !hidden && result.cents < 0 && 'text-destructive', !hidden && result.cents > 0 && 'text-success-foreground')}>
            {result.cents === null ? <NoData className="text-lg" /> : <Money cents={result.cents} hidden={hidden} />}
          </p>
          {result.cents === null && <p className="mt-1 text-xs text-muted-foreground">{result.note}</p>}
        </div>
        <Breakdown aria-label={`Recebido no mês de ${monthName(month)}, parcelas em aberto hoje e custos do mês.`}>
          {Breakdown === 'figure' && <figcaption className="sr-only">Recebimentos e custos</figcaption>}
          <dl className="grid grid-cols-3 divide-x divide-white/[0.07] rounded-xl border border-white/[0.07]">
            {measures.map((item) => (
              <div key={item.key} className="min-w-0 space-y-1.5 p-3" data-testid={`dinheiro-numero-${item.key}`} data-reading={item.cents === null ? 'none' : 'value'}>
                <dt className="text-xs text-stone-300"><ColorKey color={item.color}>{item.label}</ColorKey></dt>
                <dd className="text-[11px] font-semibold sm:text-sm">
                  {item.cents === null ? <NoData /> : <Money cents={item.cents} hidden={hidden} className="whitespace-normal [overflow-wrap:anywhere]" />}
                </dd>
                {item.cents === null ? <p className="text-[11px] text-muted-foreground">{item.note}</p>
                  : !hidden && <BarTrack value={item.cents} max={max} color={item.color} />}
              </div>
            ))}
          </dl>
        </Breakdown>
        <p className="p-3 text-xs text-muted-foreground" data-testid="dinheiro-numero-recorrente" data-reading={recurring.cents === null ? 'none' : 'value'}>
          <span>Receita recorrente contratada</span>
          <span className="ml-2">{recurring.cents === null ? <NoData /> : <Money cents={recurring.cents} hidden={hidden} />}</span>
          <span className="mt-0.5 block">{recurring.note}</span>
        </p>
      </div>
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
