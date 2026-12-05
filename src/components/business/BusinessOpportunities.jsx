import React from 'react';
import { PraxisEmptyState } from '@/components/layout/PraxisPage';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { opportunityColumns } from '@/lib/business';
import { OpportunityCard } from './BusinessBits';

/**
 * Três colunas no computador (Potencial, Prospecção, Negociação) e uma seção abaixo da outra
 * no celular. Sem arrastar: o estágio muda pelo seletor no detalhe.
 */
export default function BusinessOpportunities({ overview, today, hidden, onOpenDeal, onNew }) {
  const columns = opportunityColumns(overview);
  return (
    <div className="space-y-5">
      <div className="flex items-center justify-end">
        <Button type="button" variant="outline" className="h-10 rounded-full border-white/15 px-4" onClick={() => onNew()}>
          <Plus className="mr-1.5 h-4 w-4" aria-hidden />
          Nova oportunidade
        </Button>
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3 lg:gap-4">
        {columns.map((column) => (
          <section
            key={column.stage}
            aria-labelledby={`oportunidades-${column.stage}`}
            className="min-w-0 space-y-2.5 lg:rounded-2xl lg:border lg:border-white/[0.05] lg:bg-white/[0.012] lg:p-3"
            data-testid={`coluna-${column.stage}`}
          >
            <h2 id={`oportunidades-${column.stage}`} className="flex items-center gap-2 px-1 text-sm font-semibold text-stone-100">
              {column.label}
              <span className="text-xs font-medium tabular-nums text-muted-foreground">{column.items.length}</span>
            </h2>
            {column.items.length ? (
              <div className="space-y-2">
                {column.items.map((deal) => (
                  <OpportunityCard key={deal.id} deal={deal} today={today} hidden={hidden} onOpen={onOpenDeal} />
                ))}
              </div>
            ) : (
              <PraxisEmptyState compact title={`Nenhuma oportunidade em ${column.label}.`}
                actionLabel="Adicionar neste estágio" onAction={() => onNew(column.stage)} />
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
