import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { praxisApi } from '@/api/praxisClient';
import { StatTile, SectionHeading } from '@/components/layout/PraxisPage';
import { Read, money, monthName, percent } from './CrmBits';

// O foco do RCA é a meta de 110%; a de 100% aparece sempre ao lado.
const falta = (meta, real) => (meta == null || real == null ? null : Math.max(0, meta - real));

export default function CrmGoals() {
  const query = useQuery({queryKey:['crm','goals'],queryFn:praxisApi.crm.goals});
  const months = query.data?.months ?? [], current = months.at(-1);
  const max = Math.max(1,...months.flatMap(m => [m.stretch_cents ?? 0,m.target_cents ?? 0,Math.abs(m.achieved_cents ?? 0)]));
  const series = months.map(m => ({label:monthName(m.period),value:m.positivity.percent}));
  return <Read query={query} what="as metas">{current && <div className="space-y-6">
    <SectionHeading title="Metas do setor" trailing={<p className="text-sm text-muted-foreground">{monthName(current.period)}</p>}/>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatTile label="Falta para 110%" value={money(falta(current.stretch_cents,current.achieved_cents))} emphasis="hero" tone="amber"
        valueClassName="break-words text-xl sm:text-2xl" period={'Meta 110%: '+money(current.stretch_cents)}/>
      <StatTile label="Falta para 100%" value={money(falta(current.target_cents,current.achieved_cents))}
        valueClassName="break-words text-xl sm:text-2xl" period={'Meta 100%: '+money(current.target_cents)}/>
      <StatTile label="Realizado" value={money(current.achieved_cents)} valueClassName="break-words text-xl sm:text-2xl"
        period={current.source_note ?? undefined}/>
      <StatTile label="Atingimento" value={percent(current.percent_110)+' da 110%'} valueClassName="break-words text-xl sm:text-2xl"
        period={percent(current.percent_100)+' da 100%'}/>
    </div>
    {(current.target_cents == null || current.stretch_cents == null || current.achieved_cents == null)
      && <p className="text-sm text-muted-foreground">Sem dado nos campos que ainda não vieram na carga do setor.</p>}
    <div className="grid gap-3 xl:grid-cols-[1.2fr_1fr]">
      <section className="praxis-panel min-w-0 space-y-4 rounded-2xl p-4 sm:p-6"><SectionHeading title="Meta e realizado"/>
        <div className="flex flex-wrap gap-4 text-xs text-muted-foreground"><span><i className="mr-1 inline-block h-2 w-4 rounded bg-primary/40"/>Meta 110%</span><span><i className="mr-1 inline-block h-2 w-4 rounded bg-muted-foreground/50"/>Meta 100%</span><span><i className="mr-1 inline-block h-2 w-4 rounded bg-primary"/>Realizado</span></div>
        <ol className="space-y-3">{months.map(m => <li key={m.period} className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-2 text-xs">
          <span className="text-muted-foreground">{monthName(m.period)}</span><div className="min-w-0 space-y-1">
            <div className="flex flex-wrap justify-between gap-x-2 tabular-nums"><span>Realizado {money(m.achieved_cents)}</span>
              <span><b className={m.percent_110 >= 100 ? 'text-primary' : undefined}>{percent(m.percent_110)} da 110%</b> · {percent(m.percent_100)} da 100%</span></div>
            <div className="space-y-0.5 border-l border-border" aria-hidden>{[[m.stretch_cents,'bg-primary/40'],[m.target_cents,'bg-muted-foreground/50'],[m.achieved_cents,'bg-primary']].map(([v,c],i) => <div key={i} className={'h-1.5 rounded-r '+c} style={{width:(100*Math.max(0,v ?? 0)/max)+'%'}}/>)}</div>
          </div></li>)}</ol></section>
      <section className="praxis-panel min-w-0 space-y-3 rounded-2xl p-4 sm:p-6"><SectionHeading title="Positivação da carteira"/>
        <div><p className="praxis-stat-value">{percent(current.positivity.percent)}</p>
          <p className="text-sm text-muted-foreground">{current.positivity.purchased == null ? 'Os dados de faturado deste mês ainda não chegaram.' : current.positivity.total === 0 ? 'A carteira atual está vazia.' : current.positivity.purchased+' de '+current.positivity.total+' contas tiveram faturado positivo no mês.'}</p></div>
        {series.some(p => p.value !== null) && <div aria-hidden className="h-28">
          <ResponsiveContainer width="100%" height="100%"><LineChart data={series} margin={{top:8,left:4,right:8,bottom:0}}>
            <XAxis dataKey="label" hide/><YAxis domain={[0,100]} hide/>
            <Tooltip formatter={v => [percent(v),'Positivação']} contentStyle={{background:'hsl(var(--card))',borderColor:'hsl(var(--border))'}}/>
            <Line dataKey="value" type="linear" stroke="hsl(var(--primary))" strokeWidth={2} dot={{r:2}} connectNulls={false} isAnimationActive={false}/>
          </LineChart></ResponsiveContainer></div>}
        <dl className="grid grid-cols-3 gap-y-3 border-t border-border pt-3">{series.map(p => <div key={p.label}><dt className="text-xs text-muted-foreground">{p.label}</dt><dd className="text-sm tabular-nums">{percent(p.value)}</dd></div>)}</dl>
      </section>
    </div>
  </div>}</Read>;
}
