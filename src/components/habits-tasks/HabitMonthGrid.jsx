import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Check, ChevronLeft, ChevronRight, Flame, Minus, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { praxisApi } from '@/api/praxisClient';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { PraxisEmptyState, StatGrid, StatTile } from '@/components/layout/PraxisPage';
import { SectionRead } from '@/components/shared/SectionRead';
import QuantLogSheet from '@/components/habits-tasks/QuantLogSheet';
import { buildSectionRead } from '@/lib/readState';
import { cleanPriorityPrefix } from '@/lib/tasks';
import { isQuantitativeHabit } from '@/lib/habits';
import { shiftDay } from '@/lib/apiShared/dayStreak';
import {
  buildMonthSummary,
  flattenGridHabits,
  habitCellState,
  monthKeyOf,
  monthRange,
  shiftMonth,
  splitMonthIntoWeeks,
  weekdayInitial,
  weekIndexContaining,
} from '@/lib/habitMonthGrid';
import { cn } from '@/lib/utils';

const WEEKDAY_HEADERS = ['S', 'T', 'Q', 'Q', 'S', 'S', 'D'];

function padWeekToMonSun(weekDays) {
  const slots = Array(7).fill(null);
  for (const date of weekDays) {
    const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
    const monIdx = (dow + 6) % 7;
    slots[monIdx] = date;
  }
  return slots;
}

function formatDayShort(dateKey) {
  if (!dateKey) return '';
  return `${dateKey.slice(8, 10)}/${dateKey.slice(5, 7)}`;
}

function stateLabel(state) {
  if (state === 'done') return 'feito';
  if (state === 'skipped') return 'não rolou';
  if (state === 'partial') return 'parcial';
  if (state === 'future') return 'dia futuro';
  return 'em aberto';
}

function HabitDot({ habit, date, today, state, busy, compact = false, onSelect }) {
  const isToday = date === today;
  const isFuture = state === 'future';
  const title = cleanPriorityPrefix(habit.title);
  const label = `${title}, ${formatDayShort(date)}${isToday ? ', hoje' : ''}, ${stateLabel(state)}`;

  return (
    <button
      type="button"
      disabled={isFuture || busy}
      aria-label={label}
      aria-current={isToday ? 'date' : undefined}
      data-testid="habit-month-dot"
      data-habit-id={habit.id}
      data-date={date}
      data-state={state}
      data-today={isToday ? 'true' : 'false'}
      data-future={isFuture ? 'true' : 'false'}
      onClick={() => !isFuture && onSelect(habit, date, state)}
      className={cn(
        'group flex items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        compact ? 'h-11 min-h-11 w-full min-w-0' : 'h-8 min-h-8 w-full min-w-0',
        isFuture ? 'cursor-not-allowed' : 'cursor-pointer touch-manipulation',
      )}
    >
      <span
        className={cn(
          'grid place-items-center rounded-full transition-[transform,background-color,border-color] duration-150 ease-out motion-reduce:transition-none',
          compact ? 'size-6' : 'size-5',
          !isFuture && 'group-active:scale-95 motion-reduce:group-active:scale-100',
          state === 'done' && 'bg-success text-background',
          state === 'skipped' && 'border border-warning/50 bg-warning/15 text-warning-foreground',
          state === 'partial' && 'border-2 border-primary bg-primary/20 text-primary',
          state === 'open' && 'border border-border/80 bg-secondary/40 group-hover:border-primary/50',
          state === 'off' && 'border border-border/45 bg-secondary/20 opacity-65 group-hover:opacity-100',
          state === 'future' && 'border border-border/35 bg-secondary/15 opacity-25',
          isToday && 'ring-2 ring-primary ring-offset-2 ring-offset-card',
        )}
      >
        {state === 'done' ? <Check className={cn(compact ? 'size-3.5' : 'size-3', 'stroke-[2.75]')} aria-hidden /> : null}
        {state === 'skipped' ? <Minus className={cn(compact ? 'size-3' : 'size-2.5', 'stroke-[2.5]')} aria-hidden /> : null}
        {state === 'partial' ? <span className="size-1.5 rounded-full bg-primary" aria-hidden /> : null}
      </span>
    </button>
  );
}

export default function HabitMonthGrid({ habits = [], today, onCreateHabit }) {
  const queryClient = useQueryClient();
  const currentMonthKey = monthKeyOf(today);
  const [monthKey, setMonthKey] = useState(currentMonthKey);
  const [choiceTarget, setChoiceTarget] = useState(null);
  const [quantTarget, setQuantTarget] = useState(null);
  const weekScrollRef = useRef(null);

  const range = useMemo(() => monthRange(monthKey), [monthKey]);
  const weeks = useMemo(() => splitMonthIntoWeeks(range.days), [range.days]);
  const paddedWeeks = useMemo(() => weeks.map(padWeekToMonSun), [weeks]);
  const todayWeekIdx = useMemo(() => weekIndexContaining(weeks, today), [weeks, today]);
  const [visibleWeek, setVisibleWeek] = useState(todayWeekIdx);
  const visibleWeekRef = useRef(todayWeekIdx);
  // Celular: ao passar da primeira/última semana, o mês muda e a grade abre na ponta certa.
  const pendingWeekRef = useRef(null);

  const sevenDaysAgo = useMemo(() => shiftDay(today, -7), [today]);
  const queryFrom = range.from < sevenDaysAgo ? range.from : sevenDaysAgo;
  const queryTo = range.to > today ? range.to : today;

  const logsQuery = useQuery({
    queryKey: ['habitLogs', 'month', monthKey, queryFrom, queryTo],
    queryFn: () => praxisApi.habitLogs.list({ from: queryFrom, to: queryTo }),
    staleTime: 30_000,
  });
  const logsRead = buildSectionRead([logsQuery]);
  const monthLogs = useMemo(() => logsQuery.data || [], [logsQuery.data]);

  const rows = useMemo(() => flattenGridHabits(habits), [habits]);
  const logLookup = useMemo(() => {
    const map = new Map();
    for (const log of monthLogs) {
      map.set(`${log.habit_id}|${log.date}`, log);
    }
    return map;
  }, [monthLogs]);

  const summary = useMemo(
    () => buildMonthSummary({ habits, habitLogs: monthLogs, today, attentionLimit: 3 }),
    [habits, monthLogs, today],
  );

  const gridMounted = logsRead.status !== 'loading' && logsRead.status !== 'error' && rows.length > 0;

  // Rola instantaneamente para a semana de hoje ao abrir, terminar leitura ou trocar de mês no celular,
  // e preserva a semana ativa caso a viewport mude de altura/largura (rotação, teclado ou captura fullPage).
  useLayoutEffect(() => {
    if (!gridMounted) return undefined;
    const el = weekScrollRef.current;
    if (!el) return undefined;
    const pending = pendingWeekRef.current;
    pendingWeekRef.current = null;
    const targetIdx = pending === 'last' ? Math.max(0, weeks.length - 1)
      : pending === 'first' ? 0
        : monthKey === currentMonthKey ? todayWeekIdx : 0;
    visibleWeekRef.current = targetIdx;
    let ignoringScroll = false;

    const snapTo = (idx) => {
      if (!el.clientWidth) return;
      const targetLeft = idx * el.clientWidth;
      ignoringScroll = true;
      if (typeof el.scrollTo === 'function') {
        el.scrollTo({ left: targetLeft, behavior: 'instant' });
      } else {
        el.scrollLeft = targetLeft;
      }
      visibleWeekRef.current = idx;
      setVisibleWeek(idx);
      window.requestAnimationFrame(() => {
        ignoringScroll = false;
      });
    };

    snapTo(targetIdx);
    const raf = window.requestAnimationFrame(() => snapTo(targetIdx));

    const onScroll = () => {
      if (ignoringScroll || !el.clientWidth) return;
      const idx = Math.max(0, Math.min(weeks.length - 1, Math.round(el.scrollLeft / el.clientWidth)));
      visibleWeekRef.current = idx;
      setVisibleWeek(idx);
    };
    const onResize = () => snapTo(visibleWeekRef.current);

    let lastWidth = el.clientWidth;
    const observer = typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => {
        if (el.clientWidth && el.clientWidth !== lastWidth) {
          lastWidth = el.clientWidth;
          snapTo(visibleWeekRef.current);
        }
      })
      : null;
    observer?.observe(el);
    el.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });
    return () => {
      window.cancelAnimationFrame(raf);
      observer?.disconnect();
      el.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
    };
  }, [gridMounted, monthKey, currentMonthKey, todayWeekIdx, weeks.length]);

  const invalidateAfterWrite = () => {
    queryClient.invalidateQueries({ queryKey: ['habitLogs'] });
    queryClient.invalidateQueries({ queryKey: ['habits'] });
    queryClient.invalidateQueries({ queryKey: ['dayStreak'] });
    queryClient.invalidateQueries({ queryKey: ['yearMap'] });
    queryClient.invalidateQueries({ queryKey: ['todaySummary'] });
    queryClient.invalidateQueries({ queryKey: ['dashboardWeek'] });
  };

  const writeLogMutation = useMutation({
    mutationFn: async ({ habitId, date, action, value }) => {
      const existing = logLookup.get(`${habitId}|${date}`);
      if (action === 'undo') {
        if (existing?.id) return praxisApi.habitLogs.delete(existing.id);
        return null;
      }
      if (action === 'skip') {
        return praxisApi.habitLogs.create({
          habit_id: habitId,
          date,
          outcome: 'skipped',
          completed: 0,
        });
      }
      return praxisApi.habitLogs.create({
        habit_id: habitId,
        date,
        outcome: 'done',
        completed: 1,
        ...(value !== undefined ? { value } : {}),
      });
    },
    onSuccess: (_data, vars) => {
      invalidateAfterWrite();
      if (vars.action === 'skip') toast('Registrado como "Não rolou".');
      if (vars.action === 'undo') toast('Registro desfeito.');
    },
    onError: () => {
      toast.error('Não deu para atualizar o hábito. Tente de novo.');
    },
  });

  const handleDotSelect = (habit, date, state) => {
    if (date > today) return;
    if (isQuantitativeHabit(habit)) {
      const existing = logLookup.get(`${habit.id}|${date}`);
      setQuantTarget({ habit, date, currentValue: existing?.value });
      return;
    }
    if (state === 'open' || state === 'off') {
      writeLogMutation.mutate({ habitId: habit.id, date, action: 'done' });
      return;
    }
    setChoiceTarget({ habit, date, state });
  };

  const scrollToWeek = (nextIdx) => {
    const el = weekScrollRef.current;
    if (!el || !el.clientWidth) return;
    const clamped = Math.max(0, Math.min(weeks.length - 1, nextIdx));
    visibleWeekRef.current = clamped;
    el.scrollTo({ left: clamped * el.clientWidth, behavior: 'smooth' });
    setVisibleWeek(clamped);
  };

  const nextMonthKey = shiftMonth(monthKey, 1);
  const canGoNextMonth = nextMonthKey <= currentMonthKey;

  return (
    <div className="min-w-0 space-y-4" data-testid="habit-month-view">
      {/* Resumo no topo: hoje (x/y), semana (%) e hábitos em atenção */}
      <div className="space-y-3" data-testid="habit-month-summary">
        <StatGrid className="mt-0 grid-cols-2 sm:grid-cols-2">
          <StatTile
            label="Hoje"
            value={summary.todayDue > 0 ? `${summary.todayDone}/${summary.todayDue}` : 'Sem previsão'}
            period={formatDayShort(today)}
            tone="gold"
            valueClassName="tabular-nums"
          />
          <StatTile
            label="Semana"
            value={summary.weekPct !== null ? `${summary.weekPct}%` : 'Sem previsão'}
            period={summary.weekDue > 0 ? `${summary.weekDone} de ${summary.weekDue} feitos` : 'Sem hábitos na semana'}
            tone="success"
            valueClassName="tabular-nums"
          />
        </StatGrid>

        <Card className="praxis-panel" data-testid="habit-month-attention">
          <CardContent className="p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="praxis-kicker-row text-warning-foreground">
                <AlertCircle className="h-3.5 w-3.5" aria-hidden />
                <span>Hábitos em atenção</span>
              </p>
              <span className="text-xs text-muted-foreground">Últimos 7 dias</span>
            </div>
            {summary.attention.length > 0 ? (
              <ul className="mt-2.5 divide-y divide-border/60">
                {summary.attention.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2 first:pt-0 last:pb-0">
                    <span className="min-w-0 text-sm font-medium text-foreground">
                      {cleanPriorityPrefix(item.title)}
                    </span>
                    <span className="text-xs text-muted-foreground">{item.reason}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-muted-foreground">
                {rows.length > 0
                  ? 'Nenhum hábito em atenção nos últimos 7 dias.'
                  : 'Crie seus hábitos para acompanhar quais precisam de mais atenção.'}
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Grade do mês */}
      <SectionRead read={logsRead} what="os registros do mês">
        {rows.length === 0 ? (
          <PraxisEmptyState
            icon={Flame}
            title="Nenhum hábito para acompanhar no mês"
            description="Crie seu primeiro hábito para marcar cada dia na grade."
            action={onCreateHabit ? (
              <Button type="button" shape="pill" className="min-h-11 rounded-full" onClick={onCreateHabit}>
                <Plus className="mr-1.5 h-4 w-4" aria-hidden /> Novo hábito
              </Button>
            ) : null}
          />
        ) : (
          <Card className="praxis-panel overflow-hidden" data-testid="habit-month-grid">
            <CardContent className="p-3 sm:p-5">
              {/* Cabeçalho do mês + navegação */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border/70">
                <div className="min-w-0">
                  <h2 className="praxis-title text-lg font-semibold leading-snug">{range.label}</h2>
                  <p className="text-xs text-muted-foreground">
                    1 toque marca feito. Toque de novo para desfazer ou registrar Não rolou.
                  </p>
                </div>
                <div className="hidden items-center gap-1 lg:flex">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="praxis-touch-target rounded-full"
                    aria-label="Mês anterior"
                    onClick={() => setMonthKey((k) => shiftMonth(k, -1))}
                  >
                    <ChevronLeft className="h-4 w-4" aria-hidden />
                  </Button>
                  {monthKey !== currentMonthKey ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="praxis-touch-target rounded-full px-3 text-xs"
                      onClick={() => setMonthKey(currentMonthKey)}
                    >
                      Este mês
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="praxis-touch-target rounded-full"
                    aria-label="Próximo mês"
                    disabled={!canGoNextMonth}
                    onClick={() => setMonthKey((k) => shiftMonth(k, 1))}
                  >
                    <ChevronRight className="h-4 w-4" aria-hidden />
                  </Button>
                </div>
              </div>

              {/* Versão Desktop (lg+): mês completo em uma grade alinhada, sem rolagem */}
              <div className="mt-3 hidden lg:block">
                <div className="flex items-center gap-2 pb-2">
                  <div className="w-44 shrink-0 text-xs font-medium text-muted-foreground">Hábito</div>
                  <div
                    className="grid min-w-0 flex-1 gap-0.5"
                    style={{ gridTemplateColumns: `repeat(${range.days.length}, minmax(0, 1fr))` }}
                  >
                    {range.days.map((date) => {
                      const isToday = date === today;
                      const isFuture = date > today;
                      return (
                        <div
                          key={date}
                          className={cn(
                            'flex flex-col items-center text-[10px] leading-tight tabular-nums',
                            isToday ? 'font-bold text-primary' : isFuture ? 'text-muted-foreground/40' : 'text-muted-foreground',
                          )}
                        >
                          <span aria-hidden>{weekdayInitial(date)}</span>
                          <span>{Number(date.slice(8, 10))}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="divide-y divide-border/50">
                  {rows.map((habit) => {
                    const title = cleanPriorityPrefix(habit.title);
                    return (
                      <div key={habit.id} className="flex items-center gap-2 py-1.5" data-testid="habit-month-row">
                        <div className="w-44 min-w-0 shrink-0 pr-1">
                          <p className="truncate text-sm font-medium text-foreground" title={title}>
                            {title}
                          </p>
                          {habit.parent_title ? (
                            <p className="truncate text-[11px] text-muted-foreground">{habit.parent_title}</p>
                          ) : null}
                        </div>
                        <div
                          className="grid min-w-0 flex-1 gap-0.5"
                          style={{ gridTemplateColumns: `repeat(${range.days.length}, minmax(0, 1fr))` }}
                        >
                          {range.days.map((date) => {
                            const log = logLookup.get(`${habit.id}|${date}`);
                            const state = habitCellState({ habit, log, date, today });
                            return (
                              <HabitDot
                                key={date}
                                habit={habit}
                                date={date}
                                today={today}
                                state={state}
                                busy={writeLogMutation.isPending}
                                onSelect={handleDotSelect}
                              />
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Versão Celular / Tablet (< lg): rola por semana sem barra visível e abre com hoje à vista */}
              <div className="mt-3 lg:hidden">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-xs font-medium tabular-nums text-muted-foreground">
                    Semana {visibleWeek + 1} de {weeks.length}
                  </span>
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="praxis-touch-target h-11 w-11 rounded-full"
                      aria-label="Semana anterior"
                      onClick={() => {
                        if (visibleWeek > 0) return scrollToWeek(visibleWeek - 1);
                        pendingWeekRef.current = 'last';
                        setMonthKey((k) => shiftMonth(k, -1));
                        return undefined;
                      }}
                    >
                      <ChevronLeft className="h-4 w-4" aria-hidden />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="praxis-touch-target h-11 w-11 rounded-full"
                      aria-label="Próxima semana"
                      disabled={visibleWeek >= weeks.length - 1 && !canGoNextMonth}
                      onClick={() => {
                        if (visibleWeek < weeks.length - 1) return scrollToWeek(visibleWeek + 1);
                        pendingWeekRef.current = 'first';
                        setMonthKey((k) => shiftMonth(k, 1));
                        return undefined;
                      }}
                    >
                      <ChevronRight className="h-4 w-4" aria-hidden />
                    </Button>
                  </div>
                </div>

                <div
                  ref={weekScrollRef}
                  data-testid="habit-month-week-scroller"
                  className="praxis-hide-scrollbar relative flex w-full snap-x snap-mandatory overflow-x-auto overscroll-x-contain scroll-auto"
                >
                  {paddedWeeks.map((slots, weekIdx) => (
                    <div
                      key={weekIdx}
                      data-testid="habit-month-week-slide"
                      data-week-index={weekIdx}
                      className="w-full min-w-full shrink-0 snap-start"
                    >
                      <div className="grid grid-cols-7 gap-0.5 border-b border-border/50 pb-2">
                        {slots.map((date, colIdx) => {
                          if (!date) {
                            return (
                              <div key={`empty-${colIdx}`} className="flex flex-col items-center text-[11px] text-muted-foreground/25">
                                <span>{WEEKDAY_HEADERS[colIdx]}</span>
                                <span>·</span>
                              </div>
                            );
                          }
                          const isToday = date === today;
                          const isFuture = date > today;
                          return (
                            <div
                              key={date}
                              className={cn(
                                'flex flex-col items-center text-[11px] leading-tight tabular-nums',
                                isToday ? 'font-bold text-primary' : isFuture ? 'text-muted-foreground/40' : 'text-muted-foreground',
                              )}
                            >
                              <span>{WEEKDAY_HEADERS[colIdx]}</span>
                              <span>{Number(date.slice(8, 10))}</span>
                            </div>
                          );
                        })}
                      </div>

                      <div className="divide-y divide-border/50">
                        {rows.map((habit) => {
                          const title = cleanPriorityPrefix(habit.title);
                          return (
                            <div key={habit.id} className="py-2">
                              <div className="mb-1 flex items-baseline justify-between gap-2 px-0.5">
                                <p className="min-w-0 break-words text-sm font-medium text-foreground">
                                  {title}
                                </p>
                                {habit.parent_title ? (
                                  <span className="shrink-0 text-[11px] text-muted-foreground">{habit.parent_title}</span>
                                ) : null}
                              </div>
                              <div className="grid grid-cols-7 gap-0.5">
                                {slots.map((date, colIdx) => {
                                  if (!date) return <span key={`pad-${colIdx}`} className="h-11" aria-hidden />;
                                  const log = logLookup.get(`${habit.id}|${date}`);
                                  const state = habitCellState({ habit, log, date, today });
                                  return (
                                    <HabitDot
                                      key={date}
                                      habit={habit}
                                      date={date}
                                      today={today}
                                      state={state}
                                      busy={writeLogMutation.isPending}
                                      compact
                                      onSelect={handleDotSelect}
                                    />
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Legenda compacta */}
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-border/60 pt-3 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-3 rounded-full bg-success" aria-hidden /> Feito
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-3 rounded-full border border-warning/50 bg-warning/15" aria-hidden /> Não rolou
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-3 rounded-full border border-border/80 ring-2 ring-primary ring-offset-1 ring-offset-card" aria-hidden /> Hoje
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-3 rounded-full border border-border/70 bg-secondary/25 opacity-60" aria-hidden /> Futuro
                </span>
              </div>
            </CardContent>
          </Card>
        )}
      </SectionRead>

      {/* Escolha no segundo toque: Desfazer ou Não rolou (ou Marcar feito) */}
      <Dialog open={Boolean(choiceTarget)} onOpenChange={(open) => { if (!open) setChoiceTarget(null); }}>
        <DialogContent data-testid="habit-dot-choice" className="w-[calc(100%-2rem)] rounded-2xl p-5 sm:max-w-sm sm:rounded-2xl">
          <DialogHeader className="text-left">
            <DialogTitle className="pr-5 text-base font-semibold leading-snug">
              {choiceTarget ? `${cleanPriorityPrefix(choiceTarget.habit.title)} · ${formatDayShort(choiceTarget.date)}` : ''}
            </DialogTitle>
            <DialogDescription className="text-sm text-muted-foreground">
              {choiceTarget?.state === 'done'
                ? 'Este dia está marcado como feito. O que você prefere fazer?'
                : 'Este dia está marcado como Não rolou. O que você prefere fazer?'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-col gap-2 sm:flex-col sm:space-x-0">
            {choiceTarget?.state === 'done' ? (
              <Button
                type="button"
                variant="subtle"
                shape="pill"
                className="min-h-11 w-full rounded-full"
                disabled={writeLogMutation.isPending}
                onClick={() => {
                  const target = choiceTarget;
                  setChoiceTarget(null);
                  writeLogMutation.mutate({ habitId: target.habit.id, date: target.date, action: 'skip' });
                }}
              >
                Não rolou
              </Button>
            ) : (
              <Button
                type="button"
                shape="pill"
                className="min-h-11 w-full rounded-full"
                disabled={writeLogMutation.isPending}
                onClick={() => {
                  const target = choiceTarget;
                  setChoiceTarget(null);
                  writeLogMutation.mutate({ habitId: target.habit.id, date: target.date, action: 'done' });
                }}
              >
                Marcar como feito
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              shape="pill"
              className="min-h-11 w-full rounded-full"
              disabled={writeLogMutation.isPending}
              onClick={() => {
                const target = choiceTarget;
                setChoiceTarget(null);
                writeLogMutation.mutate({ habitId: target.habit.id, date: target.date, action: 'undo' });
              }}
            >
              Desfazer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Hábito quantitativo abre o registro de quantidade já existente */}
      <QuantLogSheet
        open={Boolean(quantTarget)}
        onOpenChange={(open) => { if (!open) setQuantTarget(null); }}
        habit={quantTarget?.habit}
        currentValue={quantTarget?.currentValue}
        busy={writeLogMutation.isPending}
        onConfirm={(value) => {
          if (!quantTarget) return;
          const { habit, date } = quantTarget;
          setQuantTarget(null);
          writeLogMutation.mutate({ habitId: habit.id, date, action: 'done', value });
        }}
      />
    </div>
  );
}
