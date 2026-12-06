import React from 'react';
import { StatGrid, StatTile } from '@/components/layout/PraxisPage';
import { STAGES, PORTFOLIO_STAGES } from '@/lib/business';
import { chartMoney } from '@/lib/businessMoney';
import { clientRevenueSeries, stageSeries } from '@/lib/businessChartSeries';
import { stageColor } from '@/lib/businessStageColors';
import { BarTrack, ChartFigure, ColorKey } from './BusinessChart';
import { ConfirmedMoney, StageLabel } from './BusinessBits';

export default function PortfolioCharts({ clients, groups, own, hidden }) {
  const deals = [...groups.flatMap((group) => group.deals), ...own];
  const revenue = clientRevenueSeries(clients, groups);
  const max = Math.max(0, ...revenue.map((r) => r.cents ?? 0));
  const stages = stageSeries(deals, STAGES.filter((stage) => PORTFOLIO_STAGES.includes(stage) || deals.some((deal) => deal.stage === stage)));
  const most = Math.max(0, ...stages.map((r) => r.count));

  return (
    <>
      <StatGrid className="mt-0">
        <StatTile label="Negócios no portfólio" value={deals.length} />
        <StatTile label="Clientes com negócio" value={groups.length} />
        <StatTile label="Produtos próprios" value={own.length} />
        <StatTile label="Clientes com mensalidade" value={revenue.filter((r) => r.cents !== null).length} />
      </StatGrid>
      <div className="grid items-start gap-4 xl:grid-cols-[1.3fr_1fr]">
        {revenue.length > 0 && (
          <ChartFigure hasPlot={revenue.some((r) => r.cents !== null)} title="Mensalidades por cliente" summary={`Receita mensal informada por negócio ativo de ${clients.length} clientes. Cada segmento representa um negócio.`}>
            <p className="text-xs text-muted-foreground">Negócios em piloto, implantação e operação.</p>
            <ul className="divide-y divide-white/[0.07]">
              {revenue.map(({ client, segments, cents, missing }) => (
                <li key={client.id} className="space-y-2 py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-1 text-sm">
                    <strong className="font-medium [overflow-wrap:anywhere]">{client.name}</strong>
                    <span className="text-xs tabular-nums text-stone-300">{cents === null ? 'sem mensalidade' : chartMoney(cents, { hidden })}</span>
                  </div>
                  {segments.length > 0 && (
                    <>
                      {!hidden && <div aria-hidden className="flex h-2.5 overflow-hidden rounded-full bg-white/[0.06]">
                        {segments.map((deal) => <span key={deal.id} className="h-full" style={{ width: `${max ? 100 * deal.monthly_cents / max : 0}%`, backgroundColor: stageColor(deal.stage), boxShadow: 'inset -1px 0 hsl(var(--card))' }} />)}
                      </div>}
                      <ul className="space-y-1 text-xs text-muted-foreground">
                        {segments.map((deal) => (
                          <li key={deal.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <ColorKey color={stageColor(deal.stage)}>{deal.title}</ColorKey>
                            <span className="tabular-nums">{chartMoney(deal.monthly_cents, { hidden })}</span>
                            <ConfirmedMoney deal={deal} />
                          </li>
                        ))}
                      </ul>
                      {missing > 0 && <p className="text-xs text-muted-foreground">Total parcial · {missing} sem mensalidade</p>}
                    </>
                  )}
                </li>
              ))}
            </ul>
          </ChartFigure>
        )}
        {deals.length > 0 && (
          <ChartFigure title="Portfólio por estágio" summary={`${deals.length} negócios do portfólio distribuídos por estágio.`}>
            <dl className="space-y-3">
              {stages.map((r) => <div key={r.stage} className="grid grid-cols-[7rem_1fr_2ch] items-center gap-3 text-xs">
                <dt><StageLabel stage={r.stage} /></dt>
                <dd><BarTrack value={r.count} max={most} color={stageColor(r.stage)} className="h-2" /></dd>
                <dd className="text-right font-semibold tabular-nums">{r.count}</dd>
              </div>)}
            </dl>
          </ChartFigure>
        )}
      </div>
    </>
  );
}
