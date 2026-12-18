import { PraxisEmptyState } from '@/components/layout/PraxisPage';
import React from 'react';
import { Link } from 'react-router-dom';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { CategoryBadge } from '@/lib/categories';
import { useAuth } from '@/lib/AuthContext';
import {
  formatBehindSince,
  formatTaskTimeLabel,
  isTaskOverdue,
  nowToMinutes,
  timeToMinutes,
} from '@/lib/nowTask';
import { cleanPriorityPrefix } from '@/lib/tasks';
import { staleCopyLabel } from '@/lib/readState';
import { SectionLoadError, SectionLoading } from '@/components/shared/SectionRead';
import { Timer, CheckCircle2, Clock, Plus, ArrowRight, AlertCircle } from 'lucide-react';

const LATE_TODAY_THRESHOLD_MINUTES = 30;

export default function NowBlock({
  task,
  next = null,
  today,
  clock = null,
  read = null,
  busy = false,
  onComplete,
  onSnooze15,
  onSnoozeTomorrow,
  onAddTask,
}) {
  const { user } = useAuth();

  // Sem leitura não existe "nada na fila": ou falhou, ou ainda não chegou.
  if (!task && read?.status === 'error') {
    return <SectionLoadError what="a próxima tarefa" read={read} testId="now-error" />;
  }
  if (!task && read?.status === 'loading') {
    return <SectionLoading className="h-[250px] sm:h-[308px]" label="Carregando a próxima tarefa" />;
  }
  const staleBadge = read?.status === 'stale' ? (
    <StatusBadge tone="warning" data-testid="now-stale">
      {staleCopyLabel(read.cachedAt)}
    </StatusBadge>
  ) : null;

  if (!task) {
    return (
      <div className="space-y-2">
        {staleBadge}
        <PraxisEmptyState
          compact
          tone="gold"
          title="Nada urgente na fila."
          description={(
            <>
              Você pode <Link className="praxis-touch-target inline-flex items-center font-medium text-primary underline underline-offset-4" to="/foco">abrir o foco</Link>
              {' ou '}<Link className="praxis-touch-target inline-flex items-center font-medium text-primary underline underline-offset-4" to="/ideias?new=1">anotar uma ideia</Link>.
            </>
          )}
          action={<Button className="rounded-full" onClick={onAddTask}><Plus aria-hidden /> Nova tarefa</Button>}
        />
      </div>
    );
  }

  const overdue = isTaskOverdue(task, today);
  const timeLabel = formatTaskTimeLabel(task);
  const title = cleanPriorityPrefix(task.title);
  const taskStartMin = task.date === today ? timeToMinutes(task.time) : null;
  const nowMin = clock ? nowToMinutes(clock) : null;
  const lateToday = Boolean(
    !overdue &&
    taskStartMin !== null &&
    nowMin !== null &&
    nowMin - taskStartMin >= LATE_TODAY_THRESHOLD_MINUTES,
  );

  return (
    <Card className="praxis-now-card group relative overflow-hidden border-primary/20 bg-[linear-gradient(135deg,hsl(var(--primary)/0.075),hsl(var(--card)/0.92)_52%,hsl(var(--ai)/0.05))]">
      {/* Ancorado atrás do título para dar hierarquia sem ruído */}
      <div
        className="pointer-events-none absolute left-0 top-0 h-40 w-56 bg-[radial-gradient(circle_at_20%_30%,hsl(var(--primary)/0.10),transparent_68%)] opacity-90 transition-opacity duration-500 group-hover:opacity-100 sm:h-48 sm:w-72"
        aria-hidden
      />
      <CardContent className="relative p-4 sm:p-6">
        <div className="flex flex-col gap-3 sm:gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 max-w-3xl flex-1">
            {/* Rótulo e selos na mesma linha: no celular cada linha a menos sobe o primeiro hábito. */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-1 flex items-center gap-2 text-xs font-medium text-primary">
                <span className="praxis-now-pulse relative flex h-2.5 w-2.5 items-center justify-center" aria-hidden>
                  <span className="absolute inline-flex h-full w-full rounded-full bg-primary/35" />
                  <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-primary" />
                </span>
                Agora
              </span>
              {overdue ? (
                <StatusBadge tone="warning" icon={AlertCircle}>
                  {formatBehindSince(task, today)}
                </StatusBadge>
              ) : lateToday ? (
                <StatusBadge tone="warning" icon={AlertCircle}>
                  Atrasada
                </StatusBadge>
              ) : null}
              {timeLabel ? (
                <StatusBadge tone={lateToday || overdue ? 'warning' : 'neutral'} icon={Clock} className="font-mono tabular-nums">
                  {timeLabel}
                </StatusBadge>
              ) : null}
              {task.priority === 'high' ? (
                <StatusBadge tone="danger">Prioridade alta</StatusBadge>
              ) : null}
              {/* No celular a área fica só no ícone (nome para leitor de tela): os selos cabem numa linha e o primeiro hábito sobe. */}
              <CategoryBadge category={task.category} user={user} className="max-sm:px-1.5 max-sm:[&>span:last-child]:sr-only" />
              {staleBadge}
            </div>

            {/* Título longo corta em duas linhas no celular; inteiro, ele está na trilha logo abaixo. */}
            <h2
              className="praxis-title mt-2 line-clamp-2 text-2xl font-semibold leading-[1.12] sm:mt-4 sm:line-clamp-3 sm:text-4xl sm:leading-[1.05] sm:tracking-[-0.04em]"
              title={title}
            >
              {task.title}
            </h2>
            {task.description ? (
              <p className="mt-2 line-clamp-1 max-w-2xl text-sm leading-relaxed text-muted-foreground sm:mt-3 sm:line-clamp-3 sm:text-base">{task.description}</p>
            ) : (
              <p className="mt-3 hidden text-sm text-muted-foreground sm:block">Uma coisa de cada vez.</p>
            )}
          </div>

          <div className="flex shrink-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:gap-2 lg:max-w-[360px] lg:justify-end">
            <div className="flex gap-2 sm:contents">
              <Button
                type="button"
                shape="pill"
                className="praxis-touch-target min-w-0 flex-1 gap-2 rounded-full bg-primary px-5 font-semibold text-primary-foreground hover:bg-primary/90 sm:w-auto sm:flex-none"
                disabled={busy}
                aria-label={`Concluir ${title}`}
                data-testid="now-complete"
                onClick={() => onComplete?.(task)}
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden /> Concluir
              </Button>
              <Button
                asChild
                variant="ai"
                shape="pill"
                className="praxis-touch-target shrink-0 gap-2 rounded-full px-4"
              >
                <Link to={`/foco?taskId=${encodeURIComponent(task.id)}`} aria-label="Começar foco">
                  <Timer className="h-4 w-4" aria-hidden />
                  <span className="sm:hidden">Foco</span>
                  <span className="hidden sm:inline">Começar foco</span>
                </Link>
              </Button>
            </div>
            {/* Atalhos Adiar em chips tocáveis com altura confortável */}
            <div className="flex flex-wrap items-center gap-1.5 sm:basis-full sm:justify-end" role="group" aria-label="Adiar">
              <span className="pl-1 pr-0.5 text-xs text-muted-foreground" aria-hidden>Adiar</span>
              <Button
                type="button"
                variant="subtle"
                size="sm"
                className="min-h-11 rounded-full px-3.5 text-xs font-medium touch-manipulation"
                disabled={busy}
                aria-label="Adiar 15 minutos"
                onClick={() => onSnooze15?.(task)}
              >
                +15 min
              </Button>
              <Button
                type="button"
                variant="subtle"
                size="sm"
                className="min-h-11 rounded-full px-3.5 text-xs font-medium touch-manipulation"
                disabled={busy}
                aria-label="Adiar para amanhã"
                onClick={() => onSnoozeTomorrow?.(task)}
              >
                Amanhã
              </Button>
            </div>
          </div>
        </div>

        {next ? (
          <p
            className="mt-2.5 flex min-w-0 items-center gap-2 border-t border-white/[0.06] pt-2.5 text-sm text-muted-foreground sm:mt-5 sm:pt-4"
            data-testid="now-next"
          >
            <ArrowRight className="h-3.5 w-3.5 shrink-0 text-primary/80" aria-hidden />
            <span className="shrink-0">Depois:</span>
            <span
              title={cleanPriorityPrefix(next.title)}
              className="min-w-0 truncate font-medium text-foreground/85"
            >
              {cleanPriorityPrefix(next.title)}
            </span>
            {formatTaskTimeLabel(next) ? (
              <span className="shrink-0 font-mono text-xs tabular-nums">· {formatTaskTimeLabel(next)}</span>
            ) : null}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
