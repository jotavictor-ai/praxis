import React, { lazy, Suspense, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, Briefcase, CheckCircle2, ClipboardList, Plus, Server, UserPlus, Wallet } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { PageHero, PraxisEmptyState, StatGrid, StatTile } from '@/components/layout/PraxisPage';
import { SectionLoadError, SectionLoading } from '@/components/shared/SectionRead';
import { HideMoneyButton } from '@/components/finance/WalletHero';
import BusinessTabs, { BUSINESS_PANEL_ID, businessTabId } from '@/components/business/BusinessTabs';
import BusinessOverview, { INFRA_NO_READING, MONEY_NO_READING, OverviewReadings } from '@/components/business/BusinessOverview';
import BusinessPortfolio from '@/components/business/BusinessPortfolio';
import BusinessOpportunities from '@/components/business/BusinessOpportunities';
import BusinessSimpleView from '@/components/business/BusinessSimpleView';
import BusinessSheet from '@/components/business/BusinessSheet';
import { useInfraOverview, useNow } from '@/components/business/infra/InfraBits';
import { useHideMoney } from '@/hooks/useHideMoney';
import { useAuth } from '@/lib/AuthContext';
import { buildSectionRead, isReadable } from '@/lib/readState';
import { getEntitlementAccess, isLegacyOwnerUser, isPlanRequiredError, shouldShowBusinessShowcase } from '@/lib/planAccess';
import { PlanReadOnlyCard } from '@/components/shared/PlanRequiredCard';
import BusinessModuleShowcase from '@/components/shared/BusinessModuleShowcase';
import {
  DEFAULT_BUSINESS_TAB,
  OPPORTUNITY_STAGES,
  clientsOutsidePortfolio,
  isBusinessEmpty,
  needsMoneyConfirmation,
  resolveBusinessTab,
} from '@/lib/business';
import { currentInfra, infraBlockState } from '@/lib/businessInfraSeries';
import { fortalezaDateKey } from '@/lib/dates';

const InfraTab = lazy(() => import('@/components/business/infra/InfraTab'));
const BusinessMoneyTab = lazy(() => import('@/components/business/money/BusinessMoneyTab'));
const AgentBoardTab = lazy(() => import('@/components/business/board/AgentBoardTab'));

// Orientação para quem consulta, conforme as seções Midas e Argos do guia do Controle de Missão.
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

function countUnconfirmedDeals(overview) {
  if (!overview) return 0;
  const portfolioDeals = [
    ...(overview.portfolio?.clients || []).flatMap((group) => group.deals || []),
    ...(overview.portfolio?.own || []),
  ];
  const opportunityDeals = OPPORTUNITY_STAGES.flatMap((stage) => overview.opportunities?.[stage] || []);
  const seen = new Set();
  let count = 0;
  for (const deal of [...portfolioDeals, ...opportunityDeals]) {
    if (!deal?.id || seen.has(deal.id)) continue;
    seen.add(deal.id);
    if (needsMoneyConfirmation(deal)) count += 1;
  }
  return count;
}

function resolveInfraIndicator(infraRead, infraOverview) {
  const state = infraBlockState(infraRead, infraOverview);
  if (state === 'loading') {
    return { value: 'Lendo...', period: 'Consultando monitores', tone: undefined };
  }
  if (state === 'error') {
    return { value: 'Indisponível', period: 'Erro ao consultar Argos', tone: 'danger' };
  }
  if (state === 'empty' || state === 'noReading') {
    return { value: 'Sem leitura', period: 'Aguardando envio do Argos', tone: undefined };
  }
  const counts = infraOverview.counts || {};
  const total = (counts.ok || 0) + (counts.atencao || 0) + (counts.falha || 0) + (counts.sem_leitura || 0);
  if (counts.falha > 0) {
    return {
      value: `${counts.falha} ${counts.falha === 1 ? 'falha' : 'falhas'}`,
      period: `${counts.ok} de ${total} saudáveis`,
      tone: 'danger',
    };
  }
  if (counts.atencao > 0) {
    return {
      value: `${counts.atencao} em atenção`,
      period: `${counts.ok} de ${total} saudáveis`,
      tone: 'warning',
    };
  }
  if (counts.sem_leitura > 0) {
    return {
      value: `${counts.ok}/${total} ok`,
      period: `${counts.sem_leitura} sem leitura atual`,
      tone: 'warning',
    };
  }
  return {
    value: 'Saudável',
    period: `${counts.ok} ${counts.ok === 1 ? 'monitor ativo' : 'monitores ativos'}`,
    tone: 'success',
  };
}

/**
 * Valores a confirmar são do João; itens abertos no quadro são do kanban dos agentes.
 * Sem leitura do quadro, o indicador não soma zero no lugar dele nem afirma que está tudo em dia.
 */
function resolvePendingIndicator(unconfirmed, boardRead, boardData) {
  const valuesPart = unconfirmed > 0
    ? `${unconfirmed} ${unconfirmed === 1 ? 'valor a confirmar' : 'valores a confirmar'}`
    : 'Nenhum valor a confirmar';
  const boardOk = isReadable(boardRead)
    && boardData?.available === true
    && Number.isFinite(boardData?.summary?.open_count);
  if (!boardOk) {
    const boardPart = boardRead?.status === 'loading' ? 'Lendo o quadro dos agentes' : 'Sem leitura do quadro dos agentes';
    return {
      label: 'Valores a confirmar',
      value: unconfirmed,
      period: `${valuesPart} · ${boardPart}`,
      tone: unconfirmed > 0 ? 'warning' : undefined,
      icon: ClipboardList,
    };
  }
  const boardOpen = boardData.summary.open_count;
  const total = unconfirmed + boardOpen;
  const boardPart = boardOpen === 0
    ? 'Quadro dos agentes sem item aberto'
    : `${boardOpen} ${boardOpen === 1 ? 'item aberto' : 'itens abertos'} no quadro dos agentes`;
  return {
    label: 'A confirmar e no quadro',
    value: total,
    period: `${valuesPart} · ${boardPart}`,
    tone: total > 0 ? 'warning' : 'success',
    icon: total > 0 ? ClipboardList : CheckCircle2,
  };
}

function CommandHero({ overview, activeDeals, infraRead, infraOverview, boardRead, boardData, isOwner = true }) {
  const counts = overview?.counts;
  const portfolio = counts?.deals_portfolio ?? 0;
  const opportunities = counts?.deals_opportunities ?? 0;
  const overdue = counts?.followups_overdue ?? 0;
  const infraMetric = isOwner ? resolveInfraIndicator(infraRead, infraOverview) : null;

  const unconfirmed = countUnconfirmedDeals(overview);
  const pendingMetric = isOwner ? resolvePendingIndicator(unconfirmed, boardRead, boardData) : null;

  return (
    <div data-testid="mc-command-hero" data-tour="negocios-visao" className="mt-3">
      {/* Destaque ocupa duas colunas: 2+1+1+1 no desktop; no celular o último indicador ocupa a linha inteira, sem sobrar órfão. */}
      <StatGrid className={isOwner ? 'mt-0 grid-cols-2 gap-2.5 sm:grid-cols-2 lg:grid-cols-5' : 'mt-0 grid-cols-1 gap-2.5 sm:grid-cols-3'}>
        <StatTile
          emphasis="hero"
          icon={Briefcase}
          tone="gold"
          label="Negócios ativos"
          value={activeDeals}
          period={`${portfolio} no portfólio · ${opportunities} ${opportunities === 1 ? 'oportunidade' : 'oportunidades'}`}
          className="min-w-0"
        />
        <StatTile
          icon={overdue > 0 ? AlertCircle : CheckCircle2}
          tone={overdue > 0 ? 'danger' : 'success'}
          label="Retornos comerciais"
          value={overdue > 0 ? overdue : 'Em dia'}
          period={overdue > 0 ? (overdue === 1 ? 'Retorno vencido' : 'Retornos vencidos') : 'Nenhum retorno vencido'}
          className="min-w-0"
        />
        {isOwner && infraMetric ? (
          <StatTile
            icon={Server}
            tone={infraMetric.tone}
            label="Operação e infra"
            value={infraMetric.value}
            period={infraMetric.period}
            className="min-w-0"
          />
        ) : null}
        {isOwner && pendingMetric ? (
          <StatTile
            icon={pendingMetric.icon}
            tone={pendingMetric.tone}
            label={pendingMetric.label}
            value={pendingMetric.value}
            period={pendingMetric.period}
            className="col-span-2 min-w-0 lg:col-span-1"
          />
        ) : null}
      </StatGrid>
    </div>
  );
}

export default function Negocios() {
  const { user } = useAuth();
  const isReadOnly = getEntitlementAccess(user, 'business') === 'read_only';
  const isOwner = isLegacyOwnerUser(user);
  const showShowcase = shouldShowBusinessShowcase(user, 'business');
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = resolveBusinessTab(searchParams.get('aba'), { isLegacyOwner: isOwner });
  const hide = useHideMoney();
  const today = fortalezaDateKey();
  const now = useNow();
  const [panel, setPanel] = useState(null);
  const [archiveOpen, setArchiveOpen] = useState(false);

  const overviewQuery = useQuery({
    queryKey: ['business', 'overview'],
    queryFn: () => praxisApi.business.overview(),
    enabled: isOwner && !showShowcase,
    retry: (count, err) => !isPlanRequiredError(err) && count < 1,
  });
  const clientsQuery = useQuery({
    queryKey: ['business', 'clients'],
    queryFn: () => praxisApi.business.clients.list(),
    enabled: isOwner && !showShowcase,
    retry: (count, err) => !isPlanRequiredError(err) && count < 1,
  });
  const infraQuery = useInfraOverview({ enabled: isOwner && !showShowcase });
  const boardQuery = useQuery({
    queryKey: ['ops', 'agent-board'],
    queryFn: () => praxisApi.ops.agentBoard(),
    enabled: isOwner && !showShowcase,
    refetchInterval: isOwner && !showShowcase ? 60_000 : false,
  });
  const archiveQuery = useQuery({
    queryKey: ['business', 'deals', 'todos'],
    queryFn: () => praxisApi.business.deals.list(),
    enabled: isOwner && !showShowcase && archiveOpen && tab === 'portfolio',
  });
  const read = buildSectionRead([overviewQuery, clientsQuery]);
  const infraRead = buildSectionRead([infraQuery]);
  const boardRead = buildSectionRead([boardQuery]);
  const infraOverview = useMemo(() => currentInfra(infraQuery.data, now), [infraQuery.data, now]);
  const archiveRead = buildSectionRead([archiveQuery]);
  const overview = overviewQuery.data;
  const clients = clientsQuery.data;
  const readable = isReadable(read) && Boolean(overview) && Array.isArray(clients);
  const empty = readable && isBusinessEmpty(overview, clients);
  const activeDeals = readable ? (overview.counts?.deals_portfolio || 0) + (overview.counts?.deals_opportunities || 0) : null;
  const otherClients = useMemo(() => (readable ? clientsOutsidePortfolio(clients, overview) : []), [readable, clients, overview]);

  const tabBadges = useMemo(() => {
    const out = {};
    if (readable) {
      out.portfolio = overview.counts?.deals_portfolio ?? 0;
      out.oportunidades = overview.counts?.deals_opportunities ?? 0;
    }
    if (boardQuery.data?.available && Number.isFinite(boardQuery.data?.summary?.open_count)) {
      out.quadro = boardQuery.data.summary.open_count;
    }
    return out;
  }, [readable, overview, boardQuery.data]);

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
  const newProposal = () => newDeal({ stage: 'negociacao' });
  const newOpportunity = (stage = 'potencial') => newDeal({ stage });

  // Free e Pro (com enforcement): vitrine honesta com dados de exemplo, sem nenhuma chamada que dê 402.
  if (showShowcase) {
    return <BusinessModuleShowcase module="negocios" />;
  }

  // Conta cliente (Business / Demo): uma tela visual única, sem abas de infra ou agentes.
  if (!isOwner) {
    return (
      <div className="praxis-page space-y-6">
        <PageHero
          data-testid="negocios-cabecalho"
          title="Negócios"
          kicker="Negócios"
          kickerIcon={Briefcase}
          description="Acompanhe seus clientes, propostas, recebimentos e a meta do mês num lugar só."
          accessory={<HideMoneyButton hide={hide} className="order-1 ml-auto sm:order-2" />}
          action={(
            <>
              <Button type="button" className="min-h-11 flex-auto gap-1.5 rounded-full px-3 font-semibold transition-transform motion-safe:hover:-translate-y-0.5 motion-reduce:transition-none sm:flex-none sm:px-4" onClick={newProposal}>
                <Plus className="h-4 w-4" aria-hidden />
                Nova proposta
              </Button>
              <Button type="button" variant="outline" className="min-h-11 flex-auto gap-1.5 rounded-full border-white/15 px-3 transition-transform motion-safe:hover:-translate-y-0.5 motion-reduce:transition-none sm:flex-none sm:px-4" onClick={newClient}>
                <UserPlus className="h-4 w-4" aria-hidden />
                Novo cliente
              </Button>
            </>
          )}
        />

        <BusinessSimpleView
          today={today}
          hidden={hide.hidden}
          onNewClient={newClient}
          onNewProposal={newProposal}
          onOpenClient={openClient}
          onOpenDeal={openDeal}
          tourTarget
        />

        <BusinessSheet panel={panel || linkedPanel} onPanel={changePanel} onClose={() => changePanel(null)} today={today} hidden={hide.hidden} />
      </div>
    );
  }

  const readDependent = tab === 'visao' || tab === 'portfolio' || tab === 'oportunidades';
  const planBlocked = read.status === 'error' && isPlanRequiredError(read.error);

  let content = null;
  if (tab === 'resumo') {
    content = (
      <BusinessSimpleView
        today={today}
        hidden={hide.hidden}
        onNewClient={newClient}
        onNewProposal={newProposal}
        onOpenClient={openClient}
        onOpenDeal={openDeal}
      />
    );
  } else if (tab === 'dinheiro') {
    content = <BusinessMoneyTab hidden={hide.hidden} onOpenDeal={openDeal} noReading={<SourceGuide money />} />;
  } else if (isOwner && tab === 'infra') {
    content = <InfraTab onOpenDeal={openDeal} empty={<SourceGuide />} />;
  } else if (isOwner && tab === 'quadro') {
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
        action={!isReadOnly ? (
          <>
            <Button type="button" className="h-11 rounded-full px-5 font-semibold" onClick={newClient}>
              Novo cliente
            </Button>
            <Button type="button" variant="outline" className="h-11 rounded-full border-white/15 px-5" onClick={() => newDeal()}>
              Novo negócio
            </Button>
          </>
        ) : undefined}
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
        onNewDeal={isReadOnly ? undefined : newDeal}
        isOwner={isOwner}
      />
    );
  } else if (tab === 'portfolio') {
    content = (
      <BusinessPortfolio
        overview={overview}
        otherClients={otherClients}
        hidden={hide.hidden}
        onNew={isReadOnly ? undefined : () => newDeal()}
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
      <BusinessOpportunities overview={overview} today={today} hidden={hide.hidden} onOpenDeal={openDeal} onNew={isReadOnly ? undefined : newOpportunity} />
    );
  }

  return (
    <div className="praxis-page space-y-6">
      <PageHero data-testid="negocios-cabecalho" title="Negócios" kicker={isOwner ? 'Controle de Missão' : undefined} kickerIcon={Briefcase}
        accessory={<HideMoneyButton hide={hide} className="order-1 ml-auto sm:order-2" />}
        action={!isReadOnly ? (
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
        ) : undefined}
      >
        {readable && tab !== 'resumo' && tab !== 'dinheiro' && tab !== 'infra' && tab !== 'quadro' ? (
          tab === 'visao' ? (
            <CommandHero
              overview={overview}
              activeDeals={activeDeals}
              infraRead={infraRead}
              infraOverview={infraOverview}
              boardRead={boardRead}
              boardData={boardQuery.data}
              isOwner={isOwner}
            />
          ) : (
            <StatGrid className="mt-3 grid-cols-1 sm:grid-cols-2">
              <StatTile emphasis="hero" tone="gold" label="Negócios ativos" value={activeDeals} period="No portfólio e em oportunidades" />
            </StatGrid>
          )
        ) : !readable && read.status !== 'error' && tab !== 'resumo' && tab !== 'dinheiro' && tab !== 'infra' && tab !== 'quadro' ? (
          <div data-testid="negocios-hero-skeleton" className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4" role="status" aria-label="Carregando negócios ativos">
            <div className="rounded-xl border border-border bg-background/40 p-3.5">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="mt-2.5 h-7 w-14" />
              <Skeleton className="mt-2 h-3 w-36" />
            </div>
            <div className="hidden rounded-xl border border-border bg-background/40 p-3.5 sm:block">
              <Skeleton className="h-3.5 w-28" />
              <Skeleton className="mt-2.5 h-7 w-20" />
              <Skeleton className="mt-2 h-3 w-32" />
            </div>
            <div className="hidden rounded-xl border border-border bg-background/40 p-3.5 lg:block">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="mt-2.5 h-7 w-24" />
              <Skeleton className="mt-2 h-3 w-32" />
            </div>
            <div className="hidden rounded-xl border border-border bg-background/40 p-3.5 lg:block">
              <Skeleton className="h-3.5 w-28" />
              <Skeleton className="mt-2.5 h-7 w-12" />
              <Skeleton className="mt-2 h-3 w-28" />
            </div>
          </div>
        ) : null}
      </PageHero>

      {isReadOnly ? <PlanReadOnlyCard requiredPlan="business" moduleLabel="Negócios" /> : null}

      <BusinessTabs tab={tab} onChange={goTab} badges={tabBadges} isLegacyOwner={isOwner} />

      <div
        id={BUSINESS_PANEL_ID}
        role="tabpanel"
        aria-labelledby={businessTabId(tab)}
        aria-busy={readDependent && !readable && read.status !== 'error' ? true : undefined}
        tabIndex={0}
        className="rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
      >
        <Suspense fallback={<PanelSkeleton />}>{content}</Suspense>
        {tab === 'visao' && !planBlocked && (!readable || empty) && <div className="mt-6">
          <OverviewReadings hidden={hide.hidden} onGoTab={goTab} onOpenDeal={openDeal} isOwner={isOwner} />
        </div>}
      </div>

      <BusinessSheet panel={panel || linkedPanel} onPanel={changePanel} onClose={() => changePanel(null)} today={today} hidden={hide.hidden} readOnly={isReadOnly} />
    </div>
  );
}
