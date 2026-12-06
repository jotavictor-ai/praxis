import React from 'react';
import { useQueries } from '@tanstack/react-query';
import { BarChart3 } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { PraxisEmptyState } from '@/components/layout/PraxisPage';
import { SectionRead } from '@/components/shared/SectionRead';
import { buildSectionRead } from '@/lib/readState';
import { chartMoney, monthName, shareLabel } from '@/lib/businessMoney';
import { monthlyMoneySeries, revenueShares, sixMonthsEnding, unallocatedSeries } from '@/lib/businessMoneySeries';
import { BarTrack, CHART_COLORS, ChartFigure, ColorKey, DataDetails, Donut } from '../BusinessChart';
import { summaryKey } from './useBusinessMoney';
import { Money } from './MoneyBits';

const SERIES = [
  { key: 'received', label: 'Recebido', color: 'hsl(var(--stage-operacao))' },
  { key: 'costs', label: 'Custos', color: 'hsl(var(--chart-1))' },
  { key: 'result', label: 'Resultado', color: 'hsl(var(--chart-3))' },
];
const monthShort = (month) => monthName(month).slice(0, 3);

/** Seis meses em SVG leve, com barras de entrada e saída e o resultado sobreposto. Lacunas não se ligam. */
function FlowSvg({ rows }) {
  const measured = rows.flatMap((row) => SERIES.map(({ key }) => row[key]).filter((value) => value !== null));
  const high = Math.max(1, ...measured, 0);
  const low = Math.min(0, ...measured);
  const y = (value) => 14 + ((high - value) / (high - low)) * 118;
  const zero = y(0);
  const x = (index) => 50 + index * 92;
  const points = rows.map((row, index) => row.result === null ? null : { x: x(index) + 11, y: y(row.result) });
  return (
    <svg data-testid="dinheiro-fluxo-svg" viewBox="0 0 560 168" className="h-auto w-full overflow-visible" aria-hidden="true" focusable="false">
      {[0, 0.5, 1].map((step) => <line key={step} x1="25" x2="555" y1={14 + step * 118} y2={14 + step * 118} stroke="hsl(var(--border))" strokeDasharray={step === 1 ? undefined : '3 5'} />)}
      <line x1="25" x2="555" y1={zero} y2={zero} stroke="hsl(var(--muted-foreground))" strokeOpacity="0.6" />
      {rows.map((row, index) => <g key={row.month}>
        {SERIES.slice(0, 2).map((item, barIndex) => row[item.key] === null ? null : <rect key={item.key}
          x={x(index) + barIndex * 18} y={Math.min(zero, y(row[item.key]))}
          width="15" height={Math.max(1, Math.abs(zero - y(row[item.key])))} rx="3" fill={item.color} />)}
        <text x={x(index) + 12} y="158" textAnchor="middle" fill="hsl(var(--muted-foreground))" fontSize="12">{monthShort(row.month)}</text>
      </g>)}
      {points.slice(1).map((point, index) => point && points[index] ? <line key={index} x1={points[index].x} y1={points[index].y} x2={point.x} y2={point.y} stroke={SERIES[2].color} strokeWidth="2.5" /> : null)}
      {points.map((point, index) => point ? <circle key={rows[index].month} cx={point.x} cy={point.y} r="3.5" fill={SERIES[2].color} stroke="hsl(var(--card))" strokeWidth="1.5" /> : null)}
    </svg>
  );
}

export function MoneyHistory({ month, counts, hidden }) {
  const months = sixMonthsEnding(month);
  const queries = useQueries({ queries: months.map((m) => ({ queryKey: summaryKey(m), queryFn: () => praxisApi.businessMoney.summary(m) })) });
  const rows = monthlyMoneySeries(month, queries.map((q) => q.data), counts);
  const hasData = rows.some((r) => SERIES.some((item) => r[item.key] !== null));
  const previousSummary = queries.at(-2)?.data;
  const previousReceived = previousSummary?.received_count > 0
    ? chartMoney(rows.at(-2)?.received ?? null, { hidden }) : 'sem recebimento registrado';

  return (
    <SectionRead read={buildSectionRead(queries)} what="o histórico dos seis meses">
      {hasData ? (
        <ChartFigure title="Fluxo em seis meses" summary={`Recebido, custos e resultado mensal de ${months[0]} a ${month}, com lacunas onde falta dado.`} className="flex min-h-full flex-col justify-between">
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-stone-300">
            {SERIES.map((s) => <li key={s.key}><ColorKey color={s.color}>{s.label}</ColorKey></li>)}
          </ul>
          {!hidden ? <FlowSvg rows={rows} /> : <div className="flex min-h-32 items-center justify-center text-sm text-muted-foreground">Valores ocultos</div>}
          <p data-testid="dinheiro-comparativo" className="border-t border-white/[0.07] pt-3 text-xs text-stone-300">
            Mês anterior: <strong className="font-semibold text-stone-100">{previousReceived}</strong>
            <span className="mx-2 text-muted-foreground" aria-hidden="true">·</span>
            Mês escolhido: <strong className="font-semibold text-stone-100">{chartMoney(rows.at(-1)?.received ?? null, { hidden })}</strong>
          </p>
          <DataDetails label="Ver valores dos seis meses"><table className="w-full table-fixed text-right text-xs tabular-nums">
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
          {rows.some((r) => SERIES.some((s) => r[s.key] === null)) && <p className="mt-2 text-xs text-muted-foreground">Sem dado onde faltam lançamentos ou o valor de um custo.</p>}
          </DataDetails>
        </ChartFigure>
      ) : <PraxisEmptyState compact icon={BarChart3} title="Fluxo ainda sem lançamentos" description="O Midas ainda não mandou recebimentos ou custos com valor para esses seis meses." className="flex min-h-[15rem] items-center" data-testid="dinheiro-fluxo-vazio" />}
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
