import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { praxisApi } from '@/api/praxisClient';
import { countItems, impactSegments, stateLabel } from '@/lib/infra';
import { cn } from '@/lib/utils';
import { FOCUS_RING } from '../BusinessBits';

export const INFRA_OVERVIEW_KEY = ['infra', 'overview'];
const FIVE_MINUTES = 5 * 60_000;

/**
 * Visão geral da infra, a mesma consulta para a aba e o bloco da visão geral (um cache só).
 * Refaz a cada 5 minutos e ao voltar para a janela; o "lido há X" anda sozinho com useNow.
 */
export function useInfraOverview(options = {}) {
  const { enabled = true } = options;
  return useQuery({
    queryKey: INFRA_OVERVIEW_KEY,
    queryFn: () => praxisApi.infra.overview(),
    enabled,
    refetchInterval: enabled ? FIVE_MINUTES : false,
    refetchOnWindowFocus: enabled,
  });
}

/** Relógio da tela: avança a cada minuto sem refazer consulta nenhuma. */
export function useNow(intervalMs = 60_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

/**
 * Cor de cada estado. Tudo certo no verde quieto da casa, atenção em dourado, falha em vermelho sóbrio,
 * sem leitura em cinza e com marca vazada (anel): sem leitura nunca parece verde, nem pela forma.
 */
export const STATE_TONES = Object.freeze({
  ok: { text: 'text-success-foreground', dot: 'bg-success', box: 'border-success/30 bg-success/[0.06]' },
  atencao: { text: 'text-warning-foreground', dot: 'bg-warning', box: 'border-warning/30 bg-warning/[0.06]' },
  falha: { text: 'text-destructive', dot: 'bg-destructive', box: 'border-destructive/30 bg-destructive/[0.06]' },
  sem_leitura: {
    text: 'text-muted-foreground',
    dot: 'bg-transparent ring-[1.5px] ring-inset ring-muted-foreground',
    box: 'border-white/10 bg-white/[0.02]',
  },
});

export const INFRA_COLORS = Object.freeze({
  ok: 'hsl(var(--stage-operacao))', atencao: 'hsl(var(--chart-4))',
  falha: 'hsl(0 76% 70%)', sem_leitura: 'hsl(var(--stage-pausado))',
});

export const toneOf = (state) => STATE_TONES[state] || STATE_TONES.sem_leitura;

export function StateDot({ state, className }) {
  return <span aria-hidden className={cn('h-2 w-2 shrink-0 rounded-full', toneOf(state).dot, className)} />;
}

/** Estado com cor e texto (nunca só cor). */
export function StateBadge({ state, className }) {
  return (
    <span
      className={cn('inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs font-medium', toneOf(state).text, className)}
      data-state={state}
    >
      <StateDot state={state} />
      {stateLabel(state)}
    </span>
  );
}

/** Faixa de contagem por estado, no mesmo desenho da faixa de números da visão geral. */
export function InfraCounts({ counts }) {
  const items = countItems(counts);
  return (
    <dl
      className="grid grid-cols-2 overflow-hidden rounded-2xl border border-white/[0.07] bg-card/30 lg:grid-cols-4"
      data-testid="infra-contagem"
    >
      {items.map((item, index) => {
        const tone = toneOf(item.state);
        return (
          <div
            key={item.state}
            className={cn(
              'min-w-0 px-4 py-3.5',
              index % 2 === 1 && 'border-l border-white/[0.06]',
              index >= 2 && 'border-t border-white/[0.06] lg:border-t-0',
              index === 2 && 'lg:border-l',
            )}
            data-testid={`infra-conta-${item.state}`}
            data-highlight={item.highlight ? 'true' : 'false'}
          >
            <dt
              className={cn(
                'flex items-center gap-1.5 text-xs font-medium leading-tight',
                item.highlight ? tone.text : 'text-muted-foreground',
              )}
            >
              {item.highlight ? <StateDot state={item.state} /> : null}
              {item.label}
            </dt>
            <dd
              className={cn(
                'praxis-stat-value mt-1.5',
                item.highlight ? (item.state === 'sem_leitura' ? 'text-stone-100' : tone.text) : 'text-muted-foreground',
              )}
            >
              {item.value}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/** "Afeta: Rise · Rede Vidal", com cada negócio tocável (abre o detalhe do negócio). */
export function ImpactLine({ impact, onOpenDeal, className, testId = 'infra-impacto' }) {
  const segments = impactSegments(impact);
  if (!segments.length) return null;
  return (
    <p className={cn('text-sm leading-relaxed text-stone-300 [overflow-wrap:anywhere]', className)} data-testid={testId}>
      {segments.map((segment, index) => {
        if (segment.type === 'deal') {
          return (
            <button
              key={`deal-${segment.deal.id}`}
              type="button"
              onClick={() => onOpenDeal?.(segment.deal)}
              className={cn(
                'rounded-sm font-medium text-stone-100 underline decoration-white/30 underline-offset-4 transition-colors hover:text-white hover:decoration-white/70',
                FOCUS_RING,
              )}
            >
              {segment.deal.title}
            </button>
          );
        }
        if (index === 0 && segment.text.startsWith('Afeta:')) {
          return (
            <React.Fragment key="afeta">
              <span className="text-muted-foreground">Afeta:</span>
              {segment.text.slice('Afeta:'.length)}
            </React.Fragment>
          );
        }
        return <React.Fragment key={`t-${index}`}>{segment.text}</React.Fragment>;
      })}
    </p>
  );
}

/** Negócio ligado como etiqueta tocável. */
export function DealTag({ deal, onOpen }) {
  return (
    <button
      type="button"
      onClick={() => onOpen?.(deal)}
      title={deal.client?.name ? `${deal.title} · ${deal.client.name}` : deal.title}
      className={cn(
        'inline-flex min-h-9 max-w-full items-center rounded-full border border-white/10 bg-white/[0.03] px-3 text-xs font-medium text-stone-200 transition-colors hover:border-white/20 hover:bg-white/[0.06] hover:text-white',
        FOCUS_RING,
      )}
      data-testid="infra-negocio"
    >
      <span className="truncate">{deal.title}</span>
    </button>
  );
}
