import React from 'react';
import PortfolioCharts from './PortfolioCharts';
import { PraxisEmptyState, SectionHeading } from '@/components/layout/PraxisPage';
import { ChevronDown } from 'lucide-react';
import { SectionLoadError, SectionLoading } from '@/components/shared/SectionRead';
import { categoryLabel, clientStatusLabel, groupArchive } from '@/lib/business';
import { cn } from '@/lib/utils';
import { ClientGroupHeader, FOCUS_RING, FrenteStep, PRESS, ROW_SURFACE, StageTag } from './BusinessBits';

/** Linha de negócio: o topo abre o detalhe; o link da frente fica fora do botão. */
function DealRow({ deal, onOpen, showFrente = true }) {
  return (
    <article className={cn('min-w-0 px-3.5 py-3', ROW_SURFACE)} data-testid="portfolio-negocio">
      <button
        type="button"
        onClick={() => onOpen(deal)}
        className={cn('group flex min-h-11 w-full min-w-0 items-start justify-between gap-3 rounded-lg text-left', FOCUS_RING, PRESS)}
      >
        <span className="min-w-0">
          <span className="block text-sm font-medium leading-snug text-stone-100 [overflow-wrap:anywhere] group-hover:text-white">
            {deal.title}
          </span>
          <span className="mt-0.5 block text-xs text-muted-foreground">{categoryLabel(deal.category)}</span>
        </span>
        <StageTag stage={deal.stage} />
      </button>
      {deal.stage === 'perdido' && deal.lost_reason ? (
        <p className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">Motivo: {deal.lost_reason}</p>
      ) : null}
      {showFrente && deal.frente ? <FrenteStep frente={deal.frente} className="mt-2 border-t border-white/[0.05] pt-2" /> : null}
    </article>
  );
}

function Group({ title, header, deals, onOpenDeal, testId, showFrente }) {
  return (
    <section className="space-y-2" data-testid={testId}>
      {header || <h3 className="px-1 text-sm font-semibold text-stone-100">{title}</h3>}
      <div className="space-y-2">
        {deals.map((deal) => (
          <DealRow key={deal.id} deal={deal} onOpen={onOpenDeal} showFrente={showFrente} />
        ))}
      </div>
    </section>
  );
}

function Archive({ read, deals, clients, onOpenDeal, onOpenClient, onClose }) {
  if (read.status === 'loading') return <SectionLoading className="h-24" label="Carregando o arquivo" />;
  if (read.status === 'error') return <SectionLoadError what="o arquivo" read={read} />;
  const archive = groupArchive(deals, clients);
  if (!archive.clients.length && !archive.own.length) {
    return <PraxisEmptyState compact title="Nenhum negócio encerrado ou perdido." actionLabel="Fechar arquivo" onAction={onClose} />;
  }
  return (
    <div className="space-y-5" data-testid="arquivo">
      {archive.clients.map((group) => (
        <Group
          key={group.client.id}
          header={<ClientGroupHeader name={group.client.name} onOpen={() => onOpenClient(group.client)} />}
          deals={group.deals}
          onOpenDeal={onOpenDeal}
          showFrente={false}
        />
      ))}
      {archive.own.length ? (
        <Group title="Produtos próprios" deals={archive.own} onOpenDeal={onOpenDeal} showFrente={false} />
      ) : null}
    </div>
  );
}

export default function BusinessPortfolio({
  overview,
  otherClients,
  hidden,
  onNew,
  archiveOpen,
  onToggleArchive,
  archiveRead,
  archiveDeals,
  clients,
  onOpenDeal,
  onOpenClient,
}) {
  const groups = overview?.portfolio?.clients || [];
  const own = overview?.portfolio?.own || [];
  const archivedCount = overview?.counts?.archived || 0;

  return (
    <div className="space-y-6">
      <PortfolioCharts clients={clients} groups={groups} own={own} hidden={hidden} />
      {groups.length || own.length ? (
        <div className="space-y-6">
          <SectionHeading title="Negócios do portfólio" />
          {groups.map((group) => (
            <Group
              key={group.client.id}
              testId="portfolio-grupo-cliente"
              header={
                <ClientGroupHeader
                  name={group.client.name}
                  meta={clientStatusLabel(group.client.status)}
                  onOpen={() => onOpenClient(group.client)}
                />
              }
              deals={group.deals}
              onOpenDeal={onOpenDeal}
            />
          ))}
          {own.length ? (
            <Group title="Produtos próprios" testId="portfolio-produtos-proprios" deals={own} onOpenDeal={onOpenDeal} />
          ) : null}
        </div>
      ) : (
        <PraxisEmptyState compact title="Nenhum negócio no portfólio ainda." actionLabel={onNew ? 'Adicionar ao portfólio' : undefined} onAction={onNew} />
      )}

      {otherClients.length ? (
        <section className="space-y-2" data-testid="portfolio-outros-clientes">
          <h3 className="px-1 text-xs font-medium text-muted-foreground">Clientes sem negócio no portfólio</h3>
          <div className="divide-y divide-white/[0.05] rounded-xl border border-white/[0.06] bg-white/[0.015] px-2.5">
            {otherClients.map((client) => (
              <ClientGroupHeader
                key={client.id}
                name={client.name}
                meta={clientStatusLabel(client.status)}
                onOpen={() => onOpenClient(client)}
              />
            ))}
          </div>
        </section>
      ) : null}

      <section className="space-y-3">
        <button
          type="button"
          onClick={onToggleArchive}
          aria-expanded={archiveOpen}
          className={cn(
            'flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-white/[0.015] px-4 text-left text-sm font-medium text-stone-200 transition-colors hover:bg-white/[0.03]',
            FOCUS_RING,
          )}
        >
          <span>
            {archiveOpen ? 'Esconder arquivo' : 'Mostrar arquivo'}
            <span className="ml-2 text-xs font-normal text-muted-foreground">
              Encerrados e perdidos{archivedCount ? ` · ${archivedCount}` : ''}
            </span>
          </span>
          <ChevronDown
            aria-hidden
            className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none', archiveOpen && 'rotate-180')}
          />
        </button>
        {archiveOpen ? (
          <Archive onClose={onToggleArchive} read={archiveRead} deals={archiveDeals} clients={clients} onOpenDeal={onOpenDeal} onOpenClient={onOpenClient} />
        ) : null}
      </section>
    </div>
  );
}
