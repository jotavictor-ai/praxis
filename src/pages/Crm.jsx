import React, { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ListChecks, Radar as RadarIcon, Target, UserPlus, UsersRound } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { Button } from '@/components/ui/button';
import { PageHero, StatTile } from '@/components/layout/PraxisPage';
import PillTabs from '@/components/layout/PillTabs';
import { Read, missingMonthNames, money, percent } from '@/components/crm/CrmBits';
import { ClientList, Radar, TodayQueue } from '@/components/crm/CrmLists';
import CrmGoals from '@/components/crm/CrmGoals';
import CrmCampaigns from '@/components/crm/CrmCampaigns';
import CrmSheet from '@/components/crm/CrmSheet';
import CrmDialog from '@/components/crm/CrmDialog';
import { fortalezaDateKey } from '@/lib/dates';
import { CrmSkeleton } from '@/components/layout/PageSkeletons';

const tabs = [{id:'clientes',label:'Clientes',icon:UsersRound},{id:'radar',label:'Radar',icon:RadarIcon},{id:'metas',label:'Metas',icon:Target},{id:'disparos',label:'Disparos',icon:ListChecks}];
const tabId = id => 'aba-crm-'+id;
function Summary({query:q}) {
  const s = q.data;
  const today = fortalezaDateKey();
  return <Read query={q} what="o resumo da carteira">{s && <div className="mt-4 space-y-2">
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <StatTile emphasis="hero" label="Ações vencidas" value={s.overdue_count} period={`Até ${today.slice(8, 10)}/${today.slice(5, 7)}`} />
      <StatTile label="Contas na carteira" value={s.portfolio_count}/>
      <StatTile label="Positivação do mês" value={percent(s.positivity.percent)}/>
    </div>
    <p className="text-xs text-muted-foreground">Esfriaram no Radar: <span className="text-foreground">{s.cooled_count ?? 'Sem dado'}</span> · Valor em jogo: <span className="text-foreground">{money(s.at_stake_cents)}</span></p>
    {s.missing_months.length > 0 && <p className="text-xs text-muted-foreground">Os indicadores do Radar aguardam os dados de {missingMonthNames(s.missing_months)}.</p>}
  </div>}</Read>;
}
export default function Crm() {
  const summary = useQuery({queryKey:['crm','summary'],queryFn:praxisApi.crm.summary});
  const [params,setParams] = useSearchParams(), [dialog,setDialog] = useState(null);
  const selected = params.get('aba'), tab = tabs.some(t => t.id === selected) ? selected : 'clientes';
  const id = params.get('conta');
  function navigate(fields) {
    setParams(old => {
      const next = new URLSearchParams(old);
      for (const [k,v] of Object.entries(fields)) { if (v) next.set(k,v); else next.delete(k); }
      return next;
    });
  }
  const open = value => navigate({conta:value}), go = value => navigate({aba:value,conta:null,campanha:null});
  const newLead = () => setDialog({type:'novo'});
  if (summary.isPending) return <CrmSkeleton />;
  return <div className="praxis-page space-y-6">
    <PageHero title="CRM" description={tab === 'disparos' ? 'Prepare mensagens para sua carteira e acompanhe a fila.' : 'Sua carteira e seus leads, com quem esfriou e o que fazer hoje.'} action={tab !== 'disparos' &&
      <Button shape="pill" onClick={newLead} className="praxis-touch-target min-h-11 rounded-full px-4"><UserPlus aria-hidden/>Novo lead</Button>
    }>{tab !== 'disparos' && <Summary query={summary}/>}</PageHero>
    <PillTabs label="Abas do CRM" items={tabs} value={tab} onChange={go} tabId={tabId} panelId="crm-painel"/>
    <section role="tabpanel" id="crm-painel" aria-labelledby={tabId(tab)}>
      {tab === 'clientes' && <div className="space-y-6"><TodayQueue open={open} newLead={newLead}/><ClientList open={open} newLead={newLead} summary={summary}/></div>}
      {tab === 'radar' && <Radar open={open} mark={account => setDialog({type:'acao',account})} goClients={() => go('clientes')}/>}
      {tab === 'metas' && <CrmGoals/>}
      {tab === 'disparos' && <CrmCampaigns id={params.get('campanha')} select={value => navigate({campanha:value,conta:null})} openAccount={open}/>}
    </section>
    {id && <CrmSheet key={id} id={id} close={() => open(null)} edit={setDialog}/>}
    {dialog && <CrmDialog dialog={dialog} onClose={() => setDialog(null)} onCreated={open}/>}
  </div>;
}
