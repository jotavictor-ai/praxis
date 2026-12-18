import React, { useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CalendarDays, CheckCheck, ListTodo, Mic, Plug, Sparkles, Timer, X } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { useFortalezaToday } from '@/hooks/useFortalezaToday';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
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
 * Folha contextual da PraxIA acessível em qualquer aba, sobre o Sheet (diálogo do Radix): move o foco
 * para dentro, prende o Tab, fecha com Esc e devolve o foco a quem abriu.
 * Usa exclusivamente fatos reais da conta via POST /api/praxia/ask e não inventa números nem ações.
 */
export default function PraxiaDrawer({ open, onClose }) {
  const { pathname } = useLocation();
  const today = useFortalezaToday();
  const ctx = useMemo(() => contextForPath(pathname), [pathname]);
  // A pergunta escolhida vale enquanto a rota não muda: trocou de rota, volta ao padrão da tela.
  const [selectedId, setSelectedId] = useState(null);
  const [seenPath, setSeenPath] = useState(pathname);
  if (seenPath !== pathname) {
    setSeenPath(pathname);
    setSelectedId(null);
  }
  const activeId = selectedId && QUESTION_META[selectedId] ? selectedId : ctx.defaultQ;
  const activeQuestion = QUESTION_META[activeId];
  // A gaveta abre por botões fora de um Trigger do Radix: guarda quem abriu para devolver o foco ao fechar.
  const returnFocusRef = useRef(null);

  const askQuery = useQuery({
    queryKey: ['praxia', 'drawer', today, activeId],
    queryFn: ({ signal }) => praxisApi.praxia.ask(activeId, signal),
    enabled: open,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const avatarState = askQuery.isFetching
    ? 'consultando'
    : askQuery.isError
      ? 'erro'
      : askQuery.data
        ? 'concluido'
        : 'disponivel';

  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <SheetContent
        side="right"
        hideClose
        onOpenAutoFocus={() => {
          returnFocusRef.current = document.activeElement;
        }}
        onCloseAutoFocus={(event) => {
          const opener = returnFocusRef.current;
          if (opener && opener.isConnected && typeof opener.focus === 'function') {
            event.preventDefault();
            opener.focus();
          }
        }}
        className="praxis-ai-panel flex h-full w-full max-w-md flex-col gap-0 border-l border-ai/25 bg-card p-0 shadow-elev-3 sm:max-w-md"
      >
        <header className="flex items-center gap-3 border-b border-border/80 px-5 py-4">
          <PraxiaAvatar state={avatarState} size="md" showStatusDot />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <SheetTitle className="praxis-title text-base font-semibold text-foreground">PraxIA</SheetTitle>
              <StatusBadge tone="ai">{ctx.area}</StatusBadge>
            </div>
            <SheetDescription className="mt-0.5 text-xs text-muted-foreground">{praxiaStateLabel(avatarState)} · leitura real dos seus registros</SheetDescription>
          </div>
          <SheetClose
            aria-label="Fechar"
            className="praxis-touch-target flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-white/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-5 w-5" aria-hidden />
          </SheetClose>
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
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline" shape="pill" size="sm" onClick={onClose}>
              <Link to="/conexoes">
                <Plug className="h-3.5 w-3.5" aria-hidden />
                Conexões
              </Link>
            </Button>
            <Button asChild variant="subtle" shape="pill" size="sm" onClick={onClose}>
              <Link to="/captura">
                <Mic className="h-3.5 w-3.5" aria-hidden />
                Voz
              </Link>
            </Button>
          </div>
        </footer>
      </SheetContent>
    </Sheet>
  );
}
