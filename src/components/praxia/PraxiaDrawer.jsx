import React, { useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CalendarDays, CheckCheck, ListTodo, Mic, Sparkles, Timer, X } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { useFortalezaToday } from '@/hooks/useFortalezaToday';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/shared/StatusBadge';
import PraxiaAvatar, { praxiaStateLabel } from './PraxiaAvatar';

const QUESTION_META = {
  semana: { id: 'semana', title: 'Como foi minha semana?', icon: CalendarDays, to: '/revisao-semanal', link: 'Ver revisão' },
  habito: { id: 'habito', title: 'Qual hábito priorizar hoje?', icon: CheckCheck, to: '/habitos', link: 'Abrir hábitos' },
  adiamentos: { id: 'adiamentos', title: 'O que estou adiando?', icon: ListTodo, to: '/tarefas?scope=all', link: 'Abrir tarefas' },
  foco: { id: 'foco', title: 'Como está meu foco?', icon: Timer, to: '/foco', link: 'Abrir foco' },
};

function contextForPath(pathname) {
  if (pathname.startsWith('/foco')) {
    return { area: 'Modo Foco', defaultQ: 'foco', order: ['foco', 'adiamentos', 'semana', 'habito'] };
  }
  if (pathname.startsWith('/habitos')) {
    return { area: 'Hábitos', defaultQ: 'habito', order: ['habito', 'semana', 'adiamentos', 'foco'] };
  }
  if (pathname.startsWith('/tarefas')) {
    return { area: 'Tarefas', defaultQ: 'adiamentos', order: ['adiamentos', 'foco', 'habito', 'semana'] };
  }
  if (pathname.startsWith('/revisao-semanal') || pathname.startsWith('/historico')) {
    return { area: 'Revisão', defaultQ: 'semana', order: ['semana', 'habito', 'adiamentos', 'foco'] };
  }
  if (pathname.startsWith('/negocios') || pathname.startsWith('/crm') || pathname.startsWith('/conteudo')) {
    return { area: 'Operação e Missão', defaultQ: 'adiamentos', order: ['adiamentos', 'semana', 'foco', 'habito'] };
  }
  if (pathname.startsWith('/financas')) {
    return { area: 'Finanças', defaultQ: 'semana', order: ['semana', 'adiamentos', 'habito', 'foco'] };
  }
  return { area: 'Hoje', defaultQ: 'habito', order: ['habito', 'adiamentos', 'semana', 'foco'] };
}

/**
 * Folha contextual da praxIA acessível em qualquer aba.
 * Usa exclusivamente fatos reais da conta via POST /api/praxia/ask e não inventa números nem ações.
 */
export default function PraxiaDrawer({ open, onClose }) {
  const { pathname } = useLocation();
  const today = useFortalezaToday();
  const ctx = useMemo(() => contextForPath(pathname), [pathname]);
  const [selectedId, setSelectedId] = useState(null);
  const activeId = selectedId && QUESTION_META[selectedId] ? selectedId : ctx.defaultQ;
  const activeQuestion = QUESTION_META[activeId];

  const askQuery = useQuery({
    queryKey: ['praxia', 'drawer', today, activeId],
    queryFn: ({ signal }) => praxisApi.praxia.ask(activeId, signal),
    enabled: open,
    retry: false,
    refetchOnWindowFocus: false,
  });

  if (!open) return null;

  const avatarState = askQuery.isFetching
    ? 'consultando'
    : askQuery.isError
      ? 'erro'
      : askQuery.data
        ? 'concluido'
        : 'disponivel';

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="praxIA contextual">
      <button
        type="button"
        className="fixed inset-0 bg-black/65 backdrop-blur-sm"
        onClick={onClose}
        aria-label="Fechar praxIA"
        tabIndex={-1}
      />
      <div className="praxis-ai-panel relative z-10 flex h-full w-full max-w-md flex-col border-l border-ai/25 bg-card shadow-elev-3">
        <header className="flex items-center gap-3 border-b border-border/80 px-5 py-4">
          <PraxiaAvatar state={avatarState} size="md" showStatusDot />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h2 className="praxis-title text-base font-semibold text-foreground">praxIA</h2>
              <StatusBadge tone="ai">{ctx.area}</StatusBadge>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">{praxiaStateLabel(avatarState)} · leitura real dos seus registros</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="praxis-touch-target flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-white/[0.06] hover:text-foreground"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">Perguntas para este contexto</p>
            <div className="flex flex-wrap gap-2">
              {ctx.order.map((qId) => {
                const q = QUESTION_META[qId];
                const Icon = q.icon;
                const active = qId === activeId;
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => setSelectedId(q.id)}
                    aria-pressed={active}
                    className={
                      'inline-flex min-h-11 items-center gap-2 rounded-full border px-3.5 py-2 text-xs font-medium transition-colors ' +
                      (active
                        ? 'border-ai/45 bg-ai/18 text-ai-foreground'
                        : 'border-border bg-secondary/50 text-secondary-foreground hover:border-ai/30 hover:text-foreground')
                    }
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    {q.title}
                  </button>
                );
              })}
            </div>
          </div>

          <section aria-live="polite" className="rounded-2xl border border-border/80 bg-background/55 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="praxis-card-title text-sm text-foreground">{activeQuestion.title}</p>
              {askQuery.data?.generated_by ? (
                <StatusBadge tone={askQuery.data.generated_by === 'modelo' ? 'ai' : 'neutral'}>
                  {askQuery.data.generated_by === 'modelo' ? 'Gemini' : 'Regra'}
                </StatusBadge>
              ) : null}
            </div>

            {askQuery.isFetching ? (
              <div className="space-y-2.5">
                <Skeleton className="h-4 w-full rounded" />
                <Skeleton className="h-4 w-5/6 rounded" />
                <Skeleton className="h-4 w-2/3 rounded" />
              </div>
            ) : askQuery.isError ? (
              <div className="space-y-2.5 text-sm text-muted-foreground">
                <p>Não foi possível consultar seus registros agora.</p>
                <Button type="button" variant="outline" size="sm" shape="pill" onClick={() => askQuery.refetch()}>
                  Tentar novamente
                </Button>
              </div>
            ) : (
              <div className="space-y-2.5 text-sm leading-relaxed text-foreground/90">
                {(askQuery.data?.answer_lines || []).map((line, idx) => (
                  <p key={idx}>{line}</p>
                ))}
              </div>
            )}

            <div className="pt-2">
              <Button asChild variant="outline" shape="pill" size="sm" onClick={onClose}>
                <Link to={activeQuestion.to}>
                  {activeQuestion.link}
                  <ArrowRight className="ml-1.5 h-3.5 w-3.5" aria-hidden />
                </Link>
              </Button>
            </div>
          </section>
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border/80 px-5 py-3.5">
          <Button asChild variant="ai" shape="pill" size="sm" onClick={onClose}>
            <Link to="/praxis-ia">
              <Sparkles className="h-3.5 w-3.5" aria-hidden />
              Abrir Praxis IA
            </Link>
          </Button>
          <Button asChild variant="subtle" shape="pill" size="sm" onClick={onClose}>
            <Link to="/captura">
              <Mic className="h-3.5 w-3.5" aria-hidden />
              Captura por voz
            </Link>
          </Button>
        </footer>
      </div>
    </div>
  );
}
