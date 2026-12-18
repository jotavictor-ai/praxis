import React, { useEffect, useRef, useState } from 'react';
import { Check, Flame, X } from 'lucide-react';
import { toast } from 'sonner';
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { motionScale } from '@/lib/motion';
import { DAY_MILESTONES } from '@/lib/apiShared/dayStreak';
import {
  createMilestoneMemory,
  milestoneCelebrationSubtitle,
  milestoneCelebrationTitle,
  nextMilestoneCopy,
  resolveMilestoneCelebration,
} from '@/lib/streakMilestones';

const daysLabel = (n) => (n === 1 ? '1 dia' : `${n} dias`);

export default function DayStreakPill({ query, className }) {
  const { data, isError, refetch } = query;
  const current = data?.current;
  const milestones = data?.milestones?.length ? data.milestones : DAY_MILESTONES;
  const previousCurrent = useRef(null);
  const [confirmed, setConfirmed] = useState(false);
  const [milestoneGlow, setMilestoneGlow] = useState(false);

  useEffect(() => {
    if (current == null) return undefined;
    const prev = previousCurrent.current;
    previousCurrent.current = current;

    let confirmTimer;
    let milestoneTimer;

    if (prev != null && current > prev) {
      setConfirmed(true);
      confirmTimer = setTimeout(() => setConfirmed(false), motionScale.feedback * 1000);
    }

    const memory = createMilestoneMemory();
    const hit = resolveMilestoneCelebration({
      current,
      previousCurrent: prev,
      todayClosed: Boolean(data?.today_closed),
      milestones,
      celebrated: memory.read(),
    });

    if (hit !== null && memory.claim(hit)) {
      setMilestoneGlow(true);
      milestoneTimer = setTimeout(() => setMilestoneGlow(false), 1800);
      toast.custom(
        () => (
          <div
            role="status"
            data-testid="streak-milestone-toast"
            className="flex w-full max-w-sm items-center gap-3 rounded-2xl border border-primary/40 bg-card px-4 py-3 text-foreground shadow-elev-3"
          >
            <span className="grid size-9 shrink-0 place-items-center rounded-full border border-primary/40 bg-primary/15 text-primary">
              <Flame className="size-4 fill-primary/30" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold leading-snug text-foreground">{milestoneCelebrationTitle(hit)}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{milestoneCelebrationSubtitle(hit)}</p>
            </div>
          </div>
        ),
        { id: `streak-milestone-${hit}`, duration: 3200 },
      );
    }

    return () => {
      if (confirmTimer) clearTimeout(confirmTimer);
      if (milestoneTimer) clearTimeout(milestoneTimer);
    };
  }, [current, data?.today_closed, milestones]);

  const active = current != null ? milestones.filter((n) => n <= current).at(-1) ?? null : null;
  const nextMilestone = data?.next_milestone ?? (current != null ? milestones.find((n) => n > current) ?? null : null);
  const daysMissing = data?.days_to_next_milestone ?? (nextMilestone != null && current != null ? nextMilestone - current : null);
  const lit = Boolean(data?.today_closed || (current != null && current > 0));
  const todayLabel = data?.today_closed
    ? 'Hoje já está fechado.'
    : data?.today_left
      ? 'Hoje ainda está em aberto.'
      : 'Hoje não tem itens previstos.';

  return (
    <Sheet>
      <SheetTrigger asChild>
        <button
          type="button"
          className={cn(
            'relative inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-full border px-3 text-sm font-semibold tabular-nums transition-[border-color,background-color,box-shadow,transform] active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transform-none',
            lit
              ? 'praxis-streak-pill--lit border-primary/35 bg-primary/[0.08] text-foreground hover:border-primary/55 hover:bg-primary/[0.12]'
              : 'border-border bg-card text-foreground hover:border-primary/40 hover:bg-card/80',
            confirmed && 'praxis-streak-confirm',
            className,
          )}
          aria-label={data ? `Sequência de ${daysLabel(current)}. Abrir marcos.` : 'Abrir marcos da sequência'}
          data-testid="day-streak-pill"
          data-lit={lit ? 'true' : 'false'}
        >
          {milestoneGlow ? (
            <span
              aria-hidden
              data-testid="streak-milestone-halo"
              className="praxis-streak-milestone pointer-events-none absolute inset-0 rounded-full"
            />
          ) : null}
          <Flame
            className={cn(
              'size-4 transition-colors duration-200',
              lit ? 'text-primary fill-primary/25' : 'text-muted-foreground',
            )}
            aria-hidden
          />
          {current ?? '·'}
        </button>
      </SheetTrigger>
      <SheetContent
        side="bottom"
        hideClose
        data-testid="streak-milestone-sheet"
        className="praxis-hide-scrollbar mx-auto max-h-[90dvh] max-w-md overflow-y-auto rounded-t-3xl border-border bg-card px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-6 sm:bottom-auto sm:top-1/2 sm:-translate-y-1/2 sm:rounded-3xl sm:border sm:data-[state=open]:slide-in-from-bottom-0 motion-reduce:animate-none"
      >
        <SheetHeader className="pr-10 text-left">
          <SheetTitle className="praxis-title text-2xl">Marcos da sequência</SheetTitle>
          <SheetDescription>
            Um dia conta quando você decide cada hábito e tarefa previsto. Marcar Não rolou também mantém a sequência.
          </SheetDescription>
        </SheetHeader>
        <SheetClose asChild>
          <button
            type="button"
            className="absolute right-3 top-3 grid size-11 place-items-center rounded-full text-muted-foreground hover:bg-secondary"
            aria-label="Fechar marcos"
          >
            <X className="size-5" aria-hidden />
          </button>
        </SheetClose>
        {data ? (
          <>
            <div className="mt-5 flex items-end justify-between gap-4 border-b border-border pb-4">
              <div>
                <div className="flex items-baseline gap-2">
                  <strong className="praxis-title text-4xl tabular-nums">{current}</strong>
                  <span className="text-sm">{current === 1 ? 'dia seguido' : 'dias seguidos'}</span>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{todayLabel}</p>
                {nextMilestone != null && daysMissing != null ? (
                  <p className="mt-1.5 text-xs font-medium text-primary" data-testid="streak-next-summary">
                    {nextMilestoneCopy(daysMissing)} para o marco de {daysLabel(nextMilestone)}
                  </p>
                ) : null}
              </div>
              <div className="text-right">
                <p className="text-xs text-muted-foreground">Recorde</p>
                <strong className="text-sm tabular-nums">{daysLabel(data.best ?? current)}</strong>
              </div>
            </div>
            <ol className="relative mt-4 space-y-1" data-testid="streak-milestone-track">
              {milestones.map((n, index) => {
                const reached = n <= current;
                const isCurrent = active === n;
                const isNext = n === nextMilestone;
                const distance = n - current;
                const isLast = index === milestones.length - 1;
                return (
                  <li
                    key={n}
                    aria-current={isCurrent ? 'step' : undefined}
                    data-milestone={n}
                    data-milestone-state={isCurrent ? 'current' : reached ? 'reached' : isNext ? 'next' : 'future'}
                    className={cn(
                      'relative flex min-h-10 items-center gap-3 rounded-xl px-3 text-sm transition-colors',
                      isCurrent && 'bg-primary/15 font-semibold text-primary ring-1 ring-inset ring-primary/40',
                      !isCurrent && isNext && 'bg-secondary/45 text-foreground',
                    )}
                  >
                    {!isLast ? (
                      <span
                        aria-hidden
                        className={cn(
                          'pointer-events-none absolute left-[1.1875rem] top-7 h-5 w-px',
                          reached ? 'bg-primary/50' : 'bg-border/80',
                        )}
                      />
                    ) : null}
                    <span className="relative z-10 grid size-4 shrink-0 place-items-center" aria-hidden>
                      {reached ? (
                        <span className={cn('grid size-4 place-items-center rounded-full', isCurrent ? 'bg-primary text-background' : 'bg-primary/20 text-primary')}>
                          <Check className="size-3 stroke-[2.75]" />
                        </span>
                      ) : (
                        <span className={cn('size-2.5 rounded-full border', isNext ? 'border-primary bg-primary' : 'border-muted-foreground/60 bg-card')} />
                      )}
                    </span>
                    <span className={cn(!reached && !isNext && 'text-muted-foreground')}>{daysLabel(n)}</span>
                    <span className={cn('ml-auto text-xs tabular-nums', isCurrent ? 'text-primary' : isNext ? 'font-medium text-foreground' : 'text-muted-foreground')}>
                      {isCurrent
                        ? 'Marco atual'
                        : isNext
                          ? nextMilestoneCopy(distance)
                          : n > current && n <= (data.best ?? 0)
                            ? 'Já alcançado'
                            : ''}
                    </span>
                  </li>
                );
              })}
            </ol>
          </>
        ) : (
          <div className="py-5 text-sm text-muted-foreground" role="status">
            {isError ? (
              <>
                Não deu para carregar a sequência.{' '}
                <button type="button" className="min-h-11 underline" onClick={() => refetch()}>
                  Tentar novamente
                </button>
              </>
            ) : (
              'Carregando a sequência…'
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
