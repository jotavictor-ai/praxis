import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { SectionHeader } from '@/components/layout/PraxisPage';
import { AreaRuler } from '@/components/habits-tasks/TaskCardParts';
import { Checkbox } from '@/components/ui/checkbox';
import { Progress } from '@/components/ui/progress';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ChevronDown, Clock, Flame, Minus, Pencil, Sparkles } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { fortalezaDateKey } from '@/lib/dates';
import { formatPreferredTime, isQuantitativeHabit } from '@/lib/habits';
import { useHabitDay } from '@/hooks/useHabitDay';
import QuantLogSheet from '@/components/habits-tasks/QuantLogSheet';
import { sortCompoundHabitsForDay } from '@/lib/compoundHabitOrder';
import { toast } from 'sonner';
import SkipHabitSheet from '@/components/habits-tasks/SkipHabitSheet';
import HabitForm from '@/components/habits-tasks/HabitForm';
import { motionScale } from '@/lib/motion';

function habitDayState(habit) {
  if (habit?.day_outcome === 'skipped' || habit?.skipped_today) return 'skipped';
  if (habit?.day_outcome === 'done' || habit?.completed_today) return 'done';
  return 'open';
}

function CompletionGlow() {
  return (
    <div
      className="praxis-completion-glow pointer-events-none absolute inset-0 z-10 overflow-hidden rounded-xl"
      aria-hidden
    />
  );
}

/** Contador feitos/total em chip mono — mesma peça do contador de seção. */
function CompoundCount({ completed, total, skipped, done }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      <span
        className={cn(
          'inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-white/[0.06] px-2 text-xs font-medium tabular-nums shadow-[inset_0_0_0_1px_hsl(0_0%_100%/0.06)]',
          done ? 'text-domain-wellness' : 'text-secondary-foreground',
        )}
      >
        <span className="sr-only">Feitos: </span>
        {completed}/{total}
      </span>
      {skipped > 0 ? (
        <span className="text-[11px] font-medium text-amber-200/80">{skipped} não rolou</span>
      ) : null}
    </span>
  );
}

function CompoundHabitItem({
  compound,
  onToggleHabit,
  onSkipHabit,
  onOpenSkip,
  onCompleteMinimum,
  onEditCompound,
  confirmedCompletionToken = 0,
  collapsible = true,
  listItem = false,
  defaultOpen = false,
}) {
  const [showGlow, setShowGlow] = useState(false);
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const steps = compound.children || [];
  const completedCount = steps.filter((step) => habitDayState(step) === 'done').length;
  const skippedCount = steps.filter((step) => habitDayState(step) === 'skipped').length;
  const addressedCount = completedCount + skippedCount;
  const totalCount = steps.length;
  const isClosed = totalCount > 0 && addressedCount === totalCount;
  const allDone = totalCount > 0 && completedCount === totalCount;
  const progressPercent = totalCount > 0 ? Math.round((addressedCount / totalCount) * 100) : 0;
  const nextStep = steps.find((step) => habitDayState(step) === 'open');
  const statusCopy = isClosed
    ? skippedCount > 0
      ? `Dia registrado · ${completedCount} ${completedCount === 1 ? 'feito' : 'feitos'} · ${skippedCount} não rolou`
      : 'Rotina concluída. Dia registrado.'
    : null;

  useEffect(() => {
    if (!allDone) {
      setShowGlow(false);
      return;
    }
    if (!confirmedCompletionToken) return;
    setShowGlow(true);
    const timer = setTimeout(() => setShowGlow(false), motionScale.progress * 1000);
    return () => clearTimeout(timer);
  }, [confirmedCompletionToken, allDone]);

  return (
    <div
      data-done={isClosed ? 'true' : 'false'}
      className="praxis-board-card relative rounded-xl p-3.5"
    >
      <AreaRuler category={compound.category} done={isClosed} />
      {showGlow && <CompletionGlow />}

      <div className="flex items-center gap-1.5">
        {collapsible ? (
          <button
            type="button"
            className={cn(
              'flex min-w-0 flex-1 items-center gap-2.5 text-left',
              listItem && 'min-h-11 py-0.5',
            )}
            onClick={() => setIsOpen((open) => !open)}
            aria-expanded={isOpen}
          >
            <span className={cn(listItem ? 'text-xl' : 'text-lg')}>{compound.emoji || '⚡'}</span>
            <span
              className={cn(
                'min-w-0 flex-1 break-words font-medium leading-snug [text-wrap:pretty]',
                listItem ? 'text-base font-semibold tracking-[-0.02em]' : 'text-sm',
              )}
            >
              {compound.title}
            </span>
            <CompoundCount completed={completedCount} total={totalCount} skipped={skippedCount} done={isClosed} />
            <ChevronDown
              className={cn(
                'h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 ease-out motion-reduce:transition-none',
                isOpen && 'rotate-180',
              )}
            />
          </button>
        ) : (
          <div className={cn('flex min-w-0 flex-1 items-center gap-2.5', listItem && 'min-h-11')}>
            <span className={cn(listItem ? 'text-xl' : 'text-lg')}>{compound.emoji || '⚡'}</span>
            <span
              className={cn(
                'min-w-0 flex-1 break-words font-medium leading-snug [text-wrap:pretty]',
                listItem ? 'text-base font-semibold tracking-[-0.02em]' : 'text-sm',
              )}
            >
              {compound.title}
            </span>
            <CompoundCount completed={completedCount} total={totalCount} skipped={skippedCount} done={isClosed} />
          </div>
        )}
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className={cn(
            'shrink-0 text-muted-foreground hover:text-foreground',
            listItem ? 'h-11 w-11' : 'h-8 w-8',
          )}
          aria-label={`Editar rotina ${compound.title}`}
          onClick={() => onEditCompound(compound)}
        >
          <Pencil className="h-3.5 w-3.5" />
        </Button>
      </div>

      {(!collapsible || isOpen) && (
        <div className="mt-3">
          {/* Barra e "Mínimo" na mesma linha; a frase só aparece com a rotina fechada. */}
          <div className={cn('flex items-center gap-2', listItem ? 'mb-2.5' : 'mb-2')}>
            <Progress
              value={progressPercent}
              className={cn(
                'min-w-0 flex-1',
                listItem ? 'h-2' : 'h-1.5',
                isClosed ? '[&>div]:bg-domain-wellness' : '[&>div]:bg-gold',
              )}
            />
            {!isClosed && nextStep && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className={cn(
                  'shrink-0 text-gold hover:text-gold',
                  listItem ? 'h-11 px-2.5 text-xs' : 'h-7 px-2 text-[11px]',
                )}
                onClick={() => onCompleteMinimum(nextStep)}
              >
                <Flame className="h-3 w-3" />
                Mínimo
              </Button>
            )}
          </div>
          {statusCopy ? (
            <p className={cn('text-muted-foreground', listItem ? 'mb-3 text-xs leading-snug' : 'mb-3 text-[11px]')}>
              {statusCopy}
            </p>
          ) : null}

          <ul className={cn(listItem ? 'space-y-1' : 'space-y-1.5')}>
            {steps.map((step) => {
              const state = habitDayState(step);
              const done = state === 'done';
              const skipped = state === 'skipped';
              const timeLabel = formatPreferredTime(step.preferred_time);
              const checkboxId = `compound-habit-${compound.id}-${step.id}`;
              return (
                <li
                  key={step.id}
                  className={cn(
                    'group flex items-center gap-2 rounded-lg',
                    listItem ? 'min-h-11 gap-2.5 px-2 py-0.5' : 'px-1 py-1.5',
                    skipped && 'bg-amber-500/[0.06]',
                    timeLabel && !done && !skipped && 'bg-domain-gold/[0.04]',
                  )}
                >
                  {skipped ? (
                    <span
                      className={cn(
                        'flex shrink-0 items-center justify-center rounded-full border border-amber-500/40 bg-amber-500/10 text-amber-400',
                        listItem ? 'h-5 w-5' : 'h-4 w-4',
                      )}
                      aria-hidden
                    >
                      <Minus className={listItem ? 'h-3 w-3' : 'h-2.5 w-2.5'} />
                    </span>
                  ) : (
                    <Checkbox
                      id={checkboxId}
                      checked={done}
                      onCheckedChange={() => onToggleHabit(step, done)}
                      className={cn(
                        'shrink-0',
                        listItem ? 'h-5 w-5' : 'h-4 w-4',
                        done
                          ? 'data-[state=checked]:border-domain-wellness data-[state=checked]:bg-domain-wellness data-[state=checked]:text-black'
                          : 'border-muted-foreground/40',
                      )}
                    />
                  )}
                  <label
                    htmlFor={skipped ? undefined : checkboxId}
                    className={cn(
                      'min-w-0 flex-1 select-none',
                      listItem ? 'text-sm leading-snug' : 'text-xs',
                      skipped ? 'text-muted-foreground opacity-80' : 'cursor-pointer',
                      done
                        ? 'text-muted-foreground line-through'
                        : !skipped && 'text-foreground/80 group-hover:text-foreground',
                    )}
                  >
                    <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1">
                      <span className={listItem ? 'font-medium' : undefined}>{step.title}</span>
                      {timeLabel && (
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 tabular-nums text-muted-foreground',
                            listItem ? 'text-xs' : 'text-[11px]',
                          )}
                        >
                          <Clock className="h-3 w-3 opacity-80" aria-hidden />
                          <span className="sr-only">Horário: </span>
                          {timeLabel}
                        </span>
                      )}
                      {skipped && (
                        <span className={cn('font-medium text-amber-200/80', listItem ? 'text-[11px]' : 'text-[10px]')}>
                          Não rolou
                        </span>
                      )}
                    </span>
                    {skipped && step.skip_note && (
                      <span
                        className={cn(
                          'mt-0.5 block leading-snug text-amber-100/70',
                          listItem ? 'text-[11px]' : 'text-[10px]',
                        )}
                      >
                        “{step.skip_note}”
                      </span>
                    )}
                  </label>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className={cn(
                      'shrink-0 text-muted-foreground hover:text-foreground',
                      listItem ? 'h-11 w-11' : 'h-7 w-7',
                    )}
                    aria-label={`Editar rotina e passo ${step.title}`}
                    onClick={() => onEditCompound(compound)}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  {skipped ? (
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className={cn(
                          'shrink-0 text-muted-foreground hover:text-foreground',
                          listItem ? 'h-11 px-2.5 text-xs' : 'h-7 px-2 text-[11px]',
                        )}
                        onClick={() => onOpenSkip(step)}
                      >
                        Nomear
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className={cn(
                          'shrink-0 rounded-full text-muted-foreground hover:text-foreground',
                          listItem ? 'h-11 px-3 text-xs' : 'h-7 px-2 text-[11px]',
                        )}
                        onClick={() => onToggleHabit(step, true)}
                      >
                        Desfazer
                      </Button>
                    </div>
                  ) : !done ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className={cn(
                        'shrink-0 rounded-full border-amber-500/30 bg-amber-500/10 text-amber-100 hover:bg-amber-500/20',
                        listItem ? 'h-11 min-w-[5.5rem] px-3 text-xs font-medium' : 'h-7 px-2 text-[11px]',
                      )}
                      onClick={() => onSkipHabit?.(step)}
                    >
                      Não rolou
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

export default function CompoundHabitsWidget({
  collapsible = true,
  compounds: compoundsProp,
  today: todayProp,
  status = 'active',
  variant = 'card',
  onEditCompound: onEditCompoundProp,
  defaultOpenFor,
}) {
  const queryClient = useQueryClient();
  const today = todayProp || fortalezaDateKey();
  const habitParams = { date: today, status };
  const compoundQueryKey = ['habits', 'compounds', habitParams];
  const [skipHabitTarget, setSkipHabitTarget] = useState(null);
  const [quantHabitTarget, setQuantHabitTarget] = useState(null);
  const [editingCompound, setEditingCompound] = useState(null);
  const [confirmedRoutine, setConfirmedRoutine] = useState({ id: null, token: 0 });

  const { data: queriedHabits = [], isLoading, isError } = useQuery({
    queryKey: compoundQueryKey,
    queryFn: () => praxisApi.habits.list(habitParams),
    enabled: compoundsProp === undefined,
    refetchInterval: 30000,
  });
  const compoundsRaw = compoundsProp
    ?? queriedHabits.filter((habit) => habit.kind === 'compound');
  const compounds = sortCompoundHabitsForDay(compoundsRaw);

  const markHabit = (habitId, isDone, value) => {
    const routine = !isDone && compounds.find(compound =>
      compound.children?.some(step => step.id === habitId)
      && compound.children.every(step => step.id === habitId || habitDayState(step) === 'done'));
    toggleHabitMutation.mutate({ habitId, isDone, ...(value === undefined ? {} : { value }) }, {
      onSuccess: () => {
        if (!routine || queryClient.isMutating({ mutationKey: ['habitDay'] }) > 1) return;
        setConfirmedRoutine(prev => ({ id: routine.id, token: prev.token + 1 }));
      },
    });
  };

  const { toggleHabit: toggleHabitMutation, skipHabit: skipHabitMutation } = useHabitDay({
    today,
    onSkipSuccess: () => {
      toast('Não rolou — registrado.');
      setSkipHabitTarget(null);
    },
  });

  const updateCompoundMutation = useMutation({
    mutationFn: ({ id, data }) => praxisApi.habits.update(id, data),
    onSuccess: () => {
      toast('Rotina atualizada.');
      setEditingCompound(null);
      queryClient.invalidateQueries({ queryKey: ['habits'] });
      queryClient.invalidateQueries({ queryKey: ['allHabits'] });
    },
    onError: () => toast.error('Não deu pra salvar a rotina.'),
  });

  const openCompoundEditor = (compound) => {
    if (onEditCompoundProp) onEditCompoundProp(compound);
    else setEditingCompound(compound);
  };

  const content = (
    <>
      {isLoading && (
        <div className="space-y-3">
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-24 w-full rounded-xl" />
        </div>
      )}
      {isError && <p className="py-4 text-center text-sm text-destructive">Erro ao carregar as rotinas</p>}
      {!isLoading && !isError && compounds.length === 0 && variant === 'card' && (
        <div className="flex flex-col items-center gap-2 py-6">
          <Sparkles className="h-8 w-8 text-muted-foreground/50" />
          <p className="text-sm text-muted-foreground">Nenhuma rotina ainda</p>
          <p className="max-w-xs text-center text-xs text-muted-foreground/60">
            Agrupe passos que fazem sentido juntos no seu dia.
          </p>
        </div>
      )}
      {!isLoading && !isError && compounds.length > 0 && (
        <div className={cn(variant === 'card' ? 'space-y-3' : 'space-y-2.5')}>
          {compounds.map((compound) => {
            const startsOpen = Boolean(defaultOpenFor?.(compound));
            return (
            <CompoundHabitItem
              // Virou a janela (ex.: 11h, 20h)? Recomeça no estado da hora; dentro dela, o toque manda.
              key={`${compound.id}:${startsOpen ? 'open' : 'closed'}`}
              compound={compound}
              confirmedCompletionToken={confirmedRoutine.id === compound.id ? confirmedRoutine.token : 0}
              collapsible={collapsible}
              defaultOpen={startsOpen}
              listItem={variant !== 'card'}
              onToggleHabit={(stepOrId, isDone) => {
                const step = typeof stepOrId === 'object' ? stepOrId : compound.children?.find((c) => c.id === stepOrId);
                if (step && isQuantitativeHabit(step) && !isDone) {
                  setQuantHabitTarget(step);
                  return;
                }
                const habitId = typeof stepOrId === 'object' ? stepOrId.id : stepOrId;
                markHabit(habitId, isDone);
              }}
              onSkipHabit={(stepOrId) => {
                const habitId = typeof stepOrId === 'object' ? stepOrId.id : stepOrId;
                skipHabitMutation.mutate({ habitId });
              }}
              onOpenSkip={setSkipHabitTarget}
              onEditCompound={openCompoundEditor}
              onCompleteMinimum={(stepOrId) => {
                const step = typeof stepOrId === 'object' ? stepOrId : compound.children?.find((c) => c.id === stepOrId);
                if (step && isQuantitativeHabit(step)) {
                  setQuantHabitTarget(step);
                  return;
                }
                const habitId = typeof stepOrId === 'object' ? stepOrId.id : stepOrId;
                markHabit(habitId, false);
              }}
            />
            );
          })}
        </div>
      )}
    </>
  );

  return (
    <>
      {variant !== 'card' ? content : (
        <Card className="praxis-dashboard-card">
          <CardHeader className="space-y-1.5 p-5 pb-3 sm:p-5 sm:pb-3">
            <SectionHeader
              size="sm"
              as="h3"
              title="Rotinas"
              icon={Sparkles}
              iconClassName="text-domain-gold"
              count={compounds.length ? compounds.length : undefined}
            />
            <p className="text-xs text-muted-foreground">
              Faça, nomeie o que não rolou e siga pelo próximo passo.
            </p>
          </CardHeader>
          <CardContent className="px-5 pb-5 sm:px-5 sm:pb-5">{content}</CardContent>
        </Card>
      )}

      <SkipHabitSheet
        open={Boolean(skipHabitTarget)}
        onOpenChange={(open) => { if (!open) setSkipHabitTarget(null); }}
        habitTitle={skipHabitTarget?.title || 'Hábito'}
        outcome={skipHabitTarget ? habitDayState(skipHabitTarget) : 'open'}
        initialNote={skipHabitTarget?.skip_note || ''}
        busy={skipHabitMutation.isPending}
        onConfirm={({ skipReason, skipNote }) =>
          skipHabitMutation.mutate({
            habitId: skipHabitTarget.id,
            skipReason,
            skipNote,
          })
        }
        onUndo={() => {
          if (!skipHabitTarget) return;
          markHabit(skipHabitTarget.id, true);
          setSkipHabitTarget(null);
        }}
        onMarkDone={() => {
          if (!skipHabitTarget) return;
          const target = skipHabitTarget;
          setSkipHabitTarget(null);
          if (isQuantitativeHabit(target)) {
            setQuantHabitTarget(target);
            return;
          }
          markHabit(target.id, false);
        }}
      />

      <QuantLogSheet
        open={Boolean(quantHabitTarget)}
        onOpenChange={(open) => {
          if (!open) setQuantHabitTarget(null);
        }}
        habit={quantHabitTarget}
        currentValue={
          quantHabitTarget
            ? (quantHabitTarget.value_today ?? quantHabitTarget.value ?? undefined)
            : undefined
        }
        busy={toggleHabitMutation.isPending}
        onConfirm={(value) => {
          if (!quantHabitTarget) return;
          const habitId = quantHabitTarget.id;
          setQuantHabitTarget(null);
          markHabit(habitId, false, value);
        }}
      />

      {!onEditCompoundProp && (
        <Dialog
          open={Boolean(editingCompound)}
          onOpenChange={(open) => { if (!open) setEditingCompound(null); }}
        >
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>Editar rotina</DialogTitle>
            </DialogHeader>
            {editingCompound && (
              <HabitForm
                key={editingCompound.id}
                initial={editingCompound}
                onSubmit={(data) => updateCompoundMutation.mutate({ id: editingCompound.id, data })}
                onCancel={() => setEditingCompound(null)}
              />
            )}
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
