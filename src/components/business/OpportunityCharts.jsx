import React from 'react';
import { StatGrid, StatTile } from '@/components/layout/PraxisPage';
import { chartMoney } from '@/lib/businessMoney';
import { stageColor } from '@/lib/businessStageColors';
import { BarTrack, ChartFigure } from './BusinessChart';
import { StageLabel } from './BusinessBits';

export default function OpportunityCharts({ rows, overdue, hidden }) {
  const total = rows.reduce((sum, r) => sum + r.count, 0);
  const missing = rows.reduce((sum, r) => sum + r.missing, 0);
  const known = rows.reduce((sum, r) => sum + (r.cents ?? 0), 0);
  const max = Math.max(...rows.map((r) => r.cents ?? 0));
  const most = Math.max(...rows.map((r) => r.count));
  return (
    <>
      <StatGrid className="mt-0">
        <StatTile label="Oportunidades abertas" value={total} />
        <StatTile label="Retornos vencidos" value={overdue} tone={overdue > 0 ? 'amber' : undefined} />
        <StatTile label={missing && missing < total ? 'Estimativa parcial' : 'Valor estimado'} value={missing === total ? 'sem valor' : chartMoney(known, { compact: true, hidden })} />
        <StatTile label="Sem estimativa" value={missing} />
      </StatGrid>
      {total > 0 && (
        <ChartFigure title="Oportunidades por estágio" summary={`${total} oportunidades abertas, ${missing} sem valor estimado.`}>
          <div className="grid gap-4 sm:grid-cols-3 sm:divide-x sm:divide-white/[0.07]">
            {rows.map((r) => (
              <div key={r.stage} className="min-w-0 space-y-2 sm:pl-4 sm:first:pl-0">
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <StageLabel stage={r.stage} /><b className="tabular-nums">{r.count}</b>
                </div>
                <BarTrack value={r.count} max={most} color={stageColor(r.stage)} className="h-2.5" />
                <div className="space-y-1 text-xs text-muted-foreground">
                  {r.cents === null ? <span>- sem valor estimado</span> : <>
                    <span>Estimativa{r.missing ? ' parcial' : ''} · {chartMoney(r.cents, { hidden })}</span>
                    {!hidden && <BarTrack value={r.cents} max={max} color={stageColor(r.stage)} className="h-1" />}
                  </>}
                </div>
              </div>
            ))}
          </div>
        </ChartFigure>
      )}
    </>
  );
}
