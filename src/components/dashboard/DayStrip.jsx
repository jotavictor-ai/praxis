import { PageHero, StatTile } from '@/components/layout/PraxisPage';
import React from 'react';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { fortalezaDisplayDate } from '@/lib/dates';

/**
 * Faixa do dia: data, hora, saudação e quanto falta pra fechar o dia.
 * Fechado = feito, não rolou ou não hoje.
 */
/** `unknown`: tarefas ou hábitos não foram lidos; zero ali seria mentira. */
export default function DayStrip({ greeting, clock, userName, left = 0, total = 0, unknown = false }) {
  const dateStr = format(fortalezaDisplayDate(), 'EEE d MMM', { locale: ptBR });
  const firstName = userName ? String(userName).split(' ')[0] : '';
  const empty = !unknown && total === 0;
  const resolved = Math.max(0, total - left);
  const ratio = !unknown && total > 0 ? Math.min(1, resolved / total) : 0;

  return (
    <PageHero
      data-testid="day-strip"
      title={<span className="text-3xl font-bold tracking-tight sm:text-4xl">{firstName ? `${greeting}, ${firstName}` : greeting}</span>}
      kicker={<>{dateStr} · <time className="tabular-nums" dateTime={clock}>{clock}</time></>}
    >
      <div className="mt-5 rounded-2xl border border-primary/20 bg-primary/[0.045] p-4 sm:p-5">
        <StatTile emphasis="hero" className="border-0 bg-transparent p-0 sm:p-0" label="Faltam hoje" period={unknown || empty ? dateStr : `${dateStr} · ${resolved} de ${total} resolvidos`}
          value={<><span data-testid="day-left">{unknown ? '–' : empty ? 'Dia livre' : left}</span>{!unknown && !empty && <span className="ml-2 font-sans text-base font-medium text-muted-foreground">{left === 1 ? 'passo' : 'passos'}</span>}</>} />
        {!unknown && !empty && <>
          <div role="progressbar" aria-label="Progresso do dia" aria-valuemin={0} aria-valuemax={total} aria-valuenow={resolved}
            className="mt-4 h-2.5 overflow-hidden rounded-full bg-white/[0.08]">
            <div className="h-full w-full origin-left rounded-full bg-primary transition-transform duration-300 ease-out motion-reduce:transition-none"
              style={{ transform: `scaleX(${ratio})` }} />
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Resolvido: feito, não rolou ou não hoje.</p>
        </>}
      </div>
      <a href="#trilha-do-dia" className="mt-3 inline-flex min-h-11 items-center rounded-full px-3 text-sm font-medium text-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Ver trilha do dia</a>
    </PageHero>
  );
}
