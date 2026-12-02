import React, { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Briefcase, Plus, Server, UserPlus, Wallet } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { Button } from '@/components/ui/button';
import { PraxisEmptyState } from '@/components/layout/PraxisPage';
import { SectionLoadError, SectionLoading } from '@/components/shared/SectionRead';
import { HideMoneyButton } from '@/components/finance/WalletHero';
import BusinessTabs, { BUSINESS_PANEL_ID, businessTabId } from '@/components/business/BusinessTabs';
import BusinessOverview, { INFRA_NO_READING, MONEY_NO_READING } from '@/components/business/BusinessOverview';
import BusinessPortfolio from '@/components/business/BusinessPortfolio';
import BusinessOpportunities from '@/components/business/BusinessOpportunities';
import BusinessSheet from '@/components/business/BusinessSheet';
import InfraTab from '@/components/business/infra/InfraTab';
import BusinessMoneyTab from '@/components/business/money/BusinessMoneyTab';
import { useHideMoney } from '@/hooks/useHideMoney';
import { buildSectionRead, isReadable } from '@/lib/readState';
import { DEFAULT_BUSINESS_TAB, clientsOutsidePortfolio, isBusinessEmpty, resolveBusinessTab } from '@/lib/business';
import { fortalezaDateKey } from '@/lib/dates';

function PanelSkeleton() {
  return (
    <div className="space-y-6">
      <SectionLoading className="h-[7.5rem] lg:h-[4.75rem]" label="Carregando os negócios" />
      <SectionLoading className="h-40" label="Carregando o portfólio" />
      <SectionLoading className="h-40" label="Carregando as oportunidades" />
    </div>
  );
}

export default function Negocios() {
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = resolveBusinessTab(searchParams.get('aba'));
  const hide = useHideMoney();
  const today = fortalezaDateKey();
  const [panel, setPanel] = useState(null);
  const [archiveOpen, setArchiveOpen] = useState(false);

  const overviewQuery = useQuery({ queryKey: ['business', 'overview'], queryFn: () => praxisApi.business.overview() });
  const clientsQuery = useQuery({ queryKey: ['business', 'clients'], queryFn: () => praxisApi.business.clients.list() });
  const archiveQuery = useQuery({
    queryKey: ['business', 'deals', 'todos'],
    queryFn: () => praxisApi.business.deals.list(),
    enabled: archiveOpen && tab === 'portfolio',
  });
  const read = buildSectionRead([overviewQuery, clientsQuery]);
  const archiveRead = buildSectionRead([archiveQuery]);
  const overview = overviewQuery.data;
  const clients = clientsQuery.data;
  const readable = isReadable(read) && Boolean(overview) && Array.isArray(clients);
  const empty = readable && isBusinessEmpty(overview, clients);
  const otherClients = useMemo(() => (readable ? clientsOutsidePortfolio(clients, overview) : []), [readable, clients, overview]);

  /**
   * Aba nova entra no histórico (o voltar do navegador volta de aba); a visão geral não suja a URL.
   * O mês é só da aba Dinheiro: sai da URL nas outras, e o voltar devolve a entrada com o mês.
   */
  const goTab = (id) => {
    if (id === tab) return;
    const next = new URLSearchParams(searchParams);
    if (id !== 'dinheiro') next.delete('mes');
    if (id === DEFAULT_BUSINESS_TAB) next.delete('aba');
    else next.set('aba', id);
    setSearchParams(next);
  };

  const openDeal = (deal) => setPanel({ view: 'deal', id: deal.id, title: deal.title });
  const openClient = (client) => setPanel({ view: 'client', id: client.id, title: client.name });
  const newClient = () => setPanel({ view: 'newClient' });
  const newDeal = (preset = { stage: 'implantacao' }) => setPanel({ view: 'newDeal', preset });
  const newOpportunity = () => newDeal({ stage: 'potencial' });

  const readDependent = tab === 'visao' || tab === 'portfolio' || tab === 'oportunidades';

  let content = null;
  if (tab === 'dinheiro') {
    content = <BusinessMoneyTab hidden={hide.hidden} onOpenDeal={openDeal} noReading={<PraxisEmptyState compact icon={Wallet} title="Sem leitura" description={MONEY_NO_READING} />} />;
  } else if (tab === 'infra') {
    content = <InfraTab onOpenDeal={openDeal} empty={<PraxisEmptyState compact icon={Server} title="Sem leitura" description={INFRA_NO_READING} />} />;
  } else if (read.status === 'error') {
    content = <SectionLoadError what="os negócios" read={read} testId="negocios-erro" />;
  } else if (!readable) {
    content = <PanelSkeleton />;
  } else if (empty) {
    content = (
      <PraxisEmptyState
        icon={Briefcase}
        tone="gold"
        title="Nenhum cliente nem negócio ainda"
        description="Clientes, projetos, serviços e oportunidades aparecem aqui."
        action={
          <>
            <Button type="button" className="h-11 rounded-full px-5 font-semibold" onClick={newClient}>
              Novo cliente
            </Button>
            <Button type="button" variant="outline" className="h-11 rounded-full border-white/15 px-5" onClick={() => newDeal()}>
              Novo negócio
            </Button>
          </>
        }
      />
    );
  } else if (tab === 'visao') {
    content = (
      <BusinessOverview
        overview={overview}
        today={today}
        hidden={hide.hidden}
        onOpenDeal={openDeal}
        onOpenClient={openClient}
        onGoTab={goTab}
      />
    );
  } else if (tab === 'portfolio') {
    content = (
      <BusinessPortfolio
        overview={overview}
        otherClients={otherClients}
        archiveOpen={archiveOpen}
        onToggleArchive={() => setArchiveOpen((value) => !value)}
        archiveRead={archiveRead}
        archiveDeals={archiveQuery.data || []}
        clients={clients}
        onOpenDeal={openDeal}
        onOpenClient={openClient}
      />
    );
  } else if (tab === 'oportunidades') {
    content = (
      <BusinessOpportunities overview={overview} today={today} hidden={hide.hidden} onOpenDeal={openDeal} onNew={newOpportunity} />
    );
  }

  return (
    <div className="praxis-page space-y-6">
      <section className="praxis-page-hero !p-4 sm:!p-6" data-testid="negocios-cabecalho">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-4">
          <div className="min-w-0 flex-1 space-y-1">
            <p className="praxis-kicker-row">
              <Briefcase className="h-4 w-4 shrink-0 opacity-90" aria-hidden />
              <span>Clientes e projetos</span>
            </p>
            <h1 className="praxis-title text-2xl font-bold leading-[1.15] sm:text-4xl">Negócios</h1>
          </div>
          {/* No celular: ocultar valores ao lado do título e as duas ações embaixo, lado a lado.
              Se não couberem (tela estreita, barra de rolagem fixa, fonte de reserva mais larga),
              a segunda desce e cada uma ocupa a linha: nunca passam da borda do cartão. */}
          <HideMoneyButton hide={hide} className="order-2 sm:order-3" />
          <div className="order-3 flex w-full flex-wrap items-center gap-2 sm:order-2 sm:w-auto sm:flex-nowrap">
            <Button type="button" className="h-10 flex-auto gap-1.5 rounded-full px-3 font-semibold sm:flex-none sm:px-4" onClick={() => newDeal()}>
              <Plus className="h-4 w-4" aria-hidden />
              Novo negócio
            </Button>
            <Button type="button" variant="outline" className="h-10 flex-auto gap-1.5 rounded-full border-white/15 px-3 sm:flex-none sm:px-4" onClick={newClient}>
              <UserPlus className="h-4 w-4" aria-hidden />
              Novo cliente
            </Button>
          </div>
        </div>
      </section>

      <BusinessTabs tab={tab} onChange={goTab} />

      <div
        id={BUSINESS_PANEL_ID}
        role="tabpanel"
        aria-labelledby={businessTabId(tab)}
        aria-busy={readDependent && !readable && read.status !== 'error' ? true : undefined}
        tabIndex={0}
        className="focus-visible:outline-none"
      >
        {content}
      </div>

      <BusinessSheet panel={panel} onPanel={setPanel} onClose={() => setPanel(null)} today={today} hidden={hide.hidden} />
    </div>
  );
}
