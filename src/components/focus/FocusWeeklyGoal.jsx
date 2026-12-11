import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { praxisApi } from '@/api/praxisClient';
import { cn } from '@/lib/utils';
import { focusWeeklyGoalView } from '@/lib/focusWeeklyGoal';
import { weekRange } from '@/lib/taskLenses';

/** Meta semanal de foco: só aparece com a meta ligada. Sem cobrança, sem vermelho. */
export default function FocusWeeklyGoal({ goalMinutes, doneMinutes, weekStart, today, className }) {
  const [now, setNow] = useState(Date.now);
  const showCurrentGoal = goalMinutes > 0 && weekStart === weekRange(today).start;
  useEffect(() => {
    if (!showCurrentGoal) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, [showCurrentGoal]);
  const daily = useQuery({
    queryKey: ['focusDaily', today], queryFn: () => praxisApi.focus.daily(today),
    enabled: showCurrentGoal, staleTime: 60_000,
  });
  const todayMinutes = Math.ceil((daily.data?.[0]?.total_seconds || 0) / 60);
  const view = focusWeeklyGoalView({ goalMinutes, doneMinutes, todayMinutes, weekStart, today, now });
  if (!view) return null;

  return (
    <div className={cn('space-y-2', className)}>
      <p className="text-sm text-muted-foreground">
        <span className="font-medium tabular-nums text-foreground">{view.done} min</span>
        {view.isCurrentWeek ? ' nesta semana' : ' na semana'}, meta{' '}
        <span className="tabular-nums">{view.goal} min</span>
      </p>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-white/[0.07]"
        role="progressbar"
        aria-label="Foco na semana"
        aria-valuemin={0}
        aria-valuemax={view.goal}
        aria-valuenow={Math.min(view.done, view.goal)}
      >
        <div
          className="h-full w-full origin-left rounded-full bg-gradient-to-r from-ai to-primary transition-transform duration-500 ease-out motion-reduce:transition-none"
          style={{ transform: `scaleX(${view.ratio})` }}
        />
      </div>
      {view.isCurrentWeek && daily.isSuccess && (
        <p className="text-xs text-muted-foreground tabular-nums">
          {!view.canReach ? 'A meta já não cabe no tempo que resta nesta semana.'
            : view.remainingMinutes > 0 ? `Faltam ${view.remainingMinutes} min para a meta.` : 'Meta da semana alcançada.'}
          {view.projection != null && view.remainingMinutes > 0 ? ` No ritmo atual, a semana chega perto de ${view.projection} min.` : ''}
        </p>
      )}
    </div>
  );
}
