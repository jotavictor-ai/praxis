import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Activity } from 'lucide-react';
import { PraxisEmptyState } from '@/components/layout/PraxisPage';
import { Bar, BarChart, CartesianGrid, LabelList, XAxis, YAxis } from 'recharts';
import { buildSectionRead } from '@/lib/readState';
import { SectionRead } from '@/components/shared/SectionRead';
import { chartMoney } from '@/lib/businessMoney';
import { dailyActivity, stageSeries } from '@/lib/businessChartSeries';
import { stageColor } from '@/lib/businessStageColors';
import { BarTrack, ChartFigure, ColorKey, DataDetails, Plot, AXIS_TICK, GRID_STROKE } from './BusinessChart';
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
  return (
    <SectionRead read={buildSectionRead([query])} what="a atividade dos últimos 30 dias">
      {total ? (
        <ChartFigure title="Atividade em 30 dias" summary={`${total} registros nos 30 dias até ${shortDay(today)}, agrupados por dia.`}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-sm text-muted-foreground"><b className="praxis-stat-value mr-1 text-foreground">{total}</b> registros</span>
            <ColorKey color={ACTIVITY_COLOR} className="text-xs text-muted-foreground">Registros por dia</ColorKey>
          </div>
          <Plot>
            <BarChart data={rows} margin={{ top: 18, left: 0, right: 8, bottom: 0 }} accessibilityLayer={false}>
              <CartesianGrid vertical={false} stroke={GRID_STROKE} strokeDasharray="3 5" />
              <XAxis dataKey="day" ticks={[0, 9, 19, 29].map((i) => rows[i].day)} tickFormatter={shortDay} tick={AXIS_TICK} tickLine={false} axisLine={false} />
              <YAxis width={25} allowDecimals={false} tickCount={4} tick={AXIS_TICK} tickLine={false} axisLine={false} />
              <Bar dataKey="count" fill={ACTIVITY_COLOR} radius={[3, 3, 0, 0]} isAnimationActive={false}>
                {rows.filter((r) => r.count > 0).length <= 10 && <LabelList dataKey="count" position="top" fill="hsl(var(--foreground))" fontSize={11} formatter={(n) => n || ''} />}
              </Bar>
            </BarChart>
          </Plot>
          <DataDetails label="Ver contagem por dia">
            <dl className="grid grid-cols-3 gap-x-4 gap-y-1 text-xs tabular-nums">
              {rows.map((r) => <div key={r.day} className="flex justify-between gap-1"><dt className="text-muted-foreground">{shortDay(r.day)}</dt><dd>{r.count}</dd></div>)}
            </dl>
          </DataDetails>
        </ChartFigure>
      ) : <PraxisEmptyState compact data-testid="negocios-atividade-vazia" icon={Activity}
        title="Nenhuma atividade nos últimos 30 dias"
        description="Ao criar seu primeiro negócio, o registro aparece aqui."
        actionLabel="Criar negócio" onAction={onNewDeal} />}
    </SectionRead>
  );
}
