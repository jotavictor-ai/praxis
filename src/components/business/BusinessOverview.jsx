import React from 'react';
import { Server, Wallet } from 'lucide-react';
import { PraxisEmptyState, SectionHeading } from '@/components/layout/PraxisPage';
import { opportunityColumns } from '@/lib/business';
import { cn } from '@/lib/utils';
import { ClientGroupHeader, DealCard, NoReadingBlock, OpportunityCard, StageLabel } from './BusinessBits';
import { ActivityChart, Funnel } from './OverviewCharts';
import ActivityBlock from './activity/ActivityBlock';
import InfraOverviewBlock from './infra/InfraOverviewBlock';
import BusinessMoneyBlock from './money/BusinessMoneyBlock';

export const MONEY_NO_READING = 'Os números entram quando o Midas começar a enviar.';
export const INFRA_NO_READING = 'A saúde dos serviços entra quando o Argos começar a enviar.';

const LINK_BUTTON =
  'inline-flex min-h-9 items-center rounded-full px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-white/[0.05] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** Faixa curta de números reais. Retornos vencidos só ganham destaque quando existem. */
function CountsStrip({ counts }) {
  const overdue = counts?.followups_overdue || 0;
  const items = [
    { key: 'clientes', label: 'Clientes ativos', value: counts?.clients_active ?? 0 },
    { key: 'portfolio', label: 'No portfólio', value: counts?.deals_portfolio ?? 0 },
    { key: 'oportunidades', label: 'Oportunidades abertas', value: counts?.deals_opportunities ?? 0 },
    { key: 'vencidos', label: 'Retornos vencidos', value: overdue, highlight: overdue > 0 },
  ];
  return (
    <dl
      className="grid grid-cols-2 overflow-hidden rounded-2xl border border-white/[0.07] bg-card/30 lg:grid-cols-4"
      data-testid="numeros-negocios"
    >
      {items.map((item, index) => (
        <div
          key={item.key}
          className={cn(
            'min-w-0 px-4 py-3.5',
            index % 2 === 1 && 'border-l border-white/[0.06]',
            index >= 2 && 'border-t border-white/[0.06] lg:border-t-0',
            index === 2 && 'lg:border-l',
          )}
          data-testid={`numero-${item.key}`}
          data-highlight={item.highlight ? 'true' : 'false'}
        >
          <dt className={cn('praxis-stat-label', item.highlight ? 'text-domain-gold' : 'text-muted-foreground')}>
            {item.label}
          </dt>
          <dd
            className={cn(
              'praxis-stat-value mt-1.5',
              item.highlight ? 'text-domain-gold' : 'text-stone-100',
            )}
          >
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function PortfolioPreview({ overview, onOpenDeal, onOpenClient, onNewDeal }) {
  const groups = overview?.portfolio?.clients || [];
  const own = overview?.portfolio?.own || [];
  if (!groups.length && !own.length) {
    return <PraxisEmptyState compact title="Nenhum negócio no portfólio ainda." actionLabel="Adicionar ao portfólio" onAction={() => onNewDeal()} />;
  }
  // Clientes numa grade própria (cada cliente com seus cartões) e Produtos próprios numa seção
  // abaixo, em grade: um grupo grande não estica a fileira dos clientes nem abre buraco embaixo deles.
  const cardsGrid = 'grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3';
  return (
    <div className="space-y-6">
      {groups.length ? (
        <div className="grid grid-cols-1 items-start gap-x-4 gap-y-5 md:grid-cols-2 xl:grid-cols-3" data-testid="visao-grade-clientes">
          {groups.map((group) => (
            <div key={group.client.id} className="min-w-0 space-y-1.5" data-testid="grupo-cliente">
              <ClientGroupHeader name={group.client.name} onOpen={() => onOpenClient(group.client)} />
              <div className="space-y-2">
                {group.deals.map((deal) => (
                  <DealCard key={deal.id} deal={deal} onOpen={onOpenDeal} />
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : null}
      {own.length ? (
        <div className="space-y-1.5" data-testid="grupo-produtos-proprios">
          <h3 className="flex min-h-11 items-center px-1 text-sm font-semibold text-stone-100">Produtos próprios</h3>
          <div className={cardsGrid}>
            {own.map((deal) => (
              <DealCard key={deal.id} deal={deal} onOpen={onOpenDeal} />
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function OpportunitiesPreview({ overview, today, hidden, onOpenDeal, onNewDeal }) {
  const columns = opportunityColumns(overview);
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
      {columns.map((column) => (
        <div key={column.stage} className="min-w-0 space-y-2" data-testid={`visao-estagio-${column.stage}`}>
          <h3 className="flex items-center gap-2 px-1 text-xs font-medium text-muted-foreground">
            <StageLabel stage={column.stage} />
            <span className="tabular-nums text-muted-foreground">{column.items.length}</span>
          </h3>
          {column.items.length ? (
            <div className="space-y-2">
              {column.items.map((deal) => (
                <OpportunityCard key={deal.id} deal={deal} today={today} hidden={hidden} onOpen={onOpenDeal} compact />
              ))}
            </div>
          ) : (
            <PraxisEmptyState compact title="Nada neste estágio." actionLabel="Adicionar oportunidade" onAction={() => onNewDeal({ stage: column.stage })} />
          )}
        </div>
      ))}
    </div>
  );
}

export function OverviewReadings({ hidden, onGoTab, onOpenDeal }) {
  return (
    <section className="grid grid-cols-1 items-start gap-4 md:grid-cols-2" aria-label="Dinheiro e Infra">
      <BusinessMoneyBlock hidden={hidden} onGoTab={onGoTab} noReading={<NoReadingBlock title="Dinheiro" sentence={MONEY_NO_READING} icon={Wallet} testId="visao-dinheiro" onOpen={() => onGoTab('dinheiro')} />} />
      <InfraOverviewBlock onGoTab={onGoTab} onOpenDeal={onOpenDeal} empty={<NoReadingBlock title="Infra" sentence={INFRA_NO_READING} icon={Server} testId="visao-infra" onOpen={() => onGoTab('infra')} />} />
    </section>
  );
}

export default function BusinessOverview({ overview, today, hidden, onOpenDeal, onOpenClient, onGoTab, onNewDeal }) {
  const counts = overview?.counts;
  return (
    <div className="space-y-8">
      <CountsStrip counts={counts} />
      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[1.12fr_1fr]">
        <Funnel hidden={hidden} />
        <ActivityChart today={today} onNewDeal={onNewDeal} />
      </div>

      <OverviewReadings hidden={hidden} onGoTab={onGoTab} onOpenDeal={onOpenDeal} />

      <section className="space-y-3" aria-labelledby="visao-portfolio">
        <SectionHeading
          title={<span id="visao-portfolio">Portfólio</span>}
          action={
            <button type="button" className={LINK_BUTTON} onClick={() => onGoTab('portfolio')}>
              Ver tudo
            </button>
          }
        />
        <PortfolioPreview overview={overview} onOpenDeal={onOpenDeal} onOpenClient={onOpenClient} onNewDeal={onNewDeal} />
      </section>

      <section className="space-y-3" aria-labelledby="visao-oportunidades">
        <SectionHeading
          title={<span id="visao-oportunidades">Oportunidades</span>}
          action={
            <button type="button" className={LINK_BUTTON} onClick={() => onGoTab('oportunidades')}>
              Ver tudo
            </button>
          }
        />
        <OpportunitiesPreview overview={overview} today={today} hidden={hidden} onOpenDeal={onOpenDeal} onNewDeal={onNewDeal} />
      </section>

      <ActivityBlock hidden={hidden} onOpenDeal={onOpenDeal} onOpenClient={onOpenClient} />
    </div>
  );
}
