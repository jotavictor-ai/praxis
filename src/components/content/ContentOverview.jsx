import React from 'react';
import { ArrowUpRight, CalendarDays } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { SectionHeading, StatGrid, StatTile } from '@/components/layout/PraxisPage';
import { boardStages, displayDate, stageColor } from '@/lib/content';

export function ContentPipeline({ cards, stage, chooseStage }) {
  const groups = boardStages(cards);
  return <section data-testid="content-pipeline" aria-label="Fluxo de publicação" className="mt-5 border-t border-border pt-5">
    <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
      <div>
        <p className="praxis-kicker-row uppercase tracking-[0.18em]">Da ideia ao resultado</p>
        <h2 className="praxis-title mt-1 text-xl font-semibold sm:text-2xl">Fluxo de publicação</h2>
      </div>
      <span className="font-mono text-xs tabular-nums text-muted-foreground">{cards.length} {cards.length === 1 ? 'peça' : 'peças'} no quadro</span>
    </div>
    <ol className="grid grid-cols-4 gap-2 xl:grid-cols-7">
      {groups.map((group, index) => <li key={group.id} className="min-w-0">
        <button type="button" aria-label={`${group.label}: ${group.cards.length} ${group.cards.length === 1 ? 'peça' : 'peças'}`}
          aria-pressed={stage === group.id} onClick={() => chooseStage(stage === group.id ? null : group.id)}
          className={`group relative flex min-h-[96px] w-full min-w-0 flex-col justify-between overflow-hidden rounded-xl border p-2 text-left transition-[border-color,transform,background-color] duration-200 motion-safe:hover:-translate-y-0.5 motion-reduce:transition-none sm:min-h-[112px] sm:p-3 ${stage === group.id ? 'border-primary/60 bg-primary/10' : 'border-border bg-background/50 hover:border-foreground/30'}`}>
          <span className="flex w-full items-center justify-between gap-1">
            <span className="font-mono text-[10px] tabular-nums text-muted-foreground">{String(index + 1).padStart(2, '0')}</span>
            <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: stageColor(group.id) }} aria-hidden />
          </span>
          <span className="min-w-0">
            <span className="block font-display text-2xl font-semibold leading-none tabular-nums sm:text-3xl">{group.cards.length}</span>
            <span className="mt-1 block whitespace-nowrap text-[10px] font-medium leading-tight tracking-tight text-secondary-foreground sm:text-xs">{group.label}</span>
          </span>
          <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 opacity-70" style={{ backgroundColor: stageColor(group.id) }}/>
        </button>
      </li>)}
    </ol>
  </section>;
}

export function ContentWeek({ week, open }) {
  const scheduled = week.flatMap(day => day.cards);
  const featured = scheduled.slice(0, 3);
  return <Card data-testid="content-week" className="min-w-0 p-4 sm:p-5">
    <SectionHeading kicker="Agenda" title="Próximos 7 dias" count={scheduled.length} icon={CalendarDays}/>
    <div className="mt-5 grid grid-cols-7 gap-1.5 sm:gap-2" aria-label="Densidade de peças por dia">
      {week.map((day, index) => {
        const date = new Date(`${day.date}T12:00:00Z`);
        const weekday = new Intl.DateTimeFormat('pt-BR', { weekday: 'short', timeZone: 'UTC' }).format(date).replace('.', '');
        return <div key={day.date} className={`min-w-0 rounded-xl border px-1.5 py-2 text-center sm:px-2.5 sm:py-3 ${index === 0 ? 'border-primary/45 bg-primary/[0.07]' : 'border-border bg-background/40'}`}>
          <span className="block text-[10px] font-medium uppercase text-muted-foreground sm:text-xs">{weekday}</span>
          <time dateTime={day.date} className="mt-1 block font-display text-base font-semibold tabular-nums sm:text-xl">{date.getUTCDate()}</time>
          <span className="mt-2 flex h-5 items-end justify-center gap-0.5" aria-label={`${day.cards.length} ${day.cards.length === 1 ? 'peça' : 'peças'}`}>
            {day.cards.length ? Array.from({ length: Math.min(day.cards.length, 3) }, (_, i) => <span key={i} aria-hidden className="w-1.5 rounded-full bg-primary" style={{ height: `${8 + i * 4}px` }}/>)
              : <span aria-hidden className="mb-1 size-1 rounded-full bg-muted-foreground/40"/>}
          </span>
          <span className="mt-1 block font-mono text-[10px] tabular-nums text-muted-foreground">{day.cards.length}</span>
        </div>;
      })}
    </div>
    {featured.length > 0 ? <div className="mt-4 grid gap-2 border-t border-border pt-4 md:grid-cols-3">
      {featured.map(card => <button key={card.id} type="button" onClick={() => open(card.id)}
        className="flex min-h-11 min-w-0 items-center gap-3 rounded-xl border border-border bg-background/40 px-3 py-2 text-left transition-colors hover:border-foreground/30 focus-visible:ring-2 focus-visible:ring-ring">
        <span aria-hidden className="h-8 w-0.5 shrink-0 rounded-full" style={{ backgroundColor: stageColor(card.stage) }}/>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{card.title}</span>
          <span className="block text-xs text-muted-foreground">{displayDate(card.target_date)} · @{card.profile}</span>
        </span>
        <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" aria-hidden/>
      </button>)}
    </div> : <p className="mt-4 border-t border-border pt-4 text-sm text-muted-foreground">Sem data alvo nos próximos sete dias.</p>}
  </Card>;
}

export function ContentStats({ overview }) {
  return <div data-testid="content-overview"><StatGrid className="grid-cols-2 sm:grid-cols-4">
    <StatTile emphasis="hero" label="Para aprovar" value={overview.approval} period="Peças aguardando sua revisão" className="border-primary/25 bg-primary/[0.06]"/>
    <StatTile label="No fluxo" value={overview.inProgress} period="Da ideia à produção"/>
    <StatTile label="Publicadas" value={overview.published} period="Inclui peças medidas"/>
  </StatGrid></div>;
}
