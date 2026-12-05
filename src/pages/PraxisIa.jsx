import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowRight, CalendarDays, CheckCheck, CircleHelp, ListTodo, MessagesSquare, Timer } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { useFortalezaToday } from '@/hooks/useFortalezaToday';
import { PageHero, PraxisEmptyState } from '@/components/layout/PraxisPage';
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
  const action = <Button asChild variant="outline" className="min-h-11 rounded-full">
    <Link to={question.to}>{question.link} <ArrowRight aria-hidden className="ml-2 size-4" /></Link>
  </Button>;

  return (
    <div className="praxis-page">
      <PageHero title="Praxis IA" description="Escolha uma pergunta sobre a sua rotina." />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(16rem,0.8fr)_minmax(0,1.6fr)]">
        <div className="flex flex-wrap gap-2 lg:flex-col lg:items-start" role="group" aria-label="Perguntas sobre a rotina">
          {questions.map(q => (
            <Button key={q.id} variant={q === question ? 'secondary' : 'outline'}
              className={'min-h-11 max-w-full justify-start gap-2 rounded-full px-4 ' + (q === question ? 'border border-primary/45 bg-primary/10 text-primary' : '')}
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
            <PraxisEmptyState icon={question.icon} title={answer.data.answer_lines[0]} description={answer.data.answer_lines.slice(1).join(' ')} action={action} />
          ) : (
            <Card><CardContent className="space-y-5 p-4 sm:p-6">
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <MessagesSquare className="size-4 text-primary" aria-hidden />
                {facts.week_start ? `${shortDate(facts.week_start)} a ${shortDate(facts.through)}` : `Hoje, ${shortDate(facts.date)}`}
              </div>
              <h2 className="praxis-title text-xl font-semibold sm:text-2xl">{question.title}</h2>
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
