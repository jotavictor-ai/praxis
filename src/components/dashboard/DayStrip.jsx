import React from 'react';
import { Link } from 'react-router-dom';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { ArrowDown } from 'lucide-react';
import { fortalezaDisplayDate } from '@/lib/dates';
import PraxiaAvatar from '@/components/praxia/PraxiaAvatar';

/**
 * Faixa do dia compacta: data/hora uma única vez, saudação, atalho praxIA,
 * contador de passos restantes e barra fina dourada num único bloco sem card aninhado.
 */
export default function DayStrip({ greeting, clock, userName, left = 0, total = 0, unknown = false, onOpenPraxia }) {
  const dateStr = format(fortalezaDisplayDate(), 'EEE d MMM', { locale: ptBR });
  const firstName = userName ? String(userName).split(' ')[0] : '';
  const empty = !unknown && total === 0;
  const resolved = Math.max(0, total - left);
  const ratio = !unknown && total > 0 ? Math.min(1, resolved / total) : 0;
  const pct = Math.round(ratio * 100);
  const ringR = 17;
  const ringC = 2 * Math.PI * ringR;

  const praxiaPillClass =
    'praxis-interactive inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border border-ai/30 bg-ai/10 pl-1.5 pr-3.5 text-xs font-medium text-ai-foreground transition-[border-color,background-color] duration-150 hover:border-ai/50 hover:bg-ai/18 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none';

  return (
    <header
      data-testid="day-strip"
      className="praxis-panel praxis-dashboard-summary min-w-0 rounded-2xl px-4 py-3.5 sm:px-5 sm:py-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1">
          <p className="praxis-kicker-row text-xs text-muted-foreground">
            <span className="capitalize">{dateStr}</span>
            <span aria-hidden>·</span>
            <time className="font-mono tabular-nums" dateTime={clock}>{clock}</time>
          </p>
          <h1 className="praxis-title mt-0.5 break-words text-2xl font-bold leading-[1.12] tracking-[-0.03em] sm:text-[1.75rem]">
            {firstName ? `${greeting}, ${firstName}` : greeting}
          </h1>
        </div>

        {onOpenPraxia ? (
          <button
            type="button"
            onClick={onOpenPraxia}
            className={praxiaPillClass}
            aria-label="Abrir praxIA para conversar sobre hoje"
          >
            <PraxiaAvatar state="disponivel" size="xs" />
            <span>praxIA</span>
          </button>
        ) : (
          <Link
            to="/praxis-ia"
            className={praxiaPillClass}
            aria-label="Abrir Praxis IA"
          >
            <PraxiaAvatar state="disponivel" size="xs" />
            <span>praxIA</span>
          </Link>
        )}
      </div>

      <div data-testid="hero-stat" className="mt-2.5 border-t border-white/[0.06] pt-2">
        <div className="flex min-w-0 items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
            <span className="text-xs font-medium text-muted-foreground">Faltam hoje</span>
            <span data-testid="hero-value" className="font-display text-4xl font-semibold leading-none tracking-[-0.025em] tabular-nums text-foreground">
              <span data-testid="day-left">{unknown ? '–' : empty ? 'Dia livre' : left}</span>
              {!unknown && !empty ? (
                <span className="ml-1.5 font-sans text-sm font-medium tracking-normal text-muted-foreground">
                  {left === 1 ? 'passo' : 'passos'}
                </span>
              ) : null}
            </span>
          </div>
          {!unknown && !empty ? (
            <div
              className="relative hidden size-11 shrink-0 items-center justify-center sm:flex"
              aria-hidden
              data-testid="day-progress-ring"
            >
              <svg className="size-11 -rotate-90" viewBox="0 0 44 44">
                <circle
                  cx="22"
                  cy="22"
                  r={ringR}
                  fill="none"
                  strokeWidth="3.5"
                  className="stroke-white/[0.08]"
                />
                <circle
                  cx="22"
                  cy="22"
                  r={ringR}
                  fill="none"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  className="stroke-primary transition-[stroke-dashoffset] duration-300 ease-out motion-reduce:transition-none"
                  strokeDasharray={ringC}
                  strokeDashoffset={ringC * (1 - ratio)}
                />
              </svg>
              <span className="absolute text-[10px] font-semibold tabular-nums text-foreground">
                {pct}%
              </span>
            </div>
          ) : null}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center justify-between gap-x-3">
          <span data-testid="hero-period" className="text-xs tabular-nums text-muted-foreground">
            {unknown || empty ? dateStr : `${resolved} de ${total} resolvidos`}
          </span>
          <a
            href="#trilha-do-dia"
            className="-mr-2.5 inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-primary transition-colors duration-150 hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
          >
            <span>Ver trilha do dia</span>
            <ArrowDown className="h-3.5 w-3.5" aria-hidden />
          </a>
        </div>

        {!unknown && !empty ? (
          <div
            role="progressbar"
            aria-label="Progresso do dia"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={resolved}
            className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-white/[0.07]"
          >
            <div
              className="praxis-day-progress h-full w-full origin-left rounded-full bg-gradient-to-r from-primary to-gold-soft motion-reduce:transition-none"
              style={{ transform: `scaleX(${ratio})` }}
            />
          </div>
        ) : null}
      </div>
    </header>
  );
}
