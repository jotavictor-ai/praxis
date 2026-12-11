import React from 'react';
import { Check, CheckCircle2, Receipt, Repeat, Sparkles } from 'lucide-react';
import { PRAXIA_HERO_CHUNKS, PRAXIA_HERO_ITEMS } from './demoHelpers';

const ITEM_STYLE = {
  gold: {
    icon: CheckCircle2,
    badge: 'border-primary/30 bg-primary/12 text-primary',
    iconColor: 'text-primary',
  },
  warning: {
    icon: Receipt,
    badge: 'border-warning/30 bg-warning/12 text-warning-foreground',
    iconColor: 'text-warning-foreground',
  },
  success: {
    icon: Repeat,
    badge: 'border-success/30 bg-success/12 text-success-foreground',
    iconColor: 'text-success-foreground',
  },
};

export default function PraxiaHeroCard({ className = '' }) {
  return (
    <aside
      aria-label="Exemplo de como a praxIA organiza o dia"
      className={`landing-praxia-card relative p-4 sm:p-4.5 ${className}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="relative h-6 min-w-[162px]">
          <span className="landing-praxia-status-busy absolute inset-0 inline-flex items-center gap-1.5 rounded-full border border-ai/35 bg-ai/15 px-2.5 text-[11px] font-medium text-ai-foreground">
            <Sparkles className="h-3 w-3 shrink-0" aria-hidden />
            praxIA organizando
          </span>
          <span className="landing-praxia-status-ready absolute inset-0 inline-flex w-fit items-center gap-1.5 rounded-full border border-success/35 bg-success/15 px-2.5 text-[11px] font-medium text-success-foreground">
            <Check className="h-3 w-3 shrink-0" aria-hidden />
            Pronto
          </span>
        </div>
        <span className="h-2 w-2 shrink-0 rounded-full bg-ai" aria-hidden />
      </div>

      <p className="mt-3 rounded-xl border border-white/[0.07] bg-background/80 px-3 py-2.5 text-xs leading-relaxed text-foreground/95">
        {PRAXIA_HERO_CHUNKS.map((chunk, idx) => (
          <React.Fragment key={chunk}>
            <span className={`landing-praxia-chunk landing-praxia-chunk-${idx}`}>
              {chunk}
            </span>
            {idx < PRAXIA_HERO_CHUNKS.length - 1 ? ' ' : ''}
          </React.Fragment>
        ))}
        <span
          className="landing-praxia-caret ml-0.5 inline-block h-3.5 w-[2px] translate-y-0.5 rounded-full bg-ai-foreground align-baseline"
          aria-hidden
        />
      </p>

      <ul className="mt-3 space-y-1.5" aria-label="Itens organizados pela praxIA">
        {PRAXIA_HERO_ITEMS.map((item, idx) => {
          const style = ITEM_STYLE[item.tone];
          const Icon = style.icon;
          return (
            <li
              key={item.title}
              className={`landing-praxia-item landing-praxia-item-${idx} flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-white/[0.03] px-2.5 py-2`}
            >
              <div className="flex min-w-0 items-center gap-2">
                <Icon className={`h-3.5 w-3.5 shrink-0 ${style.iconColor}`} aria-hidden />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`inline-flex rounded-full border px-1.5 py-0.5 text-[10px] font-medium leading-none ${style.badge}`}>
                      {item.kind}
                    </span>
                    <span className="truncate text-xs font-medium text-foreground">
                      {item.title}
                    </span>
                  </div>
                </div>
              </div>
              <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                {item.meta}
              </span>
            </li>
          );
        })}
      </ul>

      <p className="mt-2.5 text-[11px] text-muted-foreground">
        Exemplo ilustrativo.
      </p>
    </aside>
  );
}
