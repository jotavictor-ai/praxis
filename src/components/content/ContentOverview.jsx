import React from 'react';
import { ArrowUpRight, BarChart3, CalendarDays, CheckCircle2, Clapperboard, Clock, FilterX, ShieldAlert, Sparkles } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { SectionHeading, StatGrid, StatTile } from '@/components/layout/PraxisPage';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { boardStages, displayDate, stageColor } from '@/lib/content';
import { cn } from '@/lib/utils';

export function ContentClientMetrics({ metrics, monthLabel }) {
  const { annotatedResult } = metrics;
  const hasResult = annotatedResult.count > 0;
  const resultValue = !hasResult
    ? 'Sem dado'
    : annotatedResult.views != null
      ? annotatedResult.views.toLocaleString('pt-BR')
      : annotatedResult.comments.toLocaleString('pt-BR');
  const resultParts = [];
  if (annotatedResult.views != null) resultParts.push(`${annotatedResult.views.toLocaleString('pt-BR')} visualizações`);
  if (annotatedResult.comments != null) resultParts.push(`${annotatedResult.comments.toLocaleString('pt-BR')} comentários`);
  const resultPeriod = hasResult
    ? resultParts.join(' · ')
    : 'Anote visualizações no post';

  return (
    <div data-testid="content-client-metrics" className="mt-3">
      <StatGrid className="mt-0 grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatTile
          icon={CalendarDays}
          tone="gold"
          label="Posts no mês"
          value={metrics.postsInMonth}
          period={monthLabel}
          className="min-w-0"
        />
        <StatTile
          icon={CheckCircle2}
          tone="success"
          label="Postados"
          value={metrics.posted}
          period="Publicados e medidos"
          className="min-w-0"
        />
        <StatTile
          icon={Clock}
          tone="ai"
          label="Próximos 7 dias"
          value={metrics.next7Days}
          period="Com data marcada"
          className="min-w-0"
        />
        <StatTile
          icon={BarChart3}
          tone={hasResult ? 'success' : 'neutral'}
          label="Resultado anotado"
          value={resultValue}
          period={resultPeriod}
          className="min-w-0"
        />
      </StatGrid>
    </div>
  );
}

export function ContentPipeline({ cards, stage, chooseStage }) {
  const groups = boardStages(cards);
  const activeGroup = stage ? groups.find((g) => g.id === stage) : null;
  return (
    <section data-testid="content-pipeline" aria-label="Fluxo de publicação" className="mt-3 border-t border-border/80 pt-3">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="praxis-card-title text-sm font-semibold text-foreground">Fluxo de publicação</h2>
          <span className="text-xs text-muted-foreground">Toque em uma etapa para filtrar</span>
        </div>
        <div className="flex items-center gap-2">
          {activeGroup ? (
            <Button
              type="button"
              variant="subtle"
              shape="pill"
              size="sm"
              className="min-h-11 gap-1.5 px-3 text-xs"
              onClick={() => chooseStage(null)}
            >
              <FilterX className="size-3.5" aria-hidden />
              Limpar filtro
            </Button>
          ) : null}
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {cards.length} {cards.length === 1 ? 'peça' : 'peças'}
          </span>
        </div>
      </div>
      <ol className="grid grid-cols-4 gap-1.5 xl:grid-cols-7">
        {groups.map((group, index) => {
          const selected = stage === group.id;
          return (
            <li key={group.id} className="min-w-0">
              <button
                type="button"
                aria-label={`${group.label}: ${group.cards.length} ${group.cards.length === 1 ? 'peça' : 'peças'}`}
                aria-pressed={selected}
                onClick={() => chooseStage(selected ? null : group.id)}
                className={cn(
                  'group relative flex min-h-[68px] w-full min-w-0 cursor-pointer flex-col justify-between overflow-hidden rounded-xl border p-2 text-left transition-[border-color,transform,background-color] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-safe:hover:-translate-y-0.5 motion-reduce:transition-none sm:min-h-[76px] sm:p-2.5',
                  selected
                    ? 'border-primary/70 bg-primary/14 ring-1 ring-inset ring-primary/35'
                    : 'border-border bg-background/50 hover:border-foreground/30 hover:bg-white/[0.04]',
                )}
              >
                <span className="flex w-full items-center justify-between gap-1">
                  <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: stageColor(group.id) }} aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block font-display text-xl font-semibold leading-none tabular-nums sm:text-2xl">
                    {group.cards.length}
                  </span>
                  <span
                    className={cn(
                      'mt-1 block whitespace-nowrap text-[10px] font-medium leading-tight tracking-tight sm:text-xs',
                      selected ? 'text-foreground' : 'text-secondary-foreground',
                    )}
                  >
                    {group.label}
                  </span>
                </span>
                <span
                  aria-hidden
                  className={cn('absolute inset-x-0 bottom-0 h-0.5 transition-opacity', selected ? 'opacity-100' : 'opacity-65 group-hover:opacity-100')}
                  style={{ backgroundColor: stageColor(group.id) }}
                />
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function ContentWeek({ week, open }) {
  const scheduled = week.flatMap((day) => day.cards);
  const featured = scheduled.slice(0, 3);
  return (
    <Card data-testid="content-week" className="min-w-0 p-4 sm:p-5">
      <SectionHeading kicker="Agenda" title="Próximos 7 dias" count={scheduled.length} icon={CalendarDays} />
      <div className="mt-4 grid grid-cols-7 gap-1.5 sm:gap-2" aria-label="Densidade de peças por dia">
        {week.map((day, index) => {
          const date = new Date(`${day.date}T12:00:00Z`);
          const weekday = new Intl.DateTimeFormat('pt-BR', { weekday: 'short', timeZone: 'UTC' }).format(date).replace('.', '');
          return (
            <div
              key={day.date}
              className={cn(
                'min-w-0 rounded-xl border px-1.5 py-2 text-center sm:px-2.5 sm:py-2.5',
                index === 0 ? 'border-primary/45 bg-primary/[0.07]' : 'border-border bg-background/40',
              )}
            >
              <span className="block text-[10px] font-medium uppercase text-muted-foreground sm:text-xs">{weekday}</span>
              <time dateTime={day.date} className="mt-1 block font-display text-base font-semibold tabular-nums sm:text-xl">
                {date.getUTCDate()}
              </time>
              <span className="mt-1.5 flex h-5 items-end justify-center gap-0.5" aria-label={`${day.cards.length} ${day.cards.length === 1 ? 'peça' : 'peças'}`}>
                {day.cards.length
                  ? Array.from({ length: Math.min(day.cards.length, 3) }, (_, i) => (
                    <span key={i} aria-hidden className="w-1.5 rounded-full bg-primary" style={{ height: `${8 + i * 4}px` }} />
                  ))
                  : <span aria-hidden className="mb-1 size-1 rounded-full bg-muted-foreground/40" />}
              </span>
              <span className="mt-1 block font-mono text-[10px] tabular-nums text-muted-foreground">{day.cards.length}</span>
            </div>
          );
        })}
      </div>
      {featured.length > 0 ? (
        <div className="mt-4 grid grid-cols-1 gap-2 border-t border-border pt-4 md:grid-cols-3">
          {featured.map((card) => (
            <button
              key={card.id}
              type="button"
              onClick={() => open(card.id)}
              className="flex min-h-11 min-w-0 items-center gap-3 rounded-xl border border-border bg-background/40 px-3 py-2 text-left transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span aria-hidden className="h-8 w-0.5 shrink-0 rounded-full" style={{ backgroundColor: stageColor(card.stage) }} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{card.title}</span>
                <span className="block text-xs text-muted-foreground">{displayDate(card.target_date)} · @{card.profile}</span>
              </span>
              <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            </button>
          ))}
        </div>
      ) : (
        <p className="mt-4 border-t border-border pt-4 text-sm text-muted-foreground">Sem data alvo nos próximos sete dias.</p>
      )}
    </Card>
  );
}

export function ContentStats({ overview, stage, onFilterApproval }) {
  const hasPendingApproval = overview.approval > 0;
  const filteringApproval = stage === 'aprovacao';
  return (
    <div data-testid="content-overview" className="mt-3 space-y-2.5">
      <StatGrid className="mt-0 grid-cols-1 gap-2.5 sm:grid-cols-3">
        <StatTile
          emphasis="hero"
          icon={hasPendingApproval ? ShieldAlert : CheckCircle2}
          tone={hasPendingApproval ? 'warning' : 'success'}
          label="Para aprovar"
          value={overview.approval}
          period={hasPendingApproval ? 'Aguardando sua revisão' : 'Tudo revisado'}
          className={cn(
            // Os três números dividem a mesma linha: o destaque não ocupa duas colunas aqui.
            'col-span-1 min-w-0',
            hasPendingApproval
              ? 'border-warning/35 bg-warning/[0.08]'
              : 'border-success/25 bg-success/[0.05]',
          )}
        />
        <StatTile
          icon={Sparkles}
          tone="ai"
          label="No fluxo"
          value={overview.inProgress}
          period="Da ideia à produção"
          className="min-w-0"
        />
        <StatTile
          icon={Clapperboard}
          tone="success"
          label="Publicadas"
          value={overview.published}
          period="Inclui peças medidas"
          className="min-w-0"
        />
      </StatGrid>
      {hasPendingApproval && onFilterApproval ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/35 bg-warning/[0.08] px-3.5 py-2 text-xs">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <StatusBadge tone="warning" icon={ShieldAlert}>Aprovação humana</StatusBadge>
            <span className="text-foreground">
              {overview.approval === 1
                ? '1 peça pronta para sua revisão antes da produção.'
                : `${overview.approval} peças prontas para sua revisão antes da produção.`}
            </span>
          </div>
          <Button
            type="button"
            variant="subtle"
            shape="pill"
            size="sm"
            className="min-h-11 border-warning/35 bg-warning/15 px-3.5 text-xs text-warning-foreground hover:bg-warning/25"
            onClick={() => onFilterApproval(filteringApproval ? null : 'aprovacao')}
          >
            {filteringApproval ? 'Mostrar todas' : 'Revisar agora'}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
