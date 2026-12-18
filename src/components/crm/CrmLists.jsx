import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, CalendarPlus, ListFilter, Search, UsersRound } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PraxisEmptyState, SectionHeading } from '@/components/layout/PraxisPage';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { cn } from '@/lib/utils';
import { ActionsDue, FreshTag, Read, SmallButton, coverageNotice, money, monthName, place, states } from './CrmBits';

const actions = { vencida: 'Vencida', hoje: 'Hoje', semana: 'Em até 7 dias', sem: 'Sem ação' };
const SEGMENTS = [
  { id: '', label: 'Todos' },
  { id: 'carteira', label: 'Carteira' },
  { id: 'leads', label: 'Leads' },
];

export function TodayQueue({ open, onOpenRadar }) {
  const query = useQuery({ queryKey: ['crm', 'accounts', {}], queryFn: () => praxisApi.crm.accounts({}) });
  const due = (query.data ?? [])
    .filter((a) => ['vencida', 'hoje'].includes(a.action_status))
    .sort((a, b) => a.next_action_due.localeCompare(b.next_action_due) || a.name.localeCompare(b.name, 'pt-BR'));

  return (
    <section data-testid="crm-day-queue" className="space-y-3" aria-label="Fila do dia">
      {due.length > 0 && <SectionHeading title="Fila do dia" count={query.data && due.length} />}
      <Read query={query} what="a fila do dia">
        {due.length ? (
          <ol className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {due.map((a) => (
              <li key={a.id} className="min-w-0">
                <button
                  type="button"
                  onClick={() => open(a.id)}
                  className="praxis-panel flex min-h-14 w-full min-w-0 items-center justify-between gap-3 rounded-2xl p-4 text-left transition-colors duration-150 hover:border-primary/35 hover:bg-primary/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
                >
                  <span className="min-w-0">
                    <strong className="block break-words text-sm font-semibold">{a.name}</strong>
                    <span className="block break-words text-xs text-muted-foreground">
                      {a.next_action_title} · {a.next_action_due.split('-').reverse().join('/')}
                    </span>
                  </span>
                  <StatusBadge tone={a.action_status === 'vencida' ? 'danger' : 'gold'} className="shrink-0">
                    {a.action_status === 'vencida' ? 'Vencida' : 'Hoje'}
                  </StatusBadge>
                </button>
              </li>
            ))}
          </ol>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-success/25 bg-success/[0.05] px-4 py-2.5">
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <StatusBadge tone="success" dot>Em dia</StatusBadge>
              <p className="text-sm font-medium text-foreground">Nenhum retorno pendente hoje</p>
            </div>
            {onOpenRadar ? (
              <Button
                type="button"
                variant="subtle"
                shape="pill"
                size="sm"
                className="min-h-11 px-3.5 text-xs"
                onClick={onOpenRadar}
              >
                Abrir Radar
              </Button>
            ) : null}
          </div>
        )}
      </Read>
    </section>
  );
}

function FilterRow({ label, options, value, onChange }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-xs text-muted-foreground">{label}</legend>
      <div className="flex flex-wrap gap-1">
        {Object.entries({ '': 'Todas', ...options }).map(([key, text]) => (
          <button
            key={key}
            type="button"
            aria-pressed={value === key}
            onClick={() => onChange(key)}
            className="min-h-11 rounded-full border border-transparent px-3 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-ring aria-pressed:border-primary/30 aria-pressed:bg-primary/10 aria-pressed:text-primary"
          >
            {text}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function ClientList({ open, newLead, summary }) {
  const [filters, setFilters] = useState({ q: '', segment: '', state: '', action: '', tag: '' });
  const [expanded, setExpanded] = useState(false);
  const field = (key, value) => setFilters((old) => ({ ...old, [key]: value }));
  const any = Object.values(filters).some(Boolean);
  const n = [filters.state, filters.action, filters.tag].filter(Boolean).length;
  const { state, segment, ...rest } = filters;
  const queryFilters = Object.fromEntries(Object.entries(rest).filter(([, value]) => Boolean(value)));
  const query = useQuery({ queryKey: ['crm', 'accounts', queryFilters], queryFn: () => praxisApi.crm.accounts(queryFilters) });
  const accounts = query.data ?? [];
  const segmentCounts = {
    '': accounts.length,
    carteira: accounts.filter((a) => Boolean(a.in_portfolio)).length,
    leads: accounts.filter((a) => !a.in_portfolio).length,
  };
  const segmented = segment === 'carteira'
    ? accounts.filter((a) => Boolean(a.in_portfolio))
    : segment === 'leads'
      ? accounts.filter((a) => !a.in_portfolio)
      : accounts;
  const list = state ? segmented.filter((a) => a.freshness.state === state) : segmented;
  const cooled = segmented.filter((a) => a.freshness.state === 'esfriou').length;
  const stateOptions = query.data ? { ...states, esfriou: 'Esfriou (' + cooled + ')' } : states;
  const missing = summary.data?.missing_months ?? [];
  const waiting = state === 'esfriou' && missing.length > 0;
  return (
    <div className="space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionHeading title="Clientes e leads" count={query.data && list.length} />
        <div role="group" aria-label="Filtrar por segmento" className="flex flex-wrap items-center gap-1.5">
          {SEGMENTS.map((item) => {
            const active = segment === item.id;
            return (
              <button
                key={item.id || 'todos'}
                type="button"
                aria-pressed={active}
                onClick={() => field('segment', item.id)}
                className={cn(
                  'inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  active
                    ? 'border-primary/40 bg-primary/15 text-primary'
                    : 'border-white/[0.08] bg-white/[0.03] text-muted-foreground hover:border-white/15 hover:text-foreground',
                )}
              >
                <span>{item.label}</span>
                {query.data ? (
                  <span className="tabular-nums opacity-80">{segmentCounts[item.id]}</span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search aria-hidden className="absolute left-3 top-3.5 size-4 text-muted-foreground" />
          <Input
            id="crm-busca"
            aria-label="Buscar por nome, cidade ou CNPJ"
            placeholder="Nome, cidade ou CNPJ"
            value={filters.q}
            onChange={(e) => field('q', e.target.value)}
            className="h-11 pl-9 text-base sm:text-sm"
          />
        </div>
        <SmallButton aria-expanded={expanded} aria-controls="crm-filtros" onClick={() => setExpanded(!expanded)}>
          <ListFilter aria-hidden />
          Filtros{n ? ' (' + n + ')' : ''}
        </SmallButton>
      </div>
      {expanded && (
        <div id="crm-filtros" className="praxis-panel grid grid-cols-1 gap-3 rounded-2xl p-4 lg:grid-cols-[1fr_1.1fr_minmax(140px,0.55fr)]">
          <FilterRow label="Frescor" options={stateOptions} value={state} onChange={(v) => field('state', v)} />
          <FilterRow label="Próxima ação" options={actions} value={filters.action} onChange={(v) => field('action', v)} />
          <label className="space-y-1 text-xs text-muted-foreground">
            <span>Etiqueta</span>
            <Input className="h-11 text-base sm:text-sm" value={filters.tag} onChange={(e) => field('tag', e.target.value)} />
          </label>
        </div>
      )}
      <Read queries={state === 'esfriou' ? [query, summary] : [query]} what="a lista de clientes">
        {list.length ? (
          <div className="space-y-2 md:space-y-0 md:overflow-hidden md:rounded-2xl md:border md:border-border">
            <div aria-hidden className="hidden grid-cols-[minmax(0,1.4fr)_minmax(0,0.7fr)_minmax(0,0.7fr)_minmax(0,1fr)_20px] gap-4 bg-card px-4 py-3 text-xs text-muted-foreground md:grid">
              <span>Conta</span>
              <span>Frescor</span>
              <span>Última compra</span>
              <span>Próxima ação</span>
            </div>
            {list.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => open(a.id)}
                data-testid="crm-conta"
                className="grid w-full min-w-0 grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 rounded-2xl border border-border bg-card px-4 py-3 text-left hover:bg-muted/50 focus-visible:outline-ring md:grid-cols-[minmax(0,1.4fr)_minmax(0,0.7fr)_minmax(0,0.7fr)_minmax(0,1fr)_20px] md:gap-4 md:rounded-none md:border-0 md:border-t"
              >
                <span className="min-w-0">
                  <strong className="block break-words text-base font-semibold">{a.name}</strong>
                  <span className="text-xs text-muted-foreground">{place(a)}</span>
                </span>
                <FreshTag state={a.freshness.state} />
                <span className="text-sm text-muted-foreground">
                  <span className="block text-xs md:hidden">Última compra</span>
                  {monthName(a.freshness.last_purchase)}
                </span>
                <div className="col-span-2 border-t border-border pt-2 md:col-span-1 md:border-0 md:pt-0">
                  <ActionsDue account={a} />
                </div>
                <ArrowUpRight aria-hidden className="hidden size-4 text-muted-foreground md:block" />
              </button>
            ))}
          </div>
        ) : (
          <PraxisEmptyState
            icon={UsersRound}
            title={waiting ? 'Aguardando dados' : any ? 'Nenhuma conta com esses filtros' : 'A carteira está vazia'}
            description={waiting ? coverageNotice(missing) : any ? undefined : 'Importe a carteira ou crie o primeiro lead.'}
            actionLabel={any ? 'Limpar filtros' : (newLead ? 'Novo lead' : undefined)}
            onAction={any ? () => setFilters({ q: '', segment: '', state: '', action: '', tag: '' }) : newLead}
          />
        )}
      </Read>
    </div>
  );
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
            {mark ? <SmallButton className="justify-self-start" onClick={() => mark(a)}><CalendarPlus aria-hidden/>{a.next_action_due ? 'Alterar retorno' : 'Marcar retorno'}</SmallButton> : null}
          </article>)}</div> : <PraxisEmptyState title="Nenhuma conta esfriou no Radar" description="O Radar considera contas da carteira com compras em pelo menos dois meses fechados." actionLabel="Ver clientes" onAction={goClients}/>}
    </Read></div>;
}
