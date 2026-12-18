import React, { useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { PraxisEmptyState } from '@/components/layout/PraxisPage';
import { FORMATS, SIMPLE_STAGES } from '@/lib/apiShared/contentVocabulary';
import { calendarMonthGrid, calendarWeekDays, displayDate, shiftDateKey, shiftMonth, simpleStageColor, simpleStageMeta } from '@/lib/content';
import { cn } from '@/lib/utils';

const WEEKDAYS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];

function DayDatePicker({ card, onMoveDate, busy, onClose }) {
  const [value, setValue] = useState(card.target_date || '');
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-border/70 pt-2" onClick={e => e.stopPropagation()}>
      <label className="sr-only" htmlFor={`pick-date-${card.id}`}>Escolher dia para {card.title}</label>
      <input
        id={`pick-date-${card.id}`}
        type="date"
        value={value}
        onChange={e => setValue(e.target.value)}
        className="h-10 min-w-0 flex-1 rounded-xl border border-input bg-background px-2.5 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <Button
        type="button"
        size="sm"
        className="min-h-10 rounded-full px-3 text-xs"
        disabled={busy || !value || value === card.target_date}
        onClick={() => { onMoveDate(card, value); onClose(); }}
      >
        Salvar dia
      </Button>
      <Button type="button" size="sm" variant="ghost" className="min-h-10 rounded-full px-2.5 text-xs" onClick={onClose}>
        Cancelar
      </Button>
    </div>
  );
}

function CalendarPostChip({ card, canEdit, onOpen, onDragStart, onDragEnd, busy }) {
  const meta = simpleStageMeta(card.stage);
  return (
    <button
      type="button"
      draggable={canEdit && !busy}
      onDragStart={e => onDragStart(e, card)}
      onDragEnd={onDragEnd}
      onClick={() => onOpen(card.id)}
      data-testid={`calendar-card-${card.id}`}
      data-simple-stage={meta.id}
      aria-label={card.title}
      style={{ borderLeftColor: meta.color }}
      className={cn(
        'group block w-full min-w-0 rounded-lg border border-border/80 border-l-[3px] bg-card/90 px-2 py-1.5 text-left transition-[border-color,background-color] hover:border-foreground/35 hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        canEdit && 'cursor-grab active:cursor-grabbing',
        busy && 'opacity-60',
      )}
    >
      <span className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
        <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: meta.color }} />
        <span className="truncate">{meta.label}</span>
        <span className="ml-auto shrink-0 text-[10px] opacity-80">{FORMATS[card.format]}</span>
      </span>
      <span className="mt-0.5 line-clamp-2 break-words text-xs font-medium leading-snug text-foreground">
        {card.title}
      </span>
    </button>
  );
}

function MobilePostCard({ card, canEdit, onOpen, onMoveDate, busy }) {
  const meta = simpleStageMeta(card.stage);
  const [picking, setPicking] = useState(false);
  return (
    <div
      data-testid={`mobile-calendar-card-${card.id}`}
      data-simple-stage={meta.id}
      style={{ borderLeftColor: meta.color }}
      className="min-w-0 rounded-xl border border-border/80 border-l-[3px] bg-card/85 p-3"
    >
      <div className="flex items-start justify-between gap-2">
        <button
          type="button"
          onClick={() => onOpen(card.id)}
          aria-label={card.title}
          className="min-h-11 min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: meta.color }} />
            <span className="font-medium text-foreground/90">{meta.label}</span>
            <span>·</span>
            <span>{FORMATS[card.format]}</span>
            {card.profile ? <><span>·</span><span className="truncate">{card.profile}</span></> : null}
          </span>
          <span className="mt-1 block break-words text-sm font-medium leading-snug text-foreground">{card.title}</span>
        </button>
        {canEdit ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={`Mudar dia de ${card.title}`}
            className="min-h-11 shrink-0 rounded-full px-3 text-xs"
            disabled={busy}
            onClick={() => setPicking(v => !v)}
          >
            <CalendarDays className="size-3.5" aria-hidden />
            Dia
          </Button>
        ) : null}
      </div>
      {picking && canEdit ? (
        <DayDatePicker card={card} onMoveDate={onMoveDate} busy={busy} onClose={() => setPicking(false)} />
      ) : null}
    </div>
  );
}

export default function ContentCalendar({
  cards,
  today,
  monthYear,
  onChangeMonth,
  weekAnchor,
  onChangeWeek,
  canEdit,
  onOpen,
  onCreateOnDate,
  onMoveDate,
  busyCardId,
  hasFilter,
  onClearFilter,
}) {
  const [draggingId, setDraggingId] = useState(null);
  const [dropDate, setDropDate] = useState(null);
  const [unscheduledPickerId, setUnscheduledPickerId] = useState(null);

  const month = calendarMonthGrid(monthYear.year, monthYear.month, cards, today);
  const weekDays = calendarWeekDays(weekAnchor, cards, today);
  const weekStart = weekDays[0]?.date;
  const weekEnd = weekDays[6]?.date;
  const weekRangeLabel = weekStart && weekEnd
    ? `${weekStart.slice(8, 10)}/${weekStart.slice(5, 7)} a ${weekEnd.slice(8, 10)}/${weekEnd.slice(5, 7)}`
    : '';

  const cardById = new Map(cards.map(c => [c.id, c]));

  function handleDragStart(event, card) {
    setDraggingId(card.id);
    event.dataTransfer.setData('text/plain', card.id);
    event.dataTransfer.effectAllowed = 'move';
  }

  function handleDragEnd() {
    setDraggingId(null);
    setDropDate(null);
  }

  function handleDragOver(event, date) {
    if (!canEdit) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (dropDate !== date) setDropDate(date);
  }

  function handleDrop(event, targetDate) {
    event.preventDefault();
    const id = event.dataTransfer.getData('text/plain') || draggingId;
    setDraggingId(null);
    setDropDate(null);
    if (!id || !canEdit) return;
    const card = cardById.get(id);
    if (!card || card.target_date === targetDate) return;
    onMoveDate(card, targetDate);
  }

  function goToday() {
    const [y, m] = today.split('-').map(Number);
    onChangeMonth({ year: y, month: m });
    onChangeWeek(today);
  }

  return (
    <div className="min-w-0 space-y-5" data-testid="content-calendar">
      {cards.length === 0 ? (
        <PraxisEmptyState
          compact
          icon={CalendarDays}
          tone={hasFilter ? 'neutral' : 'gold'}
          title={hasFilter ? 'Nenhum post neste filtro' : 'Seu calendário ainda está vazio'}
          description={hasFilter ? 'Limpe os filtros para ver todos os posts.' : 'Crie seu primeiro post para organizar a semana no calendário.'}
          actionLabel={hasFilter ? 'Limpar filtros' : canEdit ? 'Criar primeiro post' : undefined}
          onAction={hasFilter ? onClearFilter : canEdit ? () => onCreateOnDate(today) : undefined}
        />
      ) : null}

      {/* Desktop: calendário mensal (7 colunas, arrastar entre dias) */}
      <Card className="hidden min-w-0 p-4 md:block lg:p-5" data-testid="content-calendar-month">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Mês anterior"
              className="size-11 rounded-full"
              onClick={() => onChangeMonth(shiftMonth(monthYear.year, monthYear.month, -1))}
            >
              <ChevronLeft className="size-4" aria-hidden />
            </Button>
            <h3 className="min-w-[11rem] text-center font-display text-lg font-semibold text-foreground">
              {month.monthLabel}
            </h3>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Próximo mês"
              className="size-11 rounded-full"
              onClick={() => onChangeMonth(shiftMonth(monthYear.year, monthYear.month, 1))}
            >
              <ChevronRight className="size-4" aria-hidden />
            </Button>
            <Button type="button" variant="subtle" size="sm" className="ml-1 min-h-11 rounded-full px-3.5 text-xs" onClick={goToday}>
              Hoje
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground" aria-label="Legenda das etapas">
            {Object.entries(SIMPLE_STAGES).map(([id, label]) => (
              <span key={id} className="inline-flex items-center gap-1.5">
                <span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: simpleStageColor(id) }} />
                {label}
              </span>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-7 gap-2 pb-2 text-center text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {WEEKDAYS.map(day => <div key={day}>{day}</div>)}
        </div>

        <div className="grid grid-cols-7 gap-2">
          {month.cells.map(cell => {
            const isOver = dropDate === cell.date;
            return (
              <div
                key={cell.date}
                data-testid={`calendar-day-${cell.date}`}
                data-calendar-date={cell.date}
                onDragOver={e => handleDragOver(e, cell.date)}
                onDragLeave={() => { if (dropDate === cell.date) setDropDate(null); }}
                onDrop={e => handleDrop(e, cell.date)}
                className={cn(
                  'group flex min-h-[116px] min-w-0 flex-col rounded-xl border p-2 transition-colors',
                  isOver
                    ? 'border-primary bg-primary/[0.1] ring-1 ring-inset ring-primary/40'
                    : cell.isToday
                      ? 'border-primary/45 bg-primary/[0.05]'
                      : cell.inMonth
                        ? 'border-border/80 bg-background/45'
                        : 'border-border/40 bg-background/20 opacity-60',
                )}
              >
                <div className="mb-1.5 flex items-center justify-between gap-1">
                  <time
                    dateTime={cell.date}
                    className={cn(
                      'inline-flex size-6 items-center justify-center rounded-full font-mono text-xs tabular-nums',
                      cell.isToday ? 'bg-primary font-semibold text-primary-foreground' : 'text-muted-foreground',
                    )}
                  >
                    {cell.dayNumber}
                  </time>
                  {canEdit ? (
                    <button
                      type="button"
                      aria-label={`Novo post em ${displayDate(cell.date)}`}
                      onClick={() => onCreateOnDate(cell.date)}
                      className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground opacity-0 transition-opacity hover:bg-white/10 hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-hover:opacity-100"
                    >
                      <Plus className="size-3.5" aria-hidden />
                    </button>
                  ) : null}
                </div>
                <div className="min-w-0 space-y-1.5">
                  {cell.cards.map(card => (
                    <CalendarPostChip
                      key={card.id}
                      card={card}
                      canEdit={canEdit}
                      onOpen={onOpen}
                      onDragStart={handleDragStart}
                      onDragEnd={handleDragEnd}
                      busy={busyCardId === card.id}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Celular: semana (7 dias sem barra de rolagem horizontal, toque para mudar o dia) */}
      <Card className="min-w-0 p-3.5 md:hidden" data-testid="content-calendar-week">
        <div className="mb-3 flex items-center justify-between gap-2">
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Semana anterior"
            className="size-11 shrink-0 rounded-full"
            onClick={() => onChangeWeek(shiftDateKey(weekAnchor, -7))}
          >
            <ChevronLeft className="size-4" aria-hidden />
          </Button>
          <div className="min-w-0 text-center">
            <p className="font-display text-sm font-semibold tabular-nums text-foreground">{weekRangeLabel}</p>
            <button type="button" onClick={goToday} className="text-xs font-medium text-primary hover:underline">
              Ir para esta semana
            </button>
          </div>
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Próxima semana"
            className="size-11 shrink-0 rounded-full"
            onClick={() => onChangeWeek(shiftDateKey(weekAnchor, 7))}
          >
            <ChevronRight className="size-4" aria-hidden />
          </Button>
        </div>

        {/* Faixa de 7 dias sem scroll lateral */}
        <div className="mb-4 grid grid-cols-7 gap-1" aria-label="Dias da semana">
          {weekDays.map(day => (
            <a
              key={day.date}
              href={`#semana-dia-${day.date}`}
              className={cn(
                'flex min-h-12 min-w-0 flex-col items-center justify-center rounded-xl border px-0.5 py-1.5 text-center transition-colors',
                day.isToday ? 'border-primary/60 bg-primary/12 text-foreground' : 'border-border/70 bg-background/40 text-muted-foreground',
              )}
            >
              <span className="text-[10px] font-medium uppercase leading-none">{day.weekdayShort.slice(0, 3)}</span>
              <span className="mt-1 font-mono text-xs font-semibold tabular-nums text-foreground">{day.dayNumber}</span>
              <span className="mt-1 flex h-1.5 items-center justify-center gap-0.5">
                {day.cards.slice(0, 3).map(card => (
                  <span
                    key={card.id}
                    aria-hidden
                    className="size-1.5 rounded-full"
                    style={{ backgroundColor: simpleStageMeta(card.stage).color }}
                  />
                ))}
              </span>
            </a>
          ))}
        </div>

        <div className="space-y-3">
          {weekDays.map(day => (
            <section
              key={day.date}
              id={`semana-dia-${day.date}`}
              data-testid={`calendar-week-day-${day.date}`}
              className={cn(
                'min-w-0 rounded-xl border p-3',
                day.isToday ? 'border-primary/40 bg-primary/[0.04]' : 'border-border/70 bg-background/35',
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <h3 className="truncate text-sm font-semibold text-foreground">{day.weekdayLong}</h3>
                  {day.isToday ? (
                    <span className="rounded-full bg-primary/20 px-2 py-0.5 text-[10px] font-semibold text-primary">Hoje</span>
                  ) : null}
                </div>
                {canEdit ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`Novo post em ${displayDate(day.date)}`}
                    className="min-h-11 rounded-full px-2.5 text-xs text-muted-foreground"
                    onClick={() => onCreateOnDate(day.date)}
                  >
                    <Plus className="size-3.5" aria-hidden />
                    Post
                  </Button>
                ) : null}
              </div>
              {day.cards.length > 0 ? (
                <div className="mt-2 space-y-2">
                  {day.cards.map(card => (
                    <MobilePostCard
                      key={card.id}
                      card={card}
                      canEdit={canEdit}
                      onOpen={onOpen}
                      onMoveDate={onMoveDate}
                      busy={busyCardId === card.id}
                    />
                  ))}
                </div>
              ) : (
                <p className="mt-1.5 text-xs text-muted-foreground">Sem post neste dia.</p>
              )}
            </section>
          ))}
        </div>
      </Card>

      {/* Posts sem data marcada (arrastáveis no desktop, seletor de dia no celular) */}
      {month.unscheduled.length > 0 ? (
        <Card className="min-w-0 p-4" data-testid="calendar-unscheduled">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="praxis-card-title text-sm font-semibold text-foreground">
              Sem data marcada ({month.unscheduled.length})
            </h3>
            <span className="text-xs text-muted-foreground">
              Arraste para um dia no calendário ou escolha a data no post.
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {month.unscheduled.map(card => {
              const meta = simpleStageMeta(card.stage);
              const picking = unscheduledPickerId === card.id;
              return (
                <div
                  key={card.id}
                  draggable={canEdit && busyCardId !== card.id}
                  onDragStart={e => handleDragStart(e, card)}
                  onDragEnd={handleDragEnd}
                  style={{ borderLeftColor: meta.color }}
                  className={cn(
                    'min-w-0 rounded-xl border border-border/80 border-l-[3px] bg-background/50 p-3',
                    canEdit && 'md:cursor-grab md:active:cursor-grabbing',
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onOpen(card.id)}
                      aria-label={card.title}
                      className="min-h-11 min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: meta.color }} />
                        <span>{meta.label}</span>
                        <span>·</span>
                        <span>{FORMATS[card.format]}</span>
                      </span>
                      <span className="mt-1 block break-words text-sm font-medium text-foreground">{card.title}</span>
                    </button>
                    {canEdit ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="min-h-11 shrink-0 rounded-full px-3 text-xs"
                        onClick={() => setUnscheduledPickerId(picking ? null : card.id)}
                      >
                        Escolher dia
                      </Button>
                    ) : null}
                  </div>
                  {picking && canEdit ? (
                    <DayDatePicker
                      card={card}
                      onMoveDate={onMoveDate}
                      busy={busyCardId === card.id}
                      onClose={() => setUnscheduledPickerId(null)}
                    />
                  ) : null}
                </div>
              );
            })}
          </div>
        </Card>
      ) : null}
    </div>
  );
}
