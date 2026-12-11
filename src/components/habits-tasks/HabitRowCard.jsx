import React from 'react';
import { CheckCircle2, Circle, Clock, Flame, Minus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { cleanPriorityPrefix } from '@/lib/tasks';
import {
  SKIP_REASON_LABELS,
  formatFrequencyLabel,
  formatHabitProgress,
  formatPreferredTime,
  formatQuickIncrementAriaLabel,
  formatQuickIncrementButtonLabel,
  isHabitDueOnDate,
  isQuantitativeHabit,
  isQuickIncrementHabit,
} from '@/lib/habits';
import { AreaRuler, TaskAreaChip } from '@/components/habits-tasks/TaskCardParts';

/**
 * Linha de hábito simples: a mesma na aba Hábitos e no Hoje.
 * Diferencia check binário, quantitativo com meta/barra, horário preferido e estados
 * (feito, parcial, não rolou e sem registro) usando tokens semânticos.
 */
export default function HabitRowCard({
  habit,
  today,
  todayLog,
  outcome,
  rowRef,
  toggleBusy = false,
  skipBusy = false,
  saving = false,
  onToggle,
  onUndo,
  onQuickIncrement,
  onSkip,
  onNomear,
  onAdjustQuantity,
  menu,
}) {
  const done = outcome === 'done';
  const skipped = outcome === 'skipped';
  const dueToday = isHabitDueOnDate(habit, today);
  const canCheckIn = habit.tracking_mode !== 'since' && habit.status === 'active' && dueToday;
  const quant = isQuantitativeHabit(habit);
  const quick = isQuickIncrementHabit(habit);
  const title = cleanPriorityPrefix(habit.title);
  const timeLabel = formatPreferredTime(habit.preferred_time);
  const targetVal = Number(habit.target_value) || 0;
  const loggedVal = todayLog?.value != null ? Number(todayLog.value) : null;
  const hasLoggedVal = loggedVal !== null && Number.isFinite(loggedVal) && loggedVal > 0;
  const isPartial = Boolean(quant && !done && !skipped && hasLoggedVal && targetVal > 0 && loggedVal < targetVal);
  const quantRatio = targetVal > 0 && hasLoggedVal ? Math.min(1, Math.max(0, loggedVal / targetVal)) : 0;

  const showQuickIncrement = canCheckIn && !done && !skipped && quick;
  const showSkip = canCheckIn && outcome !== 'skipped' && !quick;
  const showSkippedActions = canCheckIn && outcome === 'skipped';
  const hasActions = showQuickIncrement || showSkip || showSkippedActions;

  // No celular as ações entram na linha dos chips (sem uma linha só para o botão).
  const actions = (
    <>
      {showQuickIncrement ? (
        <Button
          type="button"
          size="sm"
          className="praxis-touch-target min-h-[44px] min-w-[72px] rounded-full border border-success/30 bg-success/15 px-4 font-bold text-success-foreground transition-transform hover:bg-success/25 active:scale-[0.96] touch-manipulation motion-reduce:transition-none"
          disabled={saving}
          onClick={(e) => {
            e.stopPropagation();
            onQuickIncrement?.(e);
          }}
          aria-label={formatQuickIncrementAriaLabel(habit)}
        >
          {saving ? <span className="animate-pulse">…</span> : formatQuickIncrementButtonLabel(habit)}
        </Button>
      ) : null}
      {showSkip ? (
        <Button
          type="button"
          variant="subtle"
          size="sm"
          className="min-h-11 h-9 shrink-0 rounded-full px-3 text-xs font-medium"
          disabled={skipBusy}
          onClick={() => onSkip?.()}
        >
          Não rolou
        </Button>
      ) : null}
      {showSkippedActions ? (
        <>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-11 h-9 shrink-0 rounded-full px-3 text-xs text-muted-foreground hover:text-foreground"
            disabled={skipBusy}
            onClick={() => onNomear?.()}
          >
            Nomear
          </Button>
          <Button
            type="button"
            variant="subtle"
            size="sm"
            className="min-h-11 h-9 shrink-0 rounded-full px-3 text-xs"
            disabled={toggleBusy}
            onClick={() => onUndo?.()}
          >
            Desfazer
          </Button>
        </>
      ) : null}
    </>
  );

  return (
    <div
      ref={rowRef}
      data-done={done ? 'true' : 'false'}
      data-skipped={skipped ? 'true' : 'false'}
      className="praxis-board-card relative grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-1 rounded-xl py-0.5 pl-1.5 pr-1.5 sm:grid-cols-[auto_minmax(0,1fr)_auto_auto] sm:items-center sm:gap-x-2 sm:py-1.5"
    >
      <AreaRuler category={habit.category} done={done} />
      <div className="col-start-1 row-start-1 flex">
        {canCheckIn ? (
          <button
            type="button"
            onClick={(evt) => {
              if (skipped) {
                onUndo?.();
                return;
              }
              onToggle?.(evt);
            }}
            disabled={toggleBusy || skipBusy}
            className="praxis-touch-target flex shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
            aria-label={
              skipped
                ? `Desfazer não rolou: ${title}`
                : quick && !done
                  ? formatQuickIncrementAriaLabel(habit)
                  : `${done ? 'Desmarcar' : 'Concluir'} ${title}`
            }
          >
            {done ? (
              <CheckCircle2 className="h-5 w-5 text-success" />
            ) : skipped ? (
              <span className="flex h-5 w-5 items-center justify-center rounded-full border border-warning/40 bg-warning/12 text-warning">
                <Minus className="h-3 w-3" />
              </span>
            ) : isPartial ? (
              <span className="flex h-5 w-5 items-center justify-center rounded-full border-2 border-primary/80 bg-primary/15">
                <span className="h-2 w-2 rounded-full bg-primary" />
              </span>
            ) : (
              <Circle className="h-5 w-5" />
            )}
          </button>
        ) : (
          <span className="h-11 w-11 shrink-0" aria-hidden />
        )}
      </div>

      <div className="col-start-2 row-start-1 min-w-0 py-1 pr-1 sm:py-2">
        <p
          className={cn(
            'break-words text-[15px] font-medium leading-snug [text-wrap:pretty]',
            done
              ? 'text-muted-foreground line-through decoration-muted-foreground/50'
              : skipped
                ? 'text-muted-foreground'
                : 'text-foreground',
          )}
        >
          {title}
        </p>
        <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs leading-none text-muted-foreground sm:mt-2">
          <TaskAreaChip category={habit.category} />
          {timeLabel ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/[0.07] bg-white/[0.04] px-2 py-[3px] font-mono text-[11px] font-medium tabular-nums text-foreground/85">
              <Clock className="h-3 w-3 text-primary/80" aria-hidden />
              <span>
                <span className="sr-only">Horário: </span>
                {timeLabel}
              </span>
            </span>
          ) : null}
          <span className="shrink-0">{formatFrequencyLabel(habit)}</span>
          {habit.current_streak > 0 ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-primary/25 bg-primary/10 px-2 py-[3px] text-[11px] font-medium tabular-nums text-primary">
              <Flame className="h-3 w-3" aria-hidden />
              <span className="sr-only">Sequência: </span>
              {habit.current_streak}
              <span className="sr-only">{habit.current_streak === 1 ? ' dia' : ' dias'}</span>
            </span>
          ) : null}
          {quant ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onAdjustQuantity?.();
              }}
              className={cn(
                'inline-flex min-h-6 items-center gap-1.5 rounded-full border px-2 py-[3px] text-[11px] font-semibold tabular-nums transition-colors',
                done
                  ? 'border-success/30 bg-success/12 text-success-foreground hover:bg-success/20'
                  : isPartial
                    ? 'border-primary/35 bg-primary/12 text-primary hover:bg-primary/20'
                    : 'border-white/[0.1] bg-white/[0.04] text-secondary-foreground hover:bg-white/[0.08]',
              )}
              title="Clique para ajustar quantidade"
              aria-label={`Progresso: ${formatHabitProgress(todayLog?.value, habit.target_value, habit.unit)}. Clique para ajustar.`}
            >
              <span>{formatHabitProgress(todayLog?.value, habit.target_value, habit.unit)}</span>
              {isPartial ? <span className="font-normal text-primary/90">· parcial</span> : null}
            </button>
          ) : null}
          {skipped ? (
            <span className="font-medium text-warning-foreground">
              Não rolou
              {todayLog?.skip_reason
                ? ` · ${SKIP_REASON_LABELS[todayLog.skip_reason] || todayLog.skip_reason}`
                : ''}
            </span>
          ) : null}
          {!dueToday && habit.status === 'active' ? <span>Não previsto para hoje</span> : null}
          {hasActions ? <span className="flex basis-auto items-center gap-1.5 sm:hidden">{actions}</span> : null}
        </div>
        {quant && targetVal > 0 && !skipped ? (
          <div className="mt-2 flex items-center gap-2">
            <div
              className="h-1.5 min-w-0 max-w-[180px] flex-1 overflow-hidden rounded-full bg-white/[0.07]"
              role="progressbar"
              aria-label={`Meta de ${title}`}
              aria-valuemin={0}
              aria-valuemax={targetVal}
              aria-valuenow={hasLoggedVal ? Math.min(targetVal, loggedVal) : 0}
            >
              <div
                className={cn(
                  'h-full w-full origin-left rounded-full transition-transform duration-200 ease-out motion-reduce:transition-none',
                  done ? 'bg-success' : 'bg-primary',
                )}
                style={{ transform: `scaleX(${done ? 1 : quantRatio})` }}
              />
            </div>
            {!hasLoggedVal && !done ? (
              <span className="text-[11px] text-muted-foreground">Sem registro</span>
            ) : null}
          </div>
        ) : null}
        {skipped && todayLog?.note ? (
          <p className="mt-2 text-[11px] leading-snug text-warning-foreground/80">
            “{todayLog.note}”
          </p>
        ) : null}
      </div>

      {hasActions ? (
        <div className="col-start-3 row-start-1 hidden items-center gap-1.5 sm:flex">{actions}</div>
      ) : null}

      <div className="col-start-3 row-start-1 flex h-11 items-center sm:col-start-4">{menu}</div>
    </div>
  );
}
