import React, { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, ListChecks, Radar as RadarIcon, Target, UserPlus, UsersRound } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { useAuth } from '@/lib/AuthContext';
import { Button } from '@/components/ui/button';
import { PageHero, StatGrid, StatTile } from '@/components/layout/PraxisPage';
import PillTabs from '@/components/layout/PillTabs';
import { SourceFreshnessBadge } from '@/components/shared/StatusBadge';
import { Read, missingMonthNames, money, percent } from '@/components/crm/CrmBits';
import { ClientList, Radar, TodayQueue } from '@/components/crm/CrmLists';
import CrmGoals from '@/components/crm/CrmGoals';
import CrmCampaigns from '@/components/crm/CrmCampaigns';
import CrmSheet from '@/components/crm/CrmSheet';
import CrmDialog from '@/components/crm/CrmDialog';
import { fortalezaDateKey } from '@/lib/dates';
import { crmLastImportLabel } from '@/lib/crmLastImport';
import { isDemoUser } from '@/lib/demoUser';
import { getEntitlementAccess, isLegacyOwnerUser, isPlanRequiredError } from '@/lib/planAccess';
import PageNotFound from '@/lib/PageNotFound';
import PlanRequiredCard, { PlanReadOnlyCard } from '@/components/shared/PlanRequiredCard';
import { CrmSkeleton } from '@/components/layout/PageSkeletons';

const baseTabs = [
  { id: 'clientes', label: 'Clientes', icon: UsersRound },
  { id: 'radar', label: 'Radar', icon: RadarIcon },
  { id: 'metas', label: 'Metas', icon: Target },
  { id: 'disparos', label: 'Disparos', icon: ListChecks },
];
const tabId = (id) => 'aba-crm-' + id;

function formatMissingRadarDetail(missingMonths, today) {
  if (!missingMonths?.length) return '';
  const currentPeriod = today ? today.slice(0, 7) : '';
  const labels = missingMonths.map((period) => {
    const name = missingMonthNames([period]);
    if (currentPeriod && period === currentPeriod) return `faturado de ${name}`;
    return `demanda de ${name}`;
  });
  const joined = labels.length <= 1 ? labels[0] : `${labels.slice(0, -1).join(', ')} e ${labels.at(-1)}`;
  return `Radar em espera: faltam os dados de ${joined} para calcular quem esfriou.`;
}

function Summary({ query: q, allAccounts, isDemo }) {
  const s = q.data;
  const today = fortalezaDateKey();
  const hasAccounts = Array.isArray(allAccounts);
  const totalAccounts = hasAccounts ? allAccounts.length : null;
  const leadsCount = hasAccounts ? allAccounts.filter((a) => !a.in_portfolio).length : null;
  const portfolioPeriod = hasAccounts
    ? `${s?.portfolio_count ?? 0} carteira · ${leadsCount} ${leadsCount === 1 ? 'lead' : 'leads'} (${totalAccounts} total)`
    : 'Contas ativas na carteira';
  const lastImport = crmLastImportLabel(s?.last_import, { isDemo });
  const partial = (s?.missing_months?.length || 0) > 0;
  const positivityPeriod = s?.positivity?.purchased == null
    ? 'Aguardando faturado do mês'
    : s.positivity.total > 0
      ? `${s.positivity.purchased} de ${s.positivity.total} positivadas`
      : 'Carteira vazia';

  return (
    <Read query={q} what="o resumo da carteira">
      {s && (
        <div className="mt-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SourceFreshnessBadge
              data-testid="crm-last-import"
              source={isDemo ? 'Simulado · Demo' : lastImport.text}
              updatedLabel={isDemo ? lastImport.text : partial ? 'Base parcial' : undefined}
              state={partial ? 'stale' : 'pending'}
              simulated={isDemo}
            />
          </div>
          {/* Destaque ocupa duas colunas: 2+1+1+1 no desktop; no celular o último indicador ocupa a linha inteira, sem sobrar órfão. */}
          <StatGrid className="mt-0 grid-cols-2 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
            <StatTile
              emphasis="hero"
              icon={s.overdue_count > 0 ? AlertCircle : CheckCircle2}
              tone={s.overdue_count > 0 ? 'danger' : 'success'}
              label="Ações vencidas"
              value={s.overdue_count}
              period={s.overdue_count > 0 ? `Até ${today.slice(8, 10)}/${today.slice(5, 7)}` : 'Nenhum retorno vencido'}
              className="min-w-0"
            />
            <StatTile
              icon={UsersRound}
              tone="gold"
              label="Contas na carteira"
              value={s.portfolio_count}
              period={portfolioPeriod}
              className="min-w-0"
            />
            <StatTile
              icon={Target}
              tone={s.positivity.percent == null ? undefined : s.positivity.percent >= 70 ? 'success' : 'gold'}
              label="Positivação do mês"
              value={percent(s.positivity.percent)}
              period={positivityPeriod}
              className="min-w-0"
            />
            <StatTile
              icon={RadarIcon}
              tone={s.cooled_count == null ? undefined : s.cooled_count > 0 ? 'warning' : 'success'}
              label="Esfriaram no Radar"
              value={s.cooled_count ?? 'Sem dado'}
              period={s.cooled_count == null ? 'Aguardando base do Radar' : `Valor em jogo: ${money(s.at_stake_cents)}`}
              className="col-span-2 min-w-0 lg:col-span-1"
            />
          </StatGrid>
          {s.missing_months.length > 0 && (
            <p className="flex items-start gap-2 rounded-xl border border-warning/30 bg-warning/[0.06] px-3 py-2 text-xs leading-relaxed text-warning-foreground">
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>{formatMissingRadarDetail(s.missing_months, s.today || today)}</span>
            </p>
          )}
        </div>
      )}
    </Read>
  );
}

export default function Crm() {
  const { user } = useAuth();
  const isOwner = isLegacyOwnerUser(user);
  const isDemo = isDemoUser(user);
  const isReadOnly = getEntitlementAccess(user, 'crm') === 'read_only';
  const summary = useQuery({ queryKey: ['crm', 'summary'], queryFn: praxisApi.crm.summary, enabled: isOwner });
  const allAccountsQuery = useQuery({ queryKey: ['crm', 'accounts', {}], queryFn: () => praxisApi.crm.accounts({}), enabled: isOwner });
  const [params, setParams] = useSearchParams();
  const [dialog, setDialog] = useState(null);
  const selected = params.get('aba');
  const tab = baseTabs.some((t) => t.id === selected) ? selected : 'clientes';
  const id = params.get('conta');

  const tabs = useMemo(
    () =>
      baseTabs.map((item) => {
        let badge;
        if (item.id === 'clientes' && Array.isArray(allAccountsQuery.data)) {
          badge = allAccountsQuery.data.length;
        } else if (item.id === 'radar' && typeof summary.data?.cooled_count === 'number') {
          badge = summary.data.cooled_count;
        }
        return {
          ...item,
          badge,
          // Com contagem, o leitor de tela ouve o número junto do nome da aba.
          buttonProps: { 'aria-label': badge === undefined ? item.label : `${item.label}, ${badge}` },
        };
      }),
    [allAccountsQuery.data, summary.data?.cooled_count],
  );

  function navigate(fields) {
    setParams((old) => {
      const next = new URLSearchParams(old);
      for (const [k, v] of Object.entries(fields)) {
        if (v) next.set(k, v);
        else next.delete(k);
      }
      return next;
    });
  }
  const open = (value) => navigate({ conta: value });
  const go = (value) => navigate({ aba: value, conta: null, campanha: null });
  const newLead = () => setDialog({ type: 'novo' });
  if (!isOwner) return <PageNotFound />;
  if (summary.isPending) return <CrmSkeleton />;
  if (isPlanRequiredError(summary.error)) {
    return (
      <div className="praxis-page space-y-6">
        <PageHero
          title="CRM"
          description="Sua carteira e seus leads, com quem esfriou e o que fazer hoje."
        />
        <PlanRequiredCard error={summary.error} />
      </div>
    );
  }
  return (
    <div className="praxis-page space-y-6">
      <PageHero
        title="CRM"
        description={tab === 'disparos' ? 'Prepare mensagens para sua carteira e acompanhe a fila.' : 'Sua carteira e seus leads, com quem esfriou e o que fazer hoje.'}
        action={tab !== 'disparos' && !isReadOnly && (
          <Button shape="pill" onClick={newLead} className="praxis-touch-target min-h-11 rounded-full px-4">
            <UserPlus aria-hidden />
            Novo lead
          </Button>
        )}
      >
        {tab !== 'disparos' && <Summary query={summary} allAccounts={allAccountsQuery.data} isDemo={isDemo} />}
      </PageHero>
      {isReadOnly ? <PlanReadOnlyCard requiredPlan="business" moduleLabel="CRM" /> : null}
      <PillTabs label="Abas do CRM" items={tabs} value={tab} onChange={go} tabId={tabId} panelId="crm-painel" />
      <section role="tabpanel" id="crm-painel" aria-labelledby={tabId(tab)}>
        {tab === 'clientes' && (
          <div className="space-y-5">
            <TodayQueue open={open} onOpenRadar={() => go('radar')} />
            <ClientList open={open} newLead={isReadOnly ? undefined : newLead} summary={summary} />
          </div>
        )}
        {tab === 'radar' && <Radar open={open} mark={isReadOnly ? undefined : (account) => setDialog({ type: 'acao', account })} goClients={() => go('clientes')} />}
        {tab === 'metas' && <CrmGoals />}
        {tab === 'disparos' && <CrmCampaigns id={params.get('campanha')} select={(value) => navigate({ campanha: value, conta: null })} openAccount={open} />}
      </section>
      {id && <CrmSheet key={id} id={id} close={() => open(null)} edit={isReadOnly ? undefined : setDialog} readOnly={isReadOnly} />}
      {dialog && !isReadOnly && <CrmDialog dialog={dialog} onClose={() => setDialog(null)} onCreated={open} />}
    </div>
  );
}
