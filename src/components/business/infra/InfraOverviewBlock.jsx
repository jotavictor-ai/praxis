import React from 'react';
import { ChevronRight } from 'lucide-react';
import { SectionLoadError, SectionLoading } from '@/components/shared/SectionRead';
import { buildSectionRead, isReadable } from '@/lib/readState';
import { countItems, freshness } from '@/lib/infra';
import { cn } from '@/lib/utils';
import { FOCUS_RING } from '../BusinessBits';
import { ImpactLine, StateBadge, StateDot, toneOf, useInfraOverview, useNow } from './InfraBits';

const LINK_BUTTON =
  'inline-flex min-h-9 items-center rounded-full px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-white/[0.05] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/**
 * Bloco Infra da visão geral: contagem por estado e o pior item com o impacto, levando para a aba.
 * Carrega e falha sozinho (o resto da visão geral não espera por ele). Sem monitor: `empty`.
 */
export default function InfraOverviewBlock({ empty, onGoTab, onOpenDeal }) {
  const query = useInfraOverview();
  const read = buildSectionRead([query]);
  const now = useNow();
  const overview = query.data;

  if (read.status === 'error') {
    return <SectionLoadError what="a infra" read={read} className="sm:flex-col sm:items-start" testId="visao-infra-erro" />;
  }
  if (!isReadable(read) || !overview) return <SectionLoading className="h-[8.5rem]" label="Carregando a infra" />;
  if (!overview.available) return empty;

  const counts = countItems(overview.counts).filter((item) => item.value > 0);
  const worst = overview.worst;
  const goTab = () => onGoTab('infra');

  return (
    <section
      className="flex min-w-0 flex-col gap-3 rounded-2xl border border-white/[0.07] bg-card/30 p-4"
      aria-labelledby="visao-infra-titulo"
      data-testid="visao-infra"
      data-reading="ok"
    >
      <div className="flex items-center justify-between gap-3">
        <h3 id="visao-infra-titulo" className="text-sm font-semibold text-stone-100">
          Infra
        </h3>
        <button type="button" className={cn(LINK_BUTTON, '-mr-2')} onClick={goTab}>
          Ver tudo
        </button>
      </div>

      <ul className="flex flex-wrap gap-x-4 gap-y-1.5" data-testid="visao-infra-contagem" aria-label="Monitores por estado">
        {counts.map((item) => (
          <li
            key={item.state}
            className={cn('inline-flex items-center gap-1.5 text-sm', item.state === 'sem_leitura' ? 'text-stone-300' : toneOf(item.state).text)}
            data-state={item.state}
          >
            <StateDot state={item.state} />
            <span className="font-semibold tabular-nums">{item.value}</span>
            <span className="text-muted-foreground">{item.label.toLowerCase()}</span>
          </li>
        ))}
      </ul>

      {worst ? (
        <div className="min-w-0 space-y-1 border-t border-white/[0.06] pt-3" data-testid="visao-infra-pior" data-state={worst.state}>
          <div className="flex min-w-0 items-start justify-between gap-3">
            <button
              type="button"
              onClick={goTab}
              className={cn(
                'group inline-flex min-w-0 items-center gap-1 rounded-md text-left text-sm font-medium text-stone-100 hover:text-white',
                FOCUS_RING,
              )}
            >
              <span className="[overflow-wrap:anywhere]">{worst.name}</span>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden />
            </button>
            <StateBadge state={worst.state} className="mt-0.5" />
          </div>
          <p className="text-xs text-muted-foreground">{freshness(worst, now).text}</p>
          <ImpactLine impact={worst.impact} onOpenDeal={onOpenDeal} className="text-[13px]" testId="visao-infra-impacto" />
        </div>
      ) : (
        <p className="border-t border-white/[0.06] pt-3 text-sm text-muted-foreground">Nenhum monitor fora do normal.</p>
      )}
    </section>
  );
}
