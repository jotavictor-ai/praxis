import React, { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { praxisApi } from '@/api/praxisClient';
import { SectionRead } from '@/components/shared/SectionRead';
import { buildSectionRead } from '@/lib/readState';
import { INFRA_STATES, freshness, kindLabel, readingStamp, stateLabel } from '@/lib/infra';
import { infraGroupSeries, monitorSeries } from '@/lib/businessInfraSeries';
import { ChartFigure, ColorKey, DataDetails } from '../BusinessChart';
import { INFRA_COLORS } from './InfraBits';

export function InfraGroupChart({ groups }) {
  const rows = infraGroupSeries(groups);
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <ChartFigure title="Monitores por grupo" summary={`Monitores de ${rows.length} grupos, divididos em tudo certo, atenção, falha e sem leitura.`}>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-stone-300">
        {INFRA_STATES.map((state) => <li key={state}><ColorKey color={INFRA_COLORS[state]}>{stateLabel(state)}</ColorKey></li>)}
      </ul>
      <dl className="space-y-3">
        {rows.map((r) => <div key={r.kind} className="space-y-1">
          <dt className="flex items-baseline justify-between gap-2 text-sm"><span>{r.label}</span><span className="tabular-nums">{r.count}</span></dt>
          <dd>
            <div aria-hidden className="flex h-2.5 overflow-hidden rounded-full bg-white/[0.05]">
              {INFRA_STATES.filter((state) => r[state] > 0).map((state) => <span key={state} className="border-r border-card last:border-0" style={{ width: `${r[state] / max * 100}%`, backgroundColor: INFRA_COLORS[state] }} />)}
            </div>
            <p className="mt-1 text-xs tabular-nums text-muted-foreground">{INFRA_STATES.filter((state) => r[state] > 0).map((state) => `${r[state]} ${stateLabel(state).toLowerCase()}`).join(' · ')}</p>
          </dd>
        </div>)}
      </dl>
    </ChartFigure>
  );
}

export const monitorReadingsQuery = (key) => ({
  queryKey: ['infra', 'readings', key],
  queryFn: () => praxisApi.infra.monitors.readings(key, { limit: 30 }),
});

const tickDate = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Fortaleza', day: '2-digit', month: '2-digit' });
const tickTime = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Fortaleza', hour: '2-digit', minute: '2-digit' });

function TrendPlot({ rows }) {
  const sameDay = tickDate.format(rows[0].time) === tickDate.format(rows.at(-1).time);
  const stamp = (time) => (sameDay ? tickTime : tickDate).format(time);
  return (
    <>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-stone-300">
        {INFRA_STATES.map((state) => <ColorKey key={state} color={INFRA_COLORS[state]}>{stateLabel(state)}</ColorKey>)}
      </div>
      <div data-testid="infra-historico-barras" aria-hidden="true" className="flex h-28 items-end gap-1.5 border-b border-white/15 pb-1">
        {rows.map((row, index) => <span key={`${row.time}-${index}`} className="min-w-1 flex-1 rounded-t-sm"
          style={{ height: `${row.status === 'falha' ? 92 : row.status === 'atencao' ? 66 : row.status === 'ok' ? 40 : 18}%`, backgroundColor: INFRA_COLORS[row.status] }} />)}
      </div>
      <div className="flex justify-between text-xs tabular-nums text-muted-foreground"><span>{stamp(rows[0].time)}</span><span>{stamp(rows.at(-1).time)}</span></div>
    </>
  );
}

export function MonitorTrend({ card, readings, now, children, withTable = true }) {
  const rows = monitorSeries(readings);
  return (
    <ChartFigure hasPlot={rows.length > 0} title="Histórico do monitor" summary={`${card.name}. ${rows.length} leituras no histórico. ${freshness(card, now).text}.`}>
      {children}
      <p className="text-xs text-muted-foreground">{freshness(card, now).text}</p>
      {rows.length ? <TrendPlot rows={rows} /> : <p className="text-sm text-muted-foreground">O Argos ainda não mandou uma leitura deste monitor.</p>}
      {withTable && rows.length > 0 && <DataDetails label={`Ver valores das ${rows.length} leituras`}>
        <table className="w-full text-left text-xs tabular-nums">
          <thead className="text-muted-foreground"><tr><th scope="col">Data e hora</th><th scope="col">Estado</th><th scope="col" className="text-right">Latência</th></tr></thead>
          <tbody className="divide-y divide-white/[0.05]">{rows.slice().reverse().map((r) => <tr key={r.time}>
            <td className="py-2">{readingStamp(new Date(r.time).toISOString())}</td><td>{stateLabel(r.status)}</td><td className="text-right">{r.latency === null ? 'sem dado' : r.latency.toLocaleString('pt-BR') + ' ms'}</td>
          </tr>)}</tbody>
        </table>
      </DataDetails>}
    </ChartFigure>
  );
}

export function MonitorTrends({ groups, now }) {
  const [selected, setSelected] = useState('');
  const id = useId();
  const monitors = groups.flatMap((g) => g.monitors);
  const card = monitors.find((m) => m.key === selected) || monitors.find((m) => m.checked_at && m.state !== 'sem_leitura') || monitors[0];
  const query = useQuery(monitorReadingsQuery(card.key));
  const picker = (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-xs text-muted-foreground">Monitor</label>
      <select id={id} value={card.key} onChange={(e) => setSelected(e.target.value)} className="h-11 w-full min-w-0 max-w-full truncate rounded-lg border border-border bg-background px-3 text-sm">
        {groups.map((group) => <optgroup key={group.kind} label={kindLabel(group.kind)}>
          {group.monitors.map((m) => <option key={m.key} value={m.key}>{m.name}</option>)}
        </optgroup>)}
      </select>
    </div>
  );
  const read = buildSectionRead([query]);
  if (!query.data) return <div className="praxis-panel min-w-0 space-y-4 rounded-2xl p-4">{picker}<SectionRead read={read} what="o histórico do monitor" /></div>;
  return <MonitorTrend card={card} readings={query.data} now={now}>{picker}</MonitorTrend>;
}
