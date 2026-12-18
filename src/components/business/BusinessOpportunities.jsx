import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { buildSectionRead, isReadable } from '@/lib/readState';
import { SectionRead } from '@/components/shared/SectionRead';
import { opportunityAges, stageSeries } from '@/lib/businessChartSeries';
import { allDealsQuery, useStageHistory } from './useBusinessCharts';
import OpportunityCharts from './OpportunityCharts';
import { PraxisEmptyState, SectionHeading } from '@/components/layout/PraxisPage';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { OPPORTUNITY_STAGES, opportunityColumns } from '@/lib/business';
import { OpportunityCard, StageLabel } from './BusinessBits';

/**
 * Três colunas no computador (Potencial, Prospecção, Negociação) e uma seção abaixo da outra
 * no celular. Sem arrastar: o estágio muda pelo seletor no detalhe.
 */
export default function BusinessOpportunities({ overview, today, hidden, onOpenDeal, onNew }) {
  const columns = opportunityColumns(overview);
  const items = columns.flatMap((column) => column.items);
  const query = useQuery(allDealsQuery);
  const history = useStageHistory(items.length > 0);
  const ageRead = buildSectionRead([query, history]);
  const ages = isReadable(ageRead) ? opportunityAges(query.data, history.data, today) : [];
  const byId = new Map(ages.map((row) => [row.deal.id, row]));
  const oldest = ages.find((row) => row.days !== null);
  return (
    <div className="space-y-6">
      <OpportunityCharts rows={stageSeries(items, OPPORTUNITY_STAGES)} overdue={overview.counts.followups_overdue} hidden={hidden} />
      {items.length > 0 && <SectionRead read={ageRead} what="o tempo no estágio">
        {oldest && <button type="button" className="flex min-h-11 w-full flex-wrap items-baseline justify-between gap-2 rounded-xl border border-white/10 bg-card/40 px-4 py-3 text-left text-sm hover:border-white/20" onClick={() => onOpenDeal(oldest.deal)}>
          <span className="text-muted-foreground">Há mais tempo no estágio</span>
          <span className="font-semibold">{oldest.deal.title} · {oldest.days} {oldest.days === 1 ? 'dia' : 'dias'}</span>
        </button>}
      </SectionRead>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionHeading title="Negócios em aberto" />
        {onNew ? (
          <Button type="button" variant="outline" className="h-10 rounded-full border-white/15 px-4" onClick={() => onNew()}>
            <Plus className="mr-1.5 h-4 w-4" aria-hidden />
            Nova oportunidade
          </Button>
        ) : null}
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3 lg:gap-4">
        {columns.map((column) => (
          <section
            key={column.stage}
            aria-labelledby={`oportunidades-${column.stage}`}
            className="min-w-0 space-y-2.5 rounded-2xl border border-white/[0.07] bg-card/25 p-3"
            data-testid={`coluna-${column.stage}`}
          >
            <h2 id={`oportunidades-${column.stage}`} className="flex items-center gap-2 px-1 text-sm font-semibold text-stone-100">
              <StageLabel stage={column.stage} />
              <span className="text-xs font-medium tabular-nums text-muted-foreground">{column.items.length}</span>
            </h2>
            {column.items.length ? (
              <div className="space-y-2">
                {column.items.map((deal) => (
                  <OpportunityCard key={deal.id} deal={deal} age={byId.get(deal.id)} today={today} hidden={hidden} onOpen={onOpenDeal} />
                ))}
              </div>
            ) : (
              <PraxisEmptyState compact title={`Nenhuma oportunidade em ${column.label}.`}
                actionLabel={onNew ? 'Adicionar neste estágio' : undefined}
                onAction={onNew ? () => onNew(column.stage) : undefined} />
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
