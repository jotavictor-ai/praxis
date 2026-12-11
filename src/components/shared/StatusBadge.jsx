import React from 'react';
import { cn } from '@/lib/utils';

const TONE_STYLES = {
  neutral: 'border-white/[0.08] bg-white/[0.04] text-secondary-foreground',
  gold: 'border-primary/30 bg-primary/12 text-primary',
  ai: 'border-ai/35 bg-ai/14 text-ai-foreground',
  success: 'border-success/30 bg-success/12 text-success-foreground',
  warning: 'border-warning/35 bg-warning/12 text-warning-foreground',
  danger: 'border-destructive/35 bg-destructive/12 text-destructive',
  info: 'border-info/30 bg-info/12 text-info-foreground',
};

const DOT_STYLES = {
  neutral: 'bg-muted-foreground',
  gold: 'bg-primary',
  ai: 'bg-ai',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-destructive',
  info: 'bg-info',
};

/**
 * Selo semântico padrão da Praxis. Substitui classes Tailwind cruas por tokens do Design System.
 */
export function StatusBadge({ tone = 'neutral', dot = false, icon: Icon, children, className, ...props }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium leading-5',
        TONE_STYLES[tone] || TONE_STYLES.neutral,
        className,
      )}
      {...props}
    >
      {dot ? <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', DOT_STYLES[tone] || DOT_STYLES.neutral)} aria-hidden /> : null}
      {Icon ? <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden /> : null}
      <span className="truncate">{children}</span>
    </span>
  );
}

/**
 * Selo padronizado de origem e frescor de dados (ex.: "Pluggy · Argos · há 1h", "Power BI · Atlas", "Simulado · Demo").
 */
export function SourceFreshnessBadge({ source, updatedLabel, state = 'fresh', simulated = false, className, ...props }) {
  const tone = simulated
    ? 'ai'
    : state === 'stale'
      ? 'warning'
      : state === 'error'
        ? 'danger'
        : state === 'pending'
          ? 'neutral'
          : 'success';

  const parts = [source, updatedLabel].filter(Boolean);
  if (!parts.length) return null;

  return (
    <StatusBadge tone={tone} dot className={cn('max-w-full font-normal', className)} {...props}>
      {parts.join(' · ')}
    </StatusBadge>
  );
}
