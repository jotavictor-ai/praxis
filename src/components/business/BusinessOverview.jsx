import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Layers3, Server, Wallet } from 'lucide-react';
import { PraxisEmptyState, SectionHeading } from '@/components/layout/PraxisPage';
import { SourceFreshnessBadge } from '@/components/shared/StatusBadge';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { opportunityColumns } from '@/lib/business';
import { currentInfra } from '@/lib/businessInfraSeries';
import { freshness } from '@/lib/infra';
import { cn } from '@/lib/utils';
import { ClientGroupHeader, DealCard, NoReadingBlock, OpportunityCard, StageLabel } from './BusinessBits';
import { ActivityChart, Funnel } from './OverviewCharts';
import ActivityBlock from './activity/ActivityBlock';
import InfraOverviewBlock from './infra/InfraOverviewBlock';
import { StateBadge, useInfraOverview, useNow } from './infra/InfraBits';
import BusinessMoneyBlock from './money/BusinessMoneyBlock';

export const MONEY_NO_READING = 'Os números entram quando o Midas começar a enviar.';
export const INFRA_NO_READING = 'A saúde dos serviços entra quando o Argos começar a enviar.';

const LINK_BUTTON =
  'inline-flex min-h-11 items-center rounded-full px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-white/[0.05] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** Faixa curta de números reais. Retornos vencidos só ganham destaque semântico quando existem. */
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
      className="grid grid-cols-2 gap-2.5 lg:grid-cols-4"
      data-testid="numeros-negocios"
    >
      {items.map((item) => (
        <div
          key={item.key}
          className={cn(
            'min-w-0 rounded-xl border border-white/[0.07] bg-card/40 px-3.5 py-3',
            item.highlight && 'border-destructive/35 bg-destructive/[0.08]',
          )}
          data-testid={`numero-${item.key}`}
          data-highlight={item.highlight ? 'true' : 'false'}
        >
          <dt className={cn('praxis-stat-label', item.highlight ? 'text-destructive' : 'text-muted-foreground')}>
            {item.label}
          </dt>
          <dd
            className={cn(
              'praxis-stat-value mt-1.5',
              item.highlight ? 'text-destructive' : 'text-stone-100',
            )}
          >
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function resolveBatchFreshness(entries) {
  const withMonitor = entries.filter((entry) => entry.monitor && entry.freshness?.text);
  if (!withMonitor.length) return null;
  const freq = new Map();
  for (const entry of withMonitor) {
    const text = entry.freshness.text;
    freq.set(text, (freq.get(text) || 0) + 1);
  }
  const uniqueTexts = [...freq.keys()];
  const sharedText = uniqueTexts.length === 1
    ? uniqueTexts[0]
    : [...freq.entries()].sort((a, b) => b[1] - a[1])[0]?.[1] >= 2
      ? [...freq.entries()].sort((a, b) => b[1] - a[1])[0][0]
      : null;
  if (!sharedText) return null;
  const states = withMonitor.map((entry) => entry.monitor.state);
  const badgeState = states.includes('falha')
    ? 'error'
    : states.includes('atencao') || states.includes('sem_leitura')
      ? 'stale'
      : 'fresh';
  return { text: sharedText, state: badgeState };
}

function AgentFronts({ overview, onOpenDeal, onNewDeal }) {
  const infraQuery = useInfraOverview();
  const now = useNow();
  const monitors = currentInfra(infraQuery.data, now)?.groups.flatMap((group) => group.monitors) || [];
  const deals = [...(overview?.portfolio?.clients || []).flatMap((group) => group.deals || []), ...(overview?.portfolio?.own || [])]
    .filter((deal) => deal.category === 'agente_ia' || deal.frente)
    .slice(0, 3);

  const entries = deals.map((deal) => {
    const linked = monitors.filter((monitor) => monitor.deals?.some((item) => item.id === deal.id));
    const monitor = ['falha', 'atencao', 'sem_leitura', 'ok']
      .map((state) => linked.find((item) => item.state === state)).find(Boolean) || null;
    return { deal, monitor, freshness: monitor ? freshness(monitor, now) : null };
  });
  const batchFreshness = resolveBatchFreshness(entries);

  return (
    <Card className="min-w-0 space-y-4 p-4 sm:p-5" data-testid="mc-agent-fronts">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionHeading title="Agentes e frentes" size="sm" icon={Layers3} iconClassName="text-ai-foreground" />
        {batchFreshness ? (
          <SourceFreshnessBadge
            source="Argos"
            updatedLabel={batchFreshness.text}
            state={batchFreshness.state}
          />
        ) : null}
      </div>
      {entries.length ? <div className="space-y-2.5">
        {entries.map(({ deal, monitor, freshness: itemFreshness }) => {
          const isAgent = deal.category === 'agente_ia';
          const frenteSlug = deal.frente?.slug || deal.frente_slug || null;
          const showCardFreshness = Boolean(itemFreshness?.text && itemFreshness.text !== batchFreshness?.text);
          return (
            <div
              key={deal.id}
              className="flex min-w-0 flex-col gap-1.5 rounded-xl border border-white/[0.08] bg-background/50 p-2 transition-[background-color,border-color] duration-200 hover:border-primary/25 hover:bg-background/80 sm:flex-row sm:items-center"
            >
              <button
                type="button"
                onClick={() => onOpenDeal(deal)}
                className="group flex min-h-16 w-full min-w-0 flex-1 items-center gap-3 rounded-lg p-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span
                  className={cn(
                    'flex size-10 shrink-0 items-center justify-center rounded-xl border',
                    isAgent
                      ? 'border-ai/30 bg-ai/12 text-ai-foreground'
                      : 'border-primary/20 bg-primary/10 text-primary',
                  )}
                >
                  <Layers3 className="size-5" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-stone-100">{deal.title}</span>
                  <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                    {deal.frente?.name ? `Frente ${deal.frente.name}` : deal.client?.name || 'Produto próprio'}
                  </span>
                  <span className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                    <span className="font-medium"><StageLabel stage={deal.stage} /></span>
                    {monitor ? (
                      <>
                        <StateBadge state={monitor.state} />
                        {showCardFreshness ? <span className="text-muted-foreground">{itemFreshness.text}</span> : null}
                      </>
                    ) : (
                      <span className="text-muted-foreground">
                        {infraQuery.isError ? 'Leitura indisponível' : infraQuery.data ? 'Sem monitor ligado' : 'Lendo monitores'}
                      </span>
                    )}
                  </span>
                </span>
                <ArrowUpRight className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden />
              </button>
              {frenteSlug ? (
                <Link
                  to="/frentes"
                  className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1 rounded-full border border-white/[0.08] bg-white/[0.03] px-3 text-xs font-medium text-primary transition-colors hover:border-primary/30 hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:self-center"
                  aria-label={`Abrir frente ${deal.frente?.name || deal.title}`}
                >
                  Abrir frente
                  <ArrowUpRight className="size-3.5" aria-hidden />
                </Link>
              ) : null}
            </div>
          );
        })}
      </div> : <div className="flex min-h-44 flex-col items-center justify-center rounded-xl border border-dashed border-white/[0.1] bg-background/30 p-4 text-center">
        <Layers3 className="mb-3 size-9 text-ai-foreground/80" aria-hidden />
        <p className="text-sm font-medium text-stone-100">Nenhum agente ou frente no portfólio</p>
        <Button type="button" variant="outline" className="mt-3 min-h-11 rounded-full" onClick={() => onNewDeal()}>Adicionar negócio</Button>
      </div>}
    </Card>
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

export function OverviewReadings({ hidden, onGoTab, onOpenDeal, isOwner = true }) {
  return (
    <section className={cn('grid grid-cols-1 items-start gap-4', isOwner && 'md:grid-cols-2')} aria-label={isOwner ? 'Dinheiro e Infra' : 'Dinheiro'}>
      <BusinessMoneyBlock hidden={hidden} onGoTab={onGoTab} noReading={<NoReadingBlock title="Dinheiro" sentence={MONEY_NO_READING} icon={Wallet} testId="visao-dinheiro" onOpen={() => onGoTab('dinheiro')} />} />
      {isOwner ? <InfraOverviewBlock onGoTab={onGoTab} onOpenDeal={onOpenDeal} empty={<NoReadingBlock title="Infra" sentence={INFRA_NO_READING} icon={Server} testId="visao-infra" onOpen={() => onGoTab('infra')} />} /> : null}
    </section>
  );
}

export default function BusinessOverview({ overview, today, hidden, onOpenDeal, onOpenClient, onGoTab, onNewDeal, isOwner = true }) {
  const counts = overview?.counts;
  return (
    <div className="space-y-6">
      <div className={cn('grid min-w-0 items-start gap-4', isOwner && 'lg:grid-cols-[minmax(0,1.35fr)_minmax(18rem,0.8fr)]')}>
        <ActivityChart today={today} onNewDeal={onNewDeal} />
        {isOwner ? <AgentFronts overview={overview} onOpenDeal={onOpenDeal} onNewDeal={onNewDeal} /> : null}
      </div>
      <CountsStrip counts={counts} />
      <ActivityBlock hidden={hidden} onOpenDeal={onOpenDeal} onOpenClient={onOpenClient} />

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

      <OverviewReadings hidden={hidden} onGoTab={onGoTab} onOpenDeal={onOpenDeal} isOwner={isOwner} />
      <Funnel hidden={hidden} />
    </div>
  );
}
