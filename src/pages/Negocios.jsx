import React, { lazy, Suspense, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, Briefcase, CheckCircle2, Plus, Server, UserPlus, Wallet } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { PageHero, PraxisEmptyState, StatGrid, StatTile } from '@/components/layout/PraxisPage';
import { SectionLoadError, SectionLoading } from '@/components/shared/SectionRead';
import { HideMoneyButton } from '@/components/finance/WalletHero';
import BusinessTabs, { BUSINESS_PANEL_ID, businessTabId } from '@/components/business/BusinessTabs';
import BusinessOverview, { INFRA_NO_READING, MONEY_NO_READING, OverviewReadings } from '@/components/business/BusinessOverview';
import BusinessPortfolio from '@/components/business/BusinessPortfolio';
import BusinessOpportunities from '@/components/business/BusinessOpportunities';
import BusinessSheet from '@/components/business/BusinessSheet';
import { useHideMoney } from '@/hooks/useHideMoney';
import { buildSectionRead, isReadable } from '@/lib/readState';
import { DEFAULT_BUSINESS_TAB, clientsOutsidePortfolio, isBusinessEmpty, resolveBusinessTab } from '@/lib/business';
import { fortalezaDateKey } from '@/lib/dates';

const InfraTab = lazy(() => import('@/components/business/infra/InfraTab'));
const BusinessMoneyTab = lazy(() => import('@/components/business/money/BusinessMoneyTab'));
const AgentBoardTab = lazy(() => import('@/components/business/board/AgentBoardTab'));

// Orientação para quem consulta, conforme as seções Midas e Argos do guia do Mission Control.
function SourceGuide({ money = false }) {
  return (
    <PraxisEmptyState compact icon={money ? Wallet : Server} title="Sem leitura"
      description={money ? MONEY_NO_READING : INFRA_NO_READING}
      action={<details className="w-full rounded-xl border border-border px-3 text-left">
        <summary className="min-h-11 cursor-pointer content-center text-center text-sm font-medium">Ver como os dados chegam</summary>
        <p className="pb-3 text-sm leading-relaxed text-stone-300">
          {money
            ? 'O Midas envia parcelas, custos e mensalidades quando confere o cadastro financeiro. Os valores aparecem aqui depois desse envio.'
            : 'O Argos envia o estado dos serviços a cada checagem. Abra um monitor para ver o horário e o histórico das leituras.'}
        </p>
      </details>} />
  );
}

function PanelSkeleton() {
  return (
    <div className="space-y-6">
      <SectionLoading className="h-[7.5rem] lg:h-[4.75rem]" label="Carregando os negócios" />
      <SectionLoading className="h-40" label="Carregando o portfólio" />
      <SectionLoading className="h-40" label="Carregando as oportunidades" />
    </div>
  );
}

function CommandHero({ counts, activeDeals }) {
  const portfolio = counts?.deals_portfolio ?? 0;
  const opportunities = counts?.deals_opportunities ?? 0;
  const overdue = counts?.followups_overdue ?? 0;
  const portfolioShare = activeDeals > 0 ? portfolio / activeDeals * 100 : 0;
  return (
    <Card data-testid="mc-command-hero" className="relative mt-4 overflow-hidden border-primary/20 bg-background/70 p-4 sm:p-5">
      <div aria-hidden className="pointer-events-none absolute inset-y-0 left-0 w-1 bg-primary" />
      <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.16em] text-primary sm:mb-2">Estado dos negócios</p>
      <div className="grid grid-cols-[minmax(0,0.7fr)_minmax(0,1fr)] items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(15rem,0.8fr)] sm:gap-5">
        <div className="min-w-0">
          <StatTile emphasis="hero" label="Negócios ativos" value={activeDeals}
            period="Agora · portfólio + oportunidades" className="border-0 bg-transparent !p-0" valueClassName="!text-5xl sm:!text-7xl" />
        </div>
        <div className="min-w-0 space-y-2.5 rounded-xl border border-white/[0.08] bg-card/70 p-2.5 sm:p-4">
          <p className="flex items-start gap-1.5 text-xs font-medium leading-snug text-stone-100 sm:items-center sm:text-sm">
            {overdue ? <AlertCircle className="size-4 shrink-0 text-primary" aria-hidden /> : <CheckCircle2 className="size-4 shrink-0 text-primary" aria-hidden />}
            {overdue ? `${overdue} ${overdue === 1 ? 'retorno vencido' : 'retornos vencidos'}` : 'Nenhum retorno vencido'}
          </p>
          <div className="flex h-1.5 overflow-hidden rounded-full bg-white/[0.08]" aria-hidden>
            <span className="bg-primary" style={{ width: `${portfolioShare}%` }} />
            <span className="bg-[hsl(var(--chart-3))]" style={{ width: `${activeDeals > 0 ? 100 - portfolioShare : 0}%` }} />
          </div>
          <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] tabular-nums text-stone-300 sm:text-xs">
            <span>{portfolio} no portfólio</span>
            <span>{opportunities} {opportunities === 1 ? 'oportunidade' : 'oportunidades'}</span>
          </p>
        </div>
      </div>
    </Card>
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
  const activeDeals = readable ? (overview.counts?.deals_portfolio || 0) + (overview.counts?.deals_opportunities || 0) : null;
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

  const linkedClientId = searchParams.get('cliente');
  const linkedPanel = linkedClientId ? { view: 'client', id: linkedClientId } : null;
  const changePanel = (nextPanel) => {
    setPanel(nextPanel);
    if (linkedClientId) {
      const next = new URLSearchParams(searchParams);
      next.delete('cliente');
      setSearchParams(next, { replace: true });
    }
  };

  const openDeal = (deal) => setPanel({ view: 'deal', id: deal.id, title: deal.title });
  const openClient = (client) => setPanel({ view: 'client', id: client.id, title: client.name });
  const newClient = () => setPanel({ view: 'newClient' });
  const newDeal = (preset = { stage: 'implantacao' }) => setPanel({ view: 'newDeal', preset });
  const newOpportunity = (stage = 'potencial') => newDeal({ stage });

  const readDependent = tab === 'visao' || tab === 'portfolio' || tab === 'oportunidades';

  let content = null;
  if (tab === 'dinheiro') {
    content = <BusinessMoneyTab hidden={hide.hidden} onOpenDeal={openDeal} noReading={<SourceGuide money />} />;
  } else if (tab === 'infra') {
    content = <InfraTab onOpenDeal={openDeal} empty={<SourceGuide />} />;
  } else if (tab === 'quadro') {
    content = <AgentBoardTab />;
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
        hidden={hide.hidden}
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
      <PageHero data-testid="negocios-cabecalho" title="Negócios" kicker="Mission Control" kickerIcon={Briefcase}
        accessory={<HideMoneyButton hide={hide} className="order-1 ml-auto sm:order-2" />}
        action={(
          <>
            <Button type="button" className="min-h-11 flex-auto gap-1.5 rounded-full px-3 font-semibold transition-transform motion-safe:hover:-translate-y-0.5 motion-reduce:transition-none sm:flex-none sm:px-4" onClick={() => newDeal()}>
              <Plus className="h-4 w-4" aria-hidden />
              Novo negócio
            </Button>
            <Button type="button" variant="outline" className="min-h-11 flex-auto gap-1.5 rounded-full border-white/15 px-3 transition-transform motion-safe:hover:-translate-y-0.5 motion-reduce:transition-none sm:flex-none sm:px-4" onClick={newClient}>
              <UserPlus className="h-4 w-4" aria-hidden />
              Novo cliente
            </Button>
          </>
        )}
      >
        {readable && tab !== 'dinheiro' && tab !== 'infra' && tab !== 'quadro' ? (tab === 'visao' ? <CommandHero counts={overview.counts} activeDeals={activeDeals} /> : <StatGrid className="sm:grid-cols-2">
          <StatTile emphasis="hero" label="Negócios ativos" value={activeDeals} period="No portfólio e em oportunidades" />
        </StatGrid>) : !readable && read.status !== 'error' && tab !== 'dinheiro' && tab !== 'infra' && tab !== 'quadro' ? <div data-testid="negocios-hero-skeleton" className="mt-4 rounded-2xl border border-border bg-background/40 p-4 sm:p-5" role="status" aria-label="Carregando negócios ativos">
          <Skeleton className="h-4 w-32" /><Skeleton className="mt-3 h-11 w-16" /><Skeleton className="mt-3 h-3 w-44" />
        </div> : null}
      </PageHero>

      <BusinessTabs tab={tab} onChange={goTab} />

      <div
        id={BUSINESS_PANEL_ID}
        role="tabpanel"
        aria-labelledby={businessTabId(tab)}
        aria-busy={readDependent && !readable && read.status !== 'error' ? true : undefined}
        tabIndex={0}
        className="rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
      >
        <Suspense fallback={<PanelSkeleton />}>{content}</Suspense>
        {tab === 'visao' && (!readable || empty) && <div className="mt-6">
          <OverviewReadings hidden={hide.hidden} onGoTab={goTab} onOpenDeal={openDeal} />
        </div>}
      </div>

      <BusinessSheet panel={panel || linkedPanel} onPanel={changePanel} onClose={() => changePanel(null)} today={today} hidden={hide.hidden} />
    </div>
  );
}
