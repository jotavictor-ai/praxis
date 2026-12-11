import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  CalendarDays,
  CheckCheck,
  CircleHelp,
  Cpu,
  ListTodo,
  Mic,
  Sparkles,
  Timer,
} from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { useFortalezaToday } from '@/hooks/useFortalezaToday';
import { PageHero, PraxisEmptyState, StatTile } from '@/components/layout/PraxisPage';
import PraxiaAvatar, { praxiaStateLabel } from '@/components/praxia/PraxiaAvatar';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

const questions = [
  { id: 'semana', title: 'Como foi minha semana?', icon: CalendarDays, to: '/revisao-semanal', link: 'Ver minha semana' },
  { id: 'habito', title: 'Qual hábito priorizar hoje?', icon: CheckCheck, to: '/habitos', link: 'Abrir hábitos' },
  { id: 'adiamentos', title: 'O que estou adiando?', icon: ListTodo, to: '/tarefas?scope=all', link: 'Abrir tarefas' },
  { id: 'foco', title: 'Como está meu foco?', icon: Timer, to: '/foco', link: 'Abrir foco' },
];
const shortDate = (date) => (date ? `${date.slice(8, 10)}/${date.slice(5, 7)}` : '');
const count = (value, singular, plural) => `${value} ${value === 1 ? singular : plural}`;

function AnswerEvidence({ facts }) {
  const period = facts.week_start
    ? `${shortDate(facts.week_start)} a ${shortDate(facts.through)}`
    : `Hoje, ${shortDate(facts.date)}`;
  const hasAnyFact = Boolean(facts.habits || facts.tasks || facts.focus || facts.streak_days != null);

  return (
    <div
      data-testid="praxia-evidence"
      className="space-y-2.5 rounded-xl border border-white/[0.07] bg-background/45 p-3.5 text-xs text-muted-foreground"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium text-foreground/85">Base desta resposta</p>
        <p data-testid="praxia-period" className="font-mono text-[11px] tabular-nums text-muted-foreground">
          Período: {period}
        </p>
      </div>
      {hasAnyFact ? (
        <div className="flex flex-wrap gap-2 tabular-nums">
          {facts.habits ? (
            <span
              data-testid="fact-habits"
              className="rounded-full border border-white/[0.07] bg-white/[0.035] px-2.5 py-1 text-foreground/85"
            >
              {facts.habits.done} de {facts.habits.due} hábitos previstos
            </span>
          ) : null}
          {facts.tasks ? (
            <span
              data-testid="fact-tasks"
              className="rounded-full border border-white/[0.07] bg-white/[0.035] px-2.5 py-1 text-foreground/85"
            >
              {count(facts.tasks.open, 'tarefa', 'tarefas')} em aberto · {count(facts.tasks.postponed, 'adiada', 'adiadas')} · {count(facts.tasks.overdue, 'vencida', 'vencidas')}
            </span>
          ) : null}
          {facts.focus ? (
            <span
              data-testid="fact-focus"
              className="rounded-full border border-white/[0.07] bg-white/[0.035] px-2.5 py-1 text-foreground/85"
            >
              {count(facts.focus.sessions, 'sessão', 'sessões')} de foco
              {facts.focus.minutes == null ? '' : ` · ${facts.focus.minutes} min`}
            </span>
          ) : null}
          {facts.streak_days != null ? (
            <span
              data-testid="fact-streak"
              className="rounded-full border border-primary/25 bg-primary/10 px-2.5 py-1 text-primary"
            >
              {count(facts.streak_days, 'dia', 'dias')} de sequência
            </span>
          ) : null}
        </div>
      ) : (
        <p>Sem registros para esta resposta</p>
      )}
    </div>
  );
}

function OriginBadge({ generatedBy }) {
  if (!generatedBy) return null;
  if (generatedBy === 'modelo') {
    return (
      <StatusBadge tone="ai" icon={Sparkles}>
        Gemini
      </StatusBadge>
    );
  }
  return (
    <StatusBadge tone="neutral" icon={Cpu}>
      Regra local
    </StatusBadge>
  );
}

export default function PraxisIa() {
  const [question, select] = useState(questions[0]);
  const today = useFortalezaToday();
  const answer = useQuery({
    queryKey: ['praxia', today, question.id],
    queryFn: ({ signal }) => praxisApi.praxia.ask(question.id, signal),
    retry: false,
    refetchOnWindowFocus: false,
  });

  const facts = answer.data?.facts;
  const generatedBy = answer.data?.generated_by;
  const empty = facts && ['habits', 'tasks', 'focus', 'streak_days'].every((key) => facts[key] == null);

  const avatarState = answer.isFetching
    ? 'consultando'
    : answer.isError || answer.fetchStatus === 'paused'
      ? 'erro'
      : facts
        ? 'concluido'
        : 'disponivel';

  const mainFact = question.id === 'adiamentos'
    ? { label: 'Tarefas em aberto', value: facts?.tasks?.open, unit: 'tarefas', tone: 'gold' }
    : question.id === 'foco'
      ? { label: 'Foco na semana', value: facts?.focus?.minutes, unit: 'min', tone: 'ai' }
      : {
          label: question.id === 'semana' ? 'Hábitos feitos na semana' : 'Hábitos feitos hoje',
          value: facts?.habits ? `${facts.habits.done}/${facts.habits.due}` : null,
          unit: 'hábitos',
          tone: 'gold',
        };

  const action = (
    <Button asChild variant="ai" shape="pill" className="min-h-11 rounded-full px-5">
      <Link to={question.to}>
        {question.link}
        <ArrowRight aria-hidden className="ml-1 size-4" />
      </Link>
    </Button>
  );

  return (
    <div className="praxis-page">
      <PageHero
        accent="ai"
        kicker={`praxIA · ${praxiaStateLabel(avatarState)}`}
        title="Praxis IA"
        description="Perguntas curtas com leitura direta dos seus registros reais de hábitos, tarefas e foco."
        accessory={<PraxiaAvatar state={avatarState} size="lg" showStatusDot />}
        action={(
          <Button asChild variant="outline" shape="pill" className="min-h-11 rounded-full px-4">
            <Link to="/captura">
              <Mic className="mr-1.5 size-4 text-ai-foreground" aria-hidden />
              Captura por voz
            </Link>
          </Button>
        )}
      />

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(17rem,0.9fr)_minmax(0,1.65fr)]">
        <div className="min-w-0 space-y-4">
          {facts ? (
            <StatTile
              label={mainFact.label}
              value={mainFact.value == null ? null : `${mainFact.value} ${mainFact.unit}`}
              period={facts.week_start ? 'Desde segunda até hoje' : 'Hoje'}
              emphasis="hero"
              tone={mainFact.tone}
            />
          ) : !answer.isError ? (
            <Skeleton className="h-32 w-full rounded-2xl" aria-label="Lendo indicador da rotina" />
          ) : null}

          <div
            data-tour="praxia-perguntas"
            className="praxis-panel rounded-2xl p-3 sm:p-4"
            role="group"
            aria-label="Perguntas sobre a rotina"
          >
            <p className="mb-2.5 px-1 text-xs font-medium text-muted-foreground">
              Escolha o que quer revisar
            </p>
            <div className="flex flex-col gap-2">
              {questions.map((q) => {
                const active = q === question;
                return (
                  <Button
                    key={q.id}
                    type="button"
                    variant={active ? 'ai' : 'subtle'}
                    className={cn(
                      'min-h-11 w-full justify-start gap-2.5 rounded-xl px-3.5 text-left transition-colors duration-150 motion-reduce:transition-none',
                      active && 'font-semibold shadow-[inset_0_0_0_1px_hsl(var(--ai)/0.45)]',
                    )}
                    aria-pressed={active}
                    onClick={() => (active ? answer.refetch() : select(q))}
                  >
                    <q.icon
                      className={cn('size-4 shrink-0', active ? 'text-ai-foreground' : 'text-muted-foreground')}
                      aria-hidden
                    />
                    <span className="truncate">{q.title}</span>
                  </Button>
                );
              })}
            </div>
          </div>
        </div>

        <section
          className="min-w-0"
          aria-label="Resposta da Praxis IA"
          aria-live="polite"
          aria-busy={answer.isFetching}
        >
          {answer.isError || answer.fetchStatus === 'paused' ? (
            <PraxisEmptyState
              icon={CircleHelp}
              title="Não consegui ler seus registros."
              actionLabel="Tentar de novo"
              onAction={() => answer.refetch()}
            />
          ) : !facts ? (
            <Card className="praxis-ai-panel">
              <CardContent className="space-y-4 p-5 sm:p-6">
                <span className="sr-only">Lendo seus registros</span>
                <div className="flex items-center gap-3">
                  <PraxiaAvatar state="consultando" size="sm" />
                  <Skeleton className="h-6 w-2/3" />
                </div>
                <Skeleton className="h-20 w-full rounded-xl" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-4/5" />
              </CardContent>
            </Card>
          ) : empty ? (
            <Card className="praxis-ai-panel">
              <CardContent className="space-y-4 p-5 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="praxis-title text-xl font-semibold sm:text-2xl">{question.title}</h2>
                  <OriginBadge generatedBy={generatedBy} />
                </div>
                <AnswerEvidence facts={facts} />
                <PraxisEmptyState
                  compact
                  icon={question.icon}
                  title={answer.data.answer_lines[0]}
                  description={answer.data.answer_lines.slice(1).join(' ')}
                  action={action}
                />
              </CardContent>
            </Card>
          ) : (
            <Card className="praxis-ai-panel">
              <CardContent className="space-y-5 p-5 sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <p className="text-xs font-medium text-ai-foreground">Leitura editorial</p>
                    <h2 className="praxis-title text-xl font-semibold leading-snug sm:text-2xl">
                      {question.title}
                    </h2>
                  </div>
                  <OriginBadge generatedBy={generatedBy} />
                </div>

                <AnswerEvidence facts={facts} />

                <div className="max-w-prose space-y-3.5 text-[15px] leading-relaxed text-foreground/95 sm:text-base">
                  {answer.data.answer_lines.map((line, i) => (
                    <p key={i} className={cn(i === 0 && 'font-medium text-foreground')}>
                      {line}
                    </p>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-4">
                  {action}
                  <span className="text-xs text-muted-foreground">
                    Baseado nos seus dados até agora
                  </span>
                </div>
              </CardContent>
            </Card>
          )}
        </section>
      </div>
    </div>
  );
}
