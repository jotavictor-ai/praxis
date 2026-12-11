import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, ChevronDown, ChevronRight, Circle } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { useAuth } from '@/lib/AuthContext';
import { useFortalezaToday } from '@/hooks/useFortalezaToday';
import { buildSectionRead } from '@/lib/readState';
import {
  computeFirstStepsProgress,
  isStandaloneDisplay,
  readFirstStepsMarks,
  writeFirstStepsMark,
} from '@/lib/onboarding';
import { SectionLoadError, SectionLoading } from '@/components/shared/SectionRead';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

function StepStatusIcon({ done }) {
  if (done) {
    return <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />;
  }
  return <Circle className="h-4 w-4 shrink-0 text-muted-foreground/65" aria-hidden="true" />;
}

export default function FirstStepsCard() {
  const { user, updateOnboarding } = useAuth();
  const today = useFortalezaToday();
  const titleId = useId();
  const installPanelId = useId();
  const mountedRef = useRef(true);
  const dismissingRef = useRef(false);

  const [hidden, setHidden] = useState(false);
  const [dismissError, setDismissError] = useState('');
  const [installOpen, setInstallOpen] = useState(false);
  const [standalone, setStandalone] = useState(() => isStandaloneDisplay());
  const [localMarks, setLocalMarks] = useState(() => readFirstStepsMarks());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setLocalMarks(readFirstStepsMarks());
  }, [user?.id, user?.username]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const media = window.matchMedia('(display-mode: standalone)');
    const update = () => setStandalone(isStandaloneDisplay());
    update();
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', update);
      return () => media.removeEventListener('change', update);
    }
    return undefined;
  }, []);

  // Reaproveita as mesmas consultas do Hoje para refletir marcas sem recarregar a página.
  const habitLogsQuery = useQuery({
    queryKey: ['habitLogs', today],
    queryFn: () => praxisApi.habitLogs.list({ date: today }),
  });

  const tasksQuery = useQuery({
    queryKey: ['tasks', today],
    queryFn: () => praxisApi.tasks.list({ limit: 50, include_overdue: '1', today }),
    staleTime: 60_000,
  });

  const read = buildSectionRead([habitLogsQuery, tasksQuery]);

  const progress = useMemo(
    () =>
      computeFirstStepsProgress({
        habitLogs: habitLogsQuery.data || [],
        tasks: tasksQuery.data || [],
        today,
        localMarks,
        isStandalone: standalone,
      }),
    [habitLogsQuery.data, tasksQuery.data, today, localMarks, standalone],
  );

  const handleMarkLocal = (stepKey) => {
    const next = writeFirstStepsMark(stepKey, true);
    setLocalMarks(next);
  };

  const handleDismiss = async () => {
    if (dismissingRef.current) return;
    dismissingRef.current = true;
    setDismissError('');
    setHidden(true);
    try {
      await updateOnboarding('dismiss_first_steps');
    } catch {
      if (mountedRef.current) {
        setHidden(false);
        setDismissError('Não deu para esconder agora. Tente de novo.');
      }
    } finally {
      dismissingRef.current = false;
    }
  };

  if (hidden) return null;

  if (read.status === 'loading') {
    return <SectionLoading className="h-[224px]" label="Carregando os primeiros passos" />;
  }

  if (read.status === 'error') {
    return <SectionLoadError what="os primeiros passos" read={read} testId="first-steps-error" />;
  }

  return (
    <section
      aria-labelledby={titleId}
      data-testid="first-steps-card"
      className="praxis-panel min-w-0 rounded-2xl px-3.5 py-2.5 sm:px-4 sm:py-3"
    >
      <div className="flex min-h-11 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h2 id={titleId} className="praxis-card-title truncate text-sm font-semibold text-foreground">
            Primeiros passos
          </h2>
          <span aria-hidden="true" className="text-xs text-muted-foreground/60">
            ·
          </span>
          <span
            data-testid="first-steps-counter"
            className="shrink-0 text-xs font-medium tabular-nums text-muted-foreground"
          >
            {progress.doneCount} de 4
          </span>
        </div>

        {!progress.allDone ? (
          <button
            type="button"
            onClick={handleDismiss}
            className="inline-flex min-h-11 shrink-0 items-center rounded-full px-2.5 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-white/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
          >
            Esconder
          </button>
        ) : null}
      </div>

      {dismissError ? (
        <p role="alert" className="mb-2 rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2 text-xs text-foreground">
          {dismissError}
        </p>
      ) : null}

      {progress.allDone ? (
        <div className="flex flex-col gap-2.5 pt-1 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-2.5">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
            <p className="text-sm font-medium text-foreground">Tudo certo. Agora é com você.</p>
          </div>
          <Button
            type="button"
            variant="default"
            shape="pill"
            size="sm"
            onClick={handleDismiss}
            className="w-full shrink-0 sm:w-auto"
          >
            Fechar
          </Button>
        </div>
      ) : (
        <ul className="divide-y divide-border/60" data-testid="first-steps-list">
          <li>
            <Link
              to="/habitos"
              className="flex min-h-11 w-full min-w-0 items-center gap-2.5 rounded-lg px-1.5 py-1.5 text-sm transition-colors duration-150 hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
            >
              <StepStatusIcon done={progress.habit} />
              <span
                className={cn(
                  'min-w-0 flex-1 truncate',
                  progress.habit ? 'text-muted-foreground line-through' : 'text-foreground',
                )}
              >
                Marque um hábito de hoje
              </span>
              {progress.habit ? (
                <span className="sr-only">concluído</span>
              ) : (
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/65" aria-hidden="true" />
              )}
            </Link>
          </li>

          <li>
            <Link
              to="/tarefas"
              className="flex min-h-11 w-full min-w-0 items-center gap-2.5 rounded-lg px-1.5 py-1.5 text-sm transition-colors duration-150 hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
            >
              <StepStatusIcon done={progress.task} />
              <span
                className={cn(
                  'min-w-0 flex-1 truncate',
                  progress.task ? 'text-muted-foreground line-through' : 'text-foreground',
                )}
              >
                Conclua uma tarefa
              </span>
              {progress.task ? (
                <span className="sr-only">concluído</span>
              ) : (
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/65" aria-hidden="true" />
              )}
            </Link>
          </li>

          <li>
            <Link
              to="/praxis-ia"
              onClick={() => handleMarkLocal('praxia')}
              className="flex min-h-11 w-full min-w-0 items-center gap-2.5 rounded-lg px-1.5 py-1.5 text-sm transition-colors duration-150 hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
            >
              <StepStatusIcon done={progress.praxia} />
              <span
                className={cn(
                  'min-w-0 flex-1 truncate',
                  progress.praxia ? 'text-muted-foreground line-through' : 'text-foreground',
                )}
              >
                Faça uma pergunta à praxIA
              </span>
              {progress.praxia ? (
                <span className="sr-only">concluído</span>
              ) : (
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/65" aria-hidden="true" />
              )}
            </Link>
          </li>

          <li>
            <button
              type="button"
              aria-expanded={installOpen}
              aria-controls={installPanelId}
              onClick={() => setInstallOpen((open) => !open)}
              className="flex min-h-11 w-full min-w-0 items-center gap-2.5 rounded-lg px-1.5 py-1.5 text-left text-sm transition-colors duration-150 hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
            >
              <StepStatusIcon done={progress.install} />
              <span
                className={cn(
                  'min-w-0 flex-1 truncate',
                  progress.install ? 'text-muted-foreground line-through' : 'text-foreground',
                )}
              >
                Instale o Praxis no celular
              </span>
              {progress.install ? <span className="sr-only">concluído</span> : null}
              <ChevronDown
                className={cn(
                  'h-4 w-4 shrink-0 text-muted-foreground/65 transition-transform duration-150 motion-reduce:transition-none',
                  installOpen && 'rotate-180',
                )}
                aria-hidden="true"
              />
            </button>

            {installOpen ? (
              <div
                id={installPanelId}
                className="mb-1.5 mt-1 space-y-2.5 rounded-xl border border-border/80 bg-background/55 px-3 py-2.5"
              >
                <p className="text-xs leading-relaxed text-muted-foreground">
                  No iPhone: Compartilhar e depois Adicionar à Tela de Início. No Android: menu do navegador e depois Instalar app.
                </p>
                {!progress.install ? (
                  <Button
                    type="button"
                    variant="secondary"
                    shape="pill"
                    size="sm"
                    onClick={() => {
                      handleMarkLocal('installed');
                      setInstallOpen(false);
                    }}
                  >
                    Já instalei
                  </Button>
                ) : null}
              </div>
            ) : null}
          </li>
        </ul>
      )}
    </section>
  );
}
