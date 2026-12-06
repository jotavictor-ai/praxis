import React from 'react';
import { useQueries } from '@tanstack/react-query';
import { Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, XAxis, YAxis } from 'recharts';
import { praxisApi } from '@/api/praxisClient';
import { SectionRead } from '@/components/shared/SectionRead';
import { buildSectionRead } from '@/lib/readState';
import { chartMoney, monthName, shareLabel } from '@/lib/businessMoney';
import { monthlyMoneySeries, revenueShares, sixMonthsEnding, unallocatedSeries } from '@/lib/businessMoneySeries';
import { AXIS_TICK, BarTrack, CHART_COLORS, ChartFigure, ColorKey, Donut, GRID_STROKE, Plot } from '../BusinessChart';
import { summaryKey } from './useBusinessMoney';
import { Money } from './MoneyBits';

const SERIES = [
  { key: 'received', label: 'Recebido', color: 'hsl(var(--stage-operacao))' },
  { key: 'costs', label: 'Custos', color: 'hsl(var(--chart-1))' },
  { key: 'result', label: 'Resultado', color: 'hsl(var(--chart-3))' },
];
const monthShort = (month) => monthName(month).slice(0, 3);
const tickMoney = (cents) => chartMoney(Math.round(cents), { compact: true }).replaceAll(' ', '\u00a0');

export function MoneyHistory({ month, counts, hidden }) {
  const months = sixMonthsEnding(month);
  const queries = useQueries({ queries: months.map((m) => ({ queryKey: summaryKey(m), queryFn: () => praxisApi.businessMoney.summary(m) })) });
  const rows = monthlyMoneySeries(month, queries.map((q) => q.data), counts);
  const hasData = rows.some((r) => SERIES.some((item) => r[item.key] !== null));

  return (
    <SectionRead read={buildSectionRead(queries)} what="o histórico dos seis meses">
      {hasData ? (
        <ChartFigure title="Dinheiro em seis meses" summary={`Recebido, custos e resultado mensal de ${months[0]} a ${month}, com lacunas onde falta dado.`}>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-stone-300">
            {SERIES.map((s) => <li key={s.key}><ColorKey color={s.color}>{s.label}</ColorKey></li>)}
          </ul>
          {!hidden && <Plot className="h-48">
            <ComposedChart data={rows} margin={{ top: 6, right: 8, left: 0, bottom: 0 }} accessibilityLayer={false}>
              <CartesianGrid stroke={GRID_STROKE} strokeDasharray="3 5" vertical={false} />
              <XAxis dataKey="month" tickFormatter={monthShort} tick={AXIS_TICK} axisLine={false} tickLine={false} />
              <YAxis tickFormatter={tickMoney} width={77} tick={AXIS_TICK} tickCount={4} axisLine={false} tickLine={false} />
              <ReferenceLine y={0} stroke="hsl(var(--muted-foreground))" />
              {SERIES.slice(0, 2).map((s) => <Bar key={s.key} dataKey={s.key} fill={s.color} maxBarSize={22} radius={[3, 3, 0, 0]} isAnimationActive={false} />)}
              <Line dataKey="result" type="linear" stroke={SERIES[2].color} strokeWidth={2} dot={{ r: 3 }} connectNulls={false} isAnimationActive={false} />
            </ComposedChart>
          </Plot>}
          <table className="w-full table-fixed text-right text-xs tabular-nums">
            <caption className="sr-only">Valores por mês em reais</caption>
            <thead className="text-muted-foreground"><tr>
              <th scope="col" className="w-[19%] text-left font-medium">Mês</th>
              {SERIES.map((s) => <th scope="col" key={s.key} className="font-medium">{s.label}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-white/[0.05]">
              {rows.map((r) => <tr key={r.month}>
                <th scope="row" className="py-1.5 text-left font-normal text-stone-300">{monthShort(r.month)}/{r.month.slice(2,4)}</th>
                {SERIES.map((s) => <td key={s.key} className={r[s.key] === null ? 'text-muted-foreground' : 'text-foreground'}>{chartMoney(r[s.key], { hidden })}</td>)}
              </tr>)}
            </tbody>
          </table>
          {rows.some((r) => SERIES.some((s) => r[s.key] === null)) && <p className="text-xs text-muted-foreground">Sem dado onde faltam lançamentos ou o valor de um custo.</p>}
        </ChartFigure>
      ) : <p className="rounded-xl border border-border p-4 text-sm text-muted-foreground">O Midas ainda não mandou recebimentos ou custos com valor para esses seis meses.</p>}
    </SectionRead>
  );
}

export function ConcentrationChart({ entries, hidden }) {
  const rows = revenueShares(entries).map((entry, index) => ({ ...entry, value: entry.bps, color: CHART_COLORS[index % CHART_COLORS.length] }));
  if (!rows.some((r) => r.value > 0)) return <p className="rounded-xl border border-border p-4 text-sm text-muted-foreground">A origem da receita aparece quando o Midas registra um recebimento nos últimos 90 dias.</p>;
  return (
    <ChartFigure title="De quem vem o dinheiro" meta="Recebido nos últimos 90 dias" summary={`Participação de ${rows.length} origens na receita recebida nos últimos 90 dias.`} data-testid="dinheiro-origem">
      <Donut rows={rows} center={rows.length} caption={rows.length === 1 ? 'origem' : 'origens'}>
        <ul className="space-y-3 text-xs">
          {rows.map((r) => <li key={r.id} className="flex items-baseline justify-between gap-2">
            <div className="min-w-0"><ColorKey color={r.color}>{r.label}</ColorKey>
              <span className="block pl-3.5 text-muted-foreground"><Money cents={r.cents} hidden={hidden} /></span>
            </div>
            <strong className="tabular-nums">{shareLabel(r.bps)}</strong>
          </li>)}
        </ul>
      </Donut>
    </ChartFigure>
  );
}

export function UnallocatedChart({ costs, hidden }) {
  const rows = unallocatedSeries(costs);
  if (!rows.length) return null;
  const color = 'hsl(var(--chart-1))';
  return (
    <ChartFigure title="Custos sem rateio" summary={`Parte de cada custo do mês que ainda está sem rateio. ${rows.length} custos nessa situação.`}>
      <p className="text-xs text-muted-foreground"><ColorKey color={color}>Parcela de cada custo que ficou na estrutura</ColorKey></p>
      <ul className="space-y-3">
        {rows.map((r) => <li key={r.id} className="space-y-1.5">
          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2 text-xs">
            <span className="font-medium [overflow-wrap:anywhere]">{r.label}</span>
            <span className="tabular-nums text-stone-300">{shareLabel(r.bps)} · {r.cents === null ? 'sem dado de valor' : chartMoney(r.cents, { hidden })}</span>
          </div>
          <BarTrack value={r.bps} max={10000} color={color} />
        </li>)}
      </ul>
    </ChartFigure>
  );
}
