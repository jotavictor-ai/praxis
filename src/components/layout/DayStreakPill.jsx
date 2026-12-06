import React, { useEffect, useRef, useState } from 'react';
import { Check, Flame, X } from 'lucide-react';
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { motionScale } from '@/lib/motion';

const daysLabel = n => n === 1 ? '1 dia' : `${n} dias`;

export default function DayStreakPill({ query, className }) {
  const { data, isError, refetch } = query;
  const current = data?.current;
  const previousCurrent = useRef(null);
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => {
    if (current == null) return;
    if (previousCurrent.current != null && current > previousCurrent.current) {
      setConfirmed(true);
      const timer = setTimeout(() => setConfirmed(false), motionScale.feedback * 1000);
      previousCurrent.current = current;
      return () => clearTimeout(timer);
    }
    previousCurrent.current = current;
  }, [current]);
  const active = data?.milestones.filter(n => n <= current).at(-1);
  const todayLabel = data?.today_closed ? 'Hoje já está fechado.' : data?.today_left ? 'Hoje ainda está em aberto.' : 'Hoje não tem itens previstos.';

  return (
    <Sheet>
      <SheetTrigger asChild>
        <button type="button" className={cn('inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-full border border-border bg-card px-3 text-sm font-semibold tabular-nums transition-[border-color,background-color,transform] hover:border-primary/40 hover:bg-card/80 active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transform-none', confirmed && 'praxis-streak-confirm', className)}
          aria-label={data ? `Sequência de ${daysLabel(current)}. Abrir marcos.` : 'Abrir marcos da sequência'} data-testid="day-streak-pill">
          <Flame className={cn('size-4', data?.today_closed ? 'text-primary' : 'text-muted-foreground')} aria-hidden />
          {current ?? '·'}
        </button>
      </SheetTrigger>
      <SheetContent side="bottom" hideClose className="mx-auto max-h-[90dvh] max-w-md overflow-y-auto rounded-t-3xl border-border bg-card px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-6 sm:bottom-auto sm:top-1/2 sm:-translate-y-1/2 sm:rounded-3xl sm:border sm:data-[state=open]:slide-in-from-bottom-0 motion-reduce:animate-none">
        <SheetHeader className="pr-10 text-left">
          <SheetTitle className="praxis-title text-2xl">Marcos da sequência</SheetTitle>
          <SheetDescription>Um dia conta quando você decide cada tarefa e hábito previsto. Um dia vazio mantém a sequência.</SheetDescription>
        </SheetHeader>
        <SheetClose asChild>
          <button className="absolute right-3 top-3 grid size-11 place-items-center rounded-full text-muted-foreground hover:bg-secondary" aria-label="Fechar marcos"><X className="size-5" /></button>
        </SheetClose>
        {data ? <>
          <div className="mt-5 flex items-end justify-between gap-4 border-b border-border pb-4">
            <div>
              <div className="flex items-baseline gap-2"><strong className="praxis-title text-4xl tabular-nums">{current}</strong><span className="text-sm">{current === 1 ? 'dia seguido' : 'dias seguidos'}</span></div>
              <p className="mt-1 text-xs text-muted-foreground">{todayLabel}</p>
            </div>
            <div className="text-right"><p className="text-xs text-muted-foreground">Recorde</p><strong className="text-sm tabular-nums">{daysLabel(data.best)}</strong></div>
          </div>
          <ol className="mt-4">
            {data.milestones.map(n => {
              const next = n === data.next_milestone;
              const distance = n - current;
              return <li key={n} aria-current={active === n ? 'step' : undefined}
                className={cn('relative flex min-h-9 items-center gap-3 rounded-lg px-3 text-sm', active === n && 'bg-primary/10 font-semibold text-primary')}>
                <span className="relative z-10 grid size-4 shrink-0 place-items-center" aria-hidden>
                  {n <= current ? <Check className="size-4 text-primary" /> : <span className={cn('size-2 rounded-full border', next ? 'border-primary bg-primary' : 'border-muted-foreground/60 bg-card')} />}
                </span>
                <span className={cn(n > current && !next && 'text-muted-foreground')}>{daysLabel(n)}</span>
                <span className="ml-auto text-xs">{active === n ? 'Marco atual' : next ? `${distance === 1 ? 'Falta' : 'Faltam'} ${daysLabel(distance)}` : n > current && n <= data.best ? 'Já alcançado' : ''}</span>
              </li>;
            })}
          </ol>
        </> : <div className="py-5 text-sm text-muted-foreground" role="status">{isError ? <>Não deu para carregar a sequência. <button type="button" className="min-h-11 underline" onClick={() => refetch()}>Tentar de novo</button></> : 'Carregando a sequência…'}</div>}
      </SheetContent>
    </Sheet>
  );
}
