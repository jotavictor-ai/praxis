import React from 'react';
import { ChevronRight } from 'lucide-react';
import { SectionLoadError, SectionLoading } from '@/components/shared/SectionRead';
import { buildSectionRead } from '@/lib/readState';
import { currentInfra, infraBlockState } from '@/lib/businessInfraSeries';
import { SectionHeading, PraxisEmptyState } from '@/components/layout/PraxisPage';
import { Donut } from '../BusinessChart';
import { countItems, freshness } from '@/lib/infra';
import { cn } from '@/lib/utils';
import { FOCUS_RING } from '../BusinessBits';
import { INFRA_COLORS, ImpactLine, StateBadge, StateDot, useInfraOverview, useNow } from './InfraBits';

const LINK_BUTTON =
  'inline-flex min-h-11 items-center rounded-full px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-white/[0.05] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/**
 * Bloco Infra da visão geral: contagem por estado e o pior item com o impacto, levando para a aba.
 * Carrega e falha sozinho (o resto da visão geral não espera por ele). Sem monitor: `empty`.
 */
export default function InfraOverviewBlock({ empty, onGoTab, onOpenDeal }) {
  const query = useInfraOverview();
  const read = buildSectionRead([query]);
  const now = useNow();
  const overview = currentInfra(query.data, now);
  const state = infraBlockState(read, overview);

  if (state === 'error') {
    return <SectionLoadError what="a infra" read={read} className="sm:flex-col sm:items-start" testId="visao-infra-erro" />;
  }
  if (state === 'loading') return <SectionLoading className="h-[8.5rem]" label="Carregando a infra" />;
  if (state === 'empty') return empty;
  if (state === 'noReading') return <PraxisEmptyState compact title="Infra · Sem leitura" description="O Argos ainda não enviou uma leitura atual dos monitores." actionLabel="Ver monitores" onAction={() => onGoTab('infra')} data-testid="visao-infra" data-reading="none" />;

  const counts = countItems(overview.counts).map((item) => ({ ...item, id: item.state, color: INFRA_COLORS[item.state] }));
  const worst = overview.worst;
  const goTab = () => onGoTab('infra');

  return (
    <section
      className="praxis-panel flex min-w-0 flex-col gap-4 rounded-2xl p-4 sm:p-5"
      aria-labelledby="visao-infra-titulo"
      data-testid="visao-infra"
      data-reading="ok"
    >
      <SectionHeading title={<span id="visao-infra-titulo">Infra</span>} size="sm" action={
        <button type="button" className={LINK_BUTTON} onClick={goTab}>Ver tudo</button>
      } />
      <figure aria-label={`Monitores por estado. ${counts.map((r) => r.label + ' ' + r.value).join(', ')}.`}>
        <figcaption className="sr-only">Monitores por estado</figcaption>
        <Donut rows={counts} center={counts.reduce((sum, r) => sum + r.value, 0)} caption="monitores">
          <ul className="space-y-2" data-testid="visao-infra-contagem" aria-label="Monitores por estado">
            {counts.filter((item) => item.value > 0).map((item) => (
              <li key={item.state} className="flex items-center gap-2 text-sm" data-state={item.state}>
                <StateDot state={item.state} />
                <span className="font-semibold tabular-nums">{item.value}</span>
                <span className="text-stone-300">{item.label.toLowerCase()}</span>
              </li>
            ))}
          </ul>
        </Donut>
      </figure>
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
