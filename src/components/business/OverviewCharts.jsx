import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { buildSectionRead } from '@/lib/readState';
import { SectionRead } from '@/components/shared/SectionRead';
import { chartMoney } from '@/lib/businessMoney';
import { dailyActivity, stageSeries } from '@/lib/businessChartSeries';
import { stageColor } from '@/lib/businessStageColors';
import { BarTrack, ChartFigure, DataDetails } from './BusinessChart';
import { StageLabel } from './BusinessBits';
import { allDealsQuery, useActivityDays } from './useBusinessCharts';

const shortDay = (day) => day.slice(8) + '/' + day.slice(5, 7);
const ACTIVITY_COLOR = 'hsl(var(--chart-3))';

export function Funnel({ hidden }) {
  const deals = useQuery(allDealsQuery);
  const rows = stageSeries(deals.data);
  const total = deals.data?.length || 0;
  const max = Math.max(...rows.map((r) => r.count));
  return (
    <SectionRead read={buildSectionRead([deals])} what="os estágios dos negócios">
      {total > 0 && (
        <ChartFigure title="Funil de negócios" summary={`${total} negócios distribuídos por estágio, com a soma das estimativas informadas.`}>
          <div className="grid grid-cols-[minmax(7rem,1fr)_minmax(2rem,1.4fr)_minmax(5rem,auto)] items-center gap-x-2 gap-y-2.5 text-xs">
            <span className="text-muted-foreground">Estágio</span>
            <span className="text-muted-foreground">Negócios</span>
            <span className="text-right text-muted-foreground">Estimativa</span>
            {rows.map((r) => (
              <React.Fragment key={r.stage}>
                <StageLabel stage={r.stage} />
                <span className="grid grid-cols-[1.2rem_1fr] items-center gap-1 tabular-nums">
                  {r.count}<BarTrack color={stageColor(r.stage)} value={r.count} max={max} className="h-2" />
                </span>
                <span className="text-right tabular-nums text-stone-300">
                  {r.cents === null ? 'sem valor' : chartMoney(r.cents, { compact: true, hidden })}
                  {r.cents !== null && r.missing > 0 && <small className="block text-muted-foreground">parcial</small>}
                </span>
              </React.Fragment>
            ))}
          </div>
        </ChartFigure>
      )}
    </SectionRead>
  );
}

export function ActivityChart({ today, onNewDeal }) {
  const query = useActivityDays(today);
  const rows = dailyActivity(query.data, today);
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  const recent = rows.slice(-7).reduce((sum, row) => sum + row.count, 0);
  const previous = rows.slice(-14, -7).reduce((sum, row) => sum + row.count, 0);
  const change = recent - previous;
  const max = Math.max(1, ...rows.map((row) => row.count));
  const points = rows.map((row, index) => `${10 + index * 20},${56 - row.count / max * 42}`).join(' ');
  return (
    <SectionRead read={buildSectionRead([query])} what="a atividade dos últimos 30 dias">
      {total ? (
        <ChartFigure title="Atividade em 30 dias" summary={`${total} registros nos 30 dias até ${shortDay(today)}, agrupados por dia.`}
          className="border-primary/15 bg-card/80" data-testid="mc-activity-panel">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground">Movimento registrado</p>
              <p className="mt-1 flex items-baseline gap-2"><b className="font-display text-5xl font-semibold leading-none tabular-nums text-foreground">{total}</b><span className="text-sm text-muted-foreground">registros</span></p>
            </div>
            <div data-testid="mc-activity-trend" className="rounded-xl border border-white/[0.08] bg-background/50 px-3 py-2 text-right">
              <p className="font-display text-xl font-semibold tabular-nums text-stone-100">{change > 0 ? '+' : ''}{change}</p>
              <p className="text-[11px] text-muted-foreground">vs. 7 dias anteriores</p>
            </div>
          </div>
          <div data-testid="mc-activity-heatmap" className="rounded-xl border border-white/[0.06] bg-background/40 px-2 py-3 sm:px-3">
            <svg className="h-24 w-full" viewBox="0 0 600 90" preserveAspectRatio="none" aria-hidden="true">
              <path d={`M ${points.replaceAll(' ', ' L ')}`} fill="none" stroke={ACTIVITY_COLOR} strokeWidth="2.5" vectorEffect="non-scaling-stroke" opacity="0.9" />
              {rows.map((row, index) => (
                <rect key={row.day} x={4 + index * 20} y="69" width="13" height="13" rx="3"
                  fill={ACTIVITY_COLOR} fillOpacity={row.count ? 0.38 + 0.62 * row.count / max : 0.11}>
                  <title>{`${shortDay(row.day)}: ${row.count} ${row.count === 1 ? 'registro' : 'registros'}`}</title>
                </rect>
              ))}
            </svg>
            <div className="mt-1 flex justify-between text-[11px] tabular-nums text-muted-foreground"><span>{shortDay(rows[0].day)}</span><span>Últimos 30 dias</span><span>Hoje</span></div>
          </div>
          <DataDetails label="Ver contagem por dia">
            <dl className="grid grid-cols-3 gap-x-4 gap-y-1 text-xs tabular-nums">
              {rows.map((r) => <div key={r.day} className="flex justify-between gap-1"><dt className="text-muted-foreground">{shortDay(r.day)}</dt><dd>{r.count}</dd></div>)}
            </dl>
          </DataDetails>
        </ChartFigure>
      ) : <Card data-testid="negocios-atividade-vazia" className="flex min-h-56 min-w-0 flex-col items-center justify-center border-dashed border-primary/20 p-5 text-center">
        <svg data-testid="mc-activity-empty-art" className="mb-4 h-16 w-40 text-primary" viewBox="0 0 160 64" fill="none" aria-hidden="true">
          <path d="M8 55h144M19 45V28m22 17V18m22 27V34m22 11V11m22 34V26m22 19V20" stroke="currentColor" strokeOpacity=".55" strokeWidth="5" strokeLinecap="round" />
          <path d="M11 48c21-19 39-15 59-22 22-8 39-18 78-10" stroke="currentColor" strokeWidth="2" strokeDasharray="3 5" strokeLinecap="round" />
          <circle cx="85" cy="11" r="5" fill="currentColor" />
        </svg>
        <p className="font-display text-base font-semibold text-stone-100">Nenhuma atividade nos últimos 30 dias</p>
        <p className="mt-1 max-w-sm text-sm text-muted-foreground">O primeiro registro aparece quando um negócio é criado.</p>
        <Button type="button" variant="outline" className="mt-4 min-h-11 rounded-full" onClick={onNewDeal}>Criar negócio</Button>
      </Card>}
    </SectionRead>
  );
}
