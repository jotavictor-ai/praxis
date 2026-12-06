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

  return (
    <PageHero
      data-testid="day-strip"
      title={firstName ? `${greeting}, ${firstName}` : greeting}
      kicker={<>{dateStr} · <time className="tabular-nums" dateTime={clock}>{clock}</time></>}
      action={<a href="#trilha-do-dia" className="inline-flex min-h-11 items-center rounded-full border border-border px-4 text-sm font-medium hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Ver trilha do dia</a>}
    >
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile emphasis="hero" label="Faltam hoje" period={unknown || empty ? dateStr : `${dateStr} · ${total - left} de ${total} resolvidos`}
          value={<><span data-testid="day-left">{unknown ? '–' : empty ? 'Dia livre' : left}</span>{!unknown && !empty && <span className="ml-2 font-sans text-base font-medium text-muted-foreground">{left === 1 ? 'passo' : 'passos'}</span>}</>} />
      </div>
    </PageHero>
  );
}
