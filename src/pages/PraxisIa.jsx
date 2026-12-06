import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowRight, CalendarDays, CheckCheck, CircleHelp, ListTodo, Mic, Timer } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { useFortalezaToday } from '@/hooks/useFortalezaToday';
import { PageHero, PraxisEmptyState, StatTile } from '@/components/layout/PraxisPage';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

const questions = [
  { id: 'semana', title: 'Como foi minha semana?', icon: CalendarDays, to: '/revisao-semanal', link: 'Ver minha semana' },
  { id: 'habito', title: 'Qual hábito priorizar hoje?', icon: CheckCheck, to: '/habitos', link: 'Abrir hábitos' },
  { id: 'adiamentos', title: 'O que estou adiando?', icon: ListTodo, to: '/tarefas?scope=all', link: 'Abrir tarefas' },
  { id: 'foco', title: 'Como está meu foco?', icon: Timer, to: '/foco', link: 'Abrir foco' },
];
const shortDate = date => date?.slice(8, 10) + '/' + date?.slice(5, 7);
const count = (value, singular, plural) => `${value} ${value === 1 ? singular : plural}`;

function AnswerEvidence({ facts }) {
  const period = facts.week_start
    ? `${shortDate(facts.week_start)} a ${shortDate(facts.through)}`
    : `Hoje, ${shortDate(facts.date)}`;
  return <div data-testid="praxia-evidence" className="space-y-2 border-b border-border pb-4 text-xs text-muted-foreground">
    <p className="font-medium text-foreground/80">Base desta resposta</p>
    <p data-testid="praxia-period">Período: {period}</p>
    {facts.habits || facts.tasks || facts.focus || facts.streak_days != null ? (
      <div className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
        {facts.habits ? <span data-testid="fact-habits">{facts.habits.done} de {facts.habits.due} hábitos previstos</span> : null}
        {facts.tasks ? <span data-testid="fact-tasks">{count(facts.tasks.open, 'tarefa', 'tarefas')} em aberto · {count(facts.tasks.postponed, 'adiada', 'adiadas')} · {count(facts.tasks.overdue, 'vencida', 'vencidas')}</span> : null}
        {facts.focus ? <span data-testid="fact-focus">{count(facts.focus.sessions, 'sessão', 'sessões')} de foco{facts.focus.minutes == null ? '' : ` · ${facts.focus.minutes} min`}</span> : null}
        {facts.streak_days != null ? <span data-testid="fact-streak">{count(facts.streak_days, 'dia', 'dias')} de sequência</span> : null}
      </div>
    ) : <p>Sem registros para esta resposta</p>}
  </div>;
}

export default function PraxisIa() {
  const [question, select] = useState(questions[0]);
  const today = useFortalezaToday();
  const answer = useQuery({
    queryKey: ['praxia', today, question.id],
    queryFn: ({ signal }) => praxisApi.praxia.ask(question.id, signal),
    retry: false, refetchOnWindowFocus: false,
  });
  const facts = answer.data?.facts;
  const empty = facts && ['habits', 'tasks', 'focus', 'streak_days'].every(key => facts[key] == null);
  const mainFact = question.id === 'adiamentos'
    ? { label: 'Tarefas em aberto', value: facts?.tasks?.open, unit: 'tarefas' }
    : question.id === 'foco'
      ? { label: 'Foco na semana', value: facts?.focus?.minutes, unit: 'min' }
      : { label: question.id === 'semana' ? 'Hábitos feitos na semana' : 'Hábitos feitos hoje', value: facts?.habits ? `${facts.habits.done}/${facts.habits.due}` : null, unit: 'hábitos' };
  const action = <Button asChild variant="outline" className="min-h-11 rounded-full">
    <Link to={question.to}>{question.link} <ArrowRight aria-hidden className="ml-2 size-4" /></Link>
  </Button>;

  return (
    <div className="praxis-page">
      <PageHero title="Praxis IA" description="Perguntas curtas, respostas ligadas aos seus registros."
        action={<Button asChild variant="outline" className="min-h-11 rounded-full"><Link to="/captura"><Mic className="mr-2 size-4" aria-hidden />Captura por voz</Link></Button>} />
      {facts ? <div className="max-w-md"><StatTile label={mainFact.label} value={mainFact.value == null ? null : `${mainFact.value} ${mainFact.unit}`} period={facts.week_start ? 'Desde segunda até hoje' : 'Hoje'} emphasis="hero" tone="amber" /></div>
        : !answer.isError ? <Skeleton className="h-32 max-w-md rounded-2xl" aria-label="Lendo indicador da rotina" /> : null}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(16rem,0.8fr)_minmax(0,1.6fr)]">
        <div className="flex flex-wrap gap-2 lg:flex-col lg:items-start" role="group" aria-label="Perguntas sobre a rotina">
          {questions.map(q => (
            <Button key={q.id} variant={q === question ? 'secondary' : 'outline'}
              className={'min-h-11 max-w-full justify-start gap-2 rounded-full px-4 transition-colors duration-200 motion-reduce:transition-none ' + (q === question ? 'border border-primary/45 bg-primary/10 text-primary' : '')}
              aria-pressed={q === question} onClick={() => q === question ? answer.refetch() : select(q)}>
              <q.icon className="size-4 shrink-0" aria-hidden />{q.title}
            </Button>
          ))}
        </div>
        <section aria-label="Resposta da Praxis IA" aria-live="polite" aria-busy={answer.isFetching}>
          {answer.isError || answer.fetchStatus === 'paused' ? (
            <PraxisEmptyState icon={CircleHelp} title="Não consegui ler seus registros." actionLabel="Tentar de novo" onAction={() => answer.refetch()} />
          ) : !facts ? (
            <Card><CardContent className="space-y-4 p-6"><span className="sr-only">Lendo seus registros</span>
              <Skeleton className="h-6 w-2/3" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-4/5" />
            </CardContent></Card>
          ) : empty ? (
            <div className="space-y-4">
              <AnswerEvidence facts={facts} />
              <PraxisEmptyState icon={question.icon} title={answer.data.answer_lines[0]} description={answer.data.answer_lines.slice(1).join(' ')} action={action} />
            </div>
          ) : (
            <Card><CardContent className="space-y-5 p-4 sm:p-6">
              <h2 className="praxis-title text-xl font-semibold sm:text-2xl">{question.title}</h2>
              <AnswerEvidence facts={facts} />
              <div className="space-y-3 text-base leading-relaxed text-foreground/90">
                {answer.data.answer_lines.map((line, i) => <p key={i}>{line}</p>)}
              </div>
              {action}
            </CardContent></Card>
          )}
        </section>
      </div>
    </div>
  );
}
