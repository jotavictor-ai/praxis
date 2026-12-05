import React, { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Briefcase, Plus, Server, UserPlus, Wallet } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { Button } from '@/components/ui/button';
import { PageHero, PraxisEmptyState } from '@/components/layout/PraxisPage';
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
  const newOpportunity = (stage = 'potencial') => newDeal({ stage });

  const readDependent = tab === 'visao' || tab === 'portfolio' || tab === 'oportunidades';

  let content = null;
  if (tab === 'dinheiro') {
    content = <BusinessMoneyTab hidden={hide.hidden} onOpenDeal={openDeal} noReading={<PraxisEmptyState compact icon={Wallet} title="Sem leitura" description={MONEY_NO_READING} actionLabel="Cadastrar negócio" onAction={() => newDeal()} />} />;
  } else if (tab === 'infra') {
    content = <InfraTab onOpenDeal={openDeal} empty={(refresh) => <PraxisEmptyState compact icon={Server} title="Sem leitura" description={INFRA_NO_READING} actionLabel="Atualizar monitores" onAction={refresh} />} />;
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
        onNewDeal={newDeal}
      />
    );
  } else if (tab === 'portfolio') {
    content = (
      <BusinessPortfolio
        overview={overview}
        otherClients={otherClients}
        onNew={() => newDeal()}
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
      <PageHero data-testid="negocios-cabecalho" title="Negócios" kicker="Clientes e projetos" kickerIcon={Briefcase}
        accessory={<HideMoneyButton hide={hide} className="order-1 ml-auto sm:order-2" />}
        action={(
          <>
            <Button type="button" className="h-10 flex-auto gap-1.5 rounded-full px-3 font-semibold sm:flex-none sm:px-4" onClick={() => newDeal()}>
              <Plus className="h-4 w-4" aria-hidden />
              Novo negócio
            </Button>
            <Button type="button" variant="outline" className="h-10 flex-auto gap-1.5 rounded-full border-white/15 px-3 sm:flex-none sm:px-4" onClick={newClient}>
              <UserPlus className="h-4 w-4" aria-hidden />
              Novo cliente
            </Button>
          </>
        )}
      />

      <BusinessTabs tab={tab} onChange={goTab} />

      <div
        id={BUSINESS_PANEL_ID}
        role="tabpanel"
        aria-labelledby={businessTabId(tab)}
        aria-busy={readDependent && !readable && read.status !== 'error' ? true : undefined}
        tabIndex={0}
        className="rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
      >
        {content}
      </div>

      <BusinessSheet panel={panel} onPanel={setPanel} onClose={() => setPanel(null)} today={today} hidden={hide.hidden} />
    </div>
  );
}
