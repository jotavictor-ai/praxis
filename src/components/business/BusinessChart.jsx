import React from 'react';
import { Pie, PieChart, Cell } from 'recharts';
import { SectionHeading } from '@/components/layout/PraxisPage';
import { ChartContainer } from '@/components/ui/chart';
import { cn } from '@/lib/utils';

export const CHART_COLORS = [3, 4, 2, 5, 1].map((index) => `hsl(var(--chart-${index}))`);
export const GRID_STROKE = 'hsl(var(--border))';
export const AXIS_TICK = { fill: 'hsl(var(--muted-foreground))', fontSize: 11 };

export function ChartFigure({ title, summary, meta, children, className, hasPlot = true, ...props }) {
  const Tag = hasPlot ? 'figure' : 'section';
  const Caption = hasPlot ? 'figcaption' : 'header';
  return (
    <Tag className={cn('praxis-panel min-w-0 space-y-4 rounded-2xl p-4 sm:p-5', className)} aria-label={summary} {...props}>
      <Caption>
        <SectionHeading title={title} size="sm" action={meta && <span className="text-xs text-muted-foreground">{meta}</span>} />
      </Caption>
      {children}
    </Tag>
  );
}

/** O gráfico é visual. Legendas e valores em HTML continuam acessíveis pelo teclado e pelo leitor. */
export function Plot({ children, className, ...props }) {
  return <ChartContainer config={{}} aria-hidden="true" className={cn('aspect-auto h-40 w-full min-w-0', className)} {...props}>{children}</ChartContainer>;
}

export function ColorKey({ color, children, className }) {
  return (
    <span className={cn('inline-flex min-w-0 items-baseline gap-1.5', className)}>
      <i aria-hidden className="size-2 shrink-0 self-center rounded-full" style={{ backgroundColor: color }} />
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </span>
  );
}

export function BarTrack({ value, max, color, className }) {
  return (
    <span aria-hidden className={cn('block h-1.5 min-w-0 overflow-hidden rounded-full bg-white/[0.06]', className)}>
      {value > 0 && max > 0 && <span className="block h-full rounded-[inherit]" style={{ width: `${100 * value / max}%`, backgroundColor: color }} />}
    </span>
  );
}

/** Fatias com valor zero ficam só na legenda, sem inventar área no gráfico. */
export function Donut({ rows, center, caption, children }) {
  const slices = rows.filter((row) => row.value > 0);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-3">
      <div className="relative w-32 max-w-full shrink-0">
        <Plot className="h-32">
          <PieChart>
            <Pie data={slices} dataKey="value" nameKey="label" innerRadius="70%" outerRadius="96%" startAngle={90} endAngle={-270} stroke="hsl(var(--card))" strokeWidth={2} isAnimationActive={false}>
              {slices.map((row) => <Cell key={row.id} fill={row.color} />)}
            </Pie>
          </PieChart>
        </Plot>
        <div aria-hidden className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="praxis-stat-value">{center}</span>
          <span className="text-[11px] text-muted-foreground">{caption}</span>
        </div>
      </div>
      <div className="min-w-32 flex-1">{children}</div>
    </div>
  );
}

export function DataDetails({ label, children }) {
  return (
    <details className="min-w-0 border-t border-white/[0.07]">
      <summary className="min-h-11 cursor-pointer content-center rounded text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-ring">{label}</summary>
      {children}
    </details>
  );
}
