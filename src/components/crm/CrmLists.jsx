import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, CalendarPlus, ListFilter, Search, UsersRound } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { Input } from '@/components/ui/input';
import { PraxisEmptyState, SectionHeading } from '@/components/layout/PraxisPage';
import { ActionsDue, FreshTag, Read, SmallButton, coverageNotice, money, monthName, place, states } from './CrmBits';

const actions = {vencida:'Vencida',hoje:'Hoje',semana:'Em até 7 dias',sem:'Sem ação'};
export function TodayQueue({open,newLead}) {
  const query = useQuery({queryKey:['crm','accounts',{}],queryFn:() => praxisApi.crm.accounts({})});
  const due = (query.data ?? []).filter(a => ['vencida','hoje'].includes(a.action_status))
    .sort((a,b) => a.next_action_due.localeCompare(b.next_action_due) || a.name.localeCompare(b.name,'pt-BR'));
  return <section data-testid="crm-day-queue" className="space-y-3" aria-label="Fila do dia">
    <SectionHeading title="Fila do dia" count={query.data && due.length}/>
    <Read query={query} what="a fila do dia">
      {due.length ? <ol className="grid gap-2 md:grid-cols-2">{due.map(a => <li key={a.id}>
        <button type="button" onClick={() => open(a.id)} className="praxis-panel flex min-h-14 w-full min-w-0 items-center justify-between gap-3 rounded-2xl p-4 text-left transition-colors duration-150 hover:border-primary/35 hover:bg-primary/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none">
          <span className="min-w-0"><strong className="block break-words text-sm font-semibold">{a.name}</strong>
            <span className="block break-words text-xs text-muted-foreground">{a.next_action_title} · {a.next_action_due.split('-').reverse().join('/')}</span></span>
          <span className={a.action_status === 'vencida' ? 'shrink-0 text-xs font-medium text-amber-200' : 'shrink-0 text-xs font-medium text-primary'}>{a.action_status === 'vencida' ? 'Vencida' : 'Hoje'}</span>
        </button>
      </li>)}</ol> : <PraxisEmptyState compact icon={CalendarPlus} title="Nenhum retorno pendente hoje"
        description="Quando você marcar um retorno, ele aparece nesta fila na data combinada."
        actionLabel="Novo lead" onAction={newLead}/>}
    </Read>
  </section>;
}
function FilterRow({label,options,value,onChange}) {
  return <fieldset className="min-w-0"><legend className="mb-1 text-xs text-muted-foreground">{label}</legend>
    <div className="flex flex-wrap gap-1">{Object.entries({'':'Todas',...options}).map(([key,text]) =>
      <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}
        className="min-h-11 rounded-full border border-transparent px-3 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-ring aria-pressed:border-primary/30 aria-pressed:bg-primary/10 aria-pressed:text-primary">{text}</button>)}</div>
  </fieldset>;
}
export function ClientList({open,newLead,summary}) {
  const [filters,setFilters] = useState({q:'',state:'',action:'',tag:''});
  const [expanded,setExpanded] = useState(false);
  const field = (key,value) => setFilters(old => ({...old,[key]:value}));
  const any = Object.values(filters).some(Boolean), n = [filters.state,filters.action,filters.tag].filter(Boolean).length;
  const {state,...rest} = filters;
  const queryFilters = Object.fromEntries(Object.entries(rest).filter(([,value]) => Boolean(value)));
  const query = useQuery({queryKey:['crm','accounts',queryFilters],queryFn:() => praxisApi.crm.accounts(queryFilters)});
  const accounts = query.data ?? [];
  const list = state ? accounts.filter(a => a.freshness.state === state) : accounts;
  const cooled = accounts.filter(a => a.freshness.state === 'esfriou').length;
  const stateOptions = query.data ? {...states,esfriou:'Esfriou ('+cooled+')'} : states;
  const missing = summary.data?.missing_months ?? [];
  const waiting = state === 'esfriou' && missing.length > 0;
  return <div className="space-y-4">
    <SectionHeading title="Clientes e leads" count={query.data && list.length}/>
    <div className="flex items-center gap-2">
      <div className="relative min-w-0 flex-1"><Search aria-hidden className="absolute left-3 top-3.5 size-4 text-muted-foreground"/>
        <Input id="crm-busca" aria-label="Buscar por nome, cidade ou CNPJ" placeholder="Nome, cidade ou CNPJ" value={filters.q} onChange={e => field('q',e.target.value)} className="h-11 pl-9"/></div>
      <SmallButton aria-expanded={expanded} aria-controls="crm-filtros" onClick={() => setExpanded(!expanded)}><ListFilter aria-hidden/>Filtros{n ? ' ('+n+')' : ''}</SmallButton>
    </div>
    {expanded && <div id="crm-filtros" className="praxis-panel grid gap-3 rounded-2xl p-4 lg:grid-cols-[1fr_1.1fr_minmax(140px,0.55fr)]">
      <FilterRow label="Frescor" options={stateOptions} value={state} onChange={v => field('state',v)}/>
      <FilterRow label="Próxima ação" options={actions} value={filters.action} onChange={v => field('action',v)}/>
      <label className="space-y-1 text-xs text-muted-foreground"><span>Etiqueta</span><Input className="h-11" value={filters.tag} onChange={e => field('tag',e.target.value)}/></label>
    </div>}
    <Read queries={state === 'esfriou' ? [query,summary] : [query]} what="a lista de clientes">
      {list.length ? <div className="space-y-2 md:space-y-0 md:overflow-hidden md:rounded-2xl md:border md:border-border">
        <div aria-hidden className="hidden grid-cols-[minmax(0,1.4fr)_minmax(0,0.7fr)_minmax(0,0.7fr)_minmax(0,1fr)_20px] gap-4 bg-card px-4 py-3 text-xs text-muted-foreground md:grid"><span>Conta</span><span>Frescor</span><span>Última compra</span><span>Próxima ação</span></div>
        {list.map(a => <button key={a.id} type="button" onClick={() => open(a.id)} data-testid="crm-conta" className="grid w-full min-w-0 grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 rounded-2xl border border-border bg-card px-4 py-3 text-left hover:bg-muted/50 focus-visible:outline-ring md:grid-cols-[minmax(0,1.4fr)_minmax(0,0.7fr)_minmax(0,0.7fr)_minmax(0,1fr)_20px] md:gap-4 md:rounded-none md:border-0 md:border-t">
          <span className="min-w-0"><strong className="block break-words text-base font-semibold">{a.name}</strong><span className="text-xs text-muted-foreground">{place(a)}</span></span>
          <FreshTag state={a.freshness.state}/>
          <span className="text-sm text-muted-foreground"><span className="block text-xs md:hidden">Última compra</span>{monthName(a.freshness.last_purchase)}</span>
          <div className="col-span-2 border-t border-border pt-2 md:col-span-1 md:border-0 md:pt-0"><ActionsDue account={a}/></div>
          <ArrowUpRight aria-hidden className="hidden size-4 text-muted-foreground md:block"/>
        </button>)}
      </div> : <PraxisEmptyState icon={UsersRound} title={waiting ? 'Aguardando dados' : any ? 'Nenhuma conta com esses filtros' : 'A carteira está vazia'}
        description={waiting ? coverageNotice(missing) : any ? undefined : 'Importe a carteira ou crie o primeiro lead.'} actionLabel={any ? 'Limpar filtros' : 'Novo lead'}
        onAction={any ? () => setFilters({q:'',state:'',action:'',tag:''}) : newLead}/>}
    </Read>
  </div>;
}
export function Radar({open,mark,goClients}) {
  const query = useQuery({queryKey:['crm','radar'],queryFn:praxisApi.crm.radar});
  const {accounts = [],missing_months = []} = query.data ?? {};
  return <div className="space-y-4"><SectionHeading title="Quem esfriou" count={query.data && !missing_months.length ? accounts.length : undefined}/>
    <Read query={query} what="o Radar">
      {missing_months.length ? <PraxisEmptyState title="Aguardando dados" description={coverageNotice(missing_months)} actionLabel="Ver clientes" onAction={goClients}/> :
        accounts.length ? <div className="divide-y divide-border rounded-2xl border border-border bg-card">{accounts.map(a =>
          <article key={a.id} className="grid min-w-0 gap-2 p-4 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center sm:gap-5">
            <div><button type="button" className="min-h-11 text-left text-base font-semibold hover:underline" onClick={() => open(a.id)}>{a.name}</button>
              <p className="text-sm text-muted-foreground">{a.freshness.months_since} meses sem comprar · Última compra em {monthName(a.freshness.last_purchase)}</p>
              {a.next_action_due && <span className="mt-1 inline-flex rounded-full bg-primary/10 px-2.5 py-1 text-xs text-primary">Retorno marcado</span>}</div>
            <div className="flex items-baseline gap-2 sm:block"><p className="praxis-stat-label">Valor em jogo</p><p className="text-xl font-semibold tabular-nums">{money(a.freshness.at_stake_cents)}</p></div>
            <SmallButton className="justify-self-start" onClick={() => mark(a)}><CalendarPlus aria-hidden/>{a.next_action_due ? 'Alterar retorno' : 'Marcar retorno'}</SmallButton>
          </article>)}</div> : <PraxisEmptyState title="Nenhuma conta esfriou no Radar" description="O Radar considera contas da carteira com compras em pelo menos dois meses fechados." actionLabel="Ver clientes" onAction={goClients}/>}
    </Read></div>;
}
