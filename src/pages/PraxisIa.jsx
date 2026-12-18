import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useReducedMotion } from 'framer-motion';
import {
  HelpCircle,
  Mic,
  Plug,
  RotateCcw,
  SendHorizontal,
} from 'lucide-react';
import { useAuth } from '@/lib/AuthContext';
import { isDemoUser } from '@/lib/demoUser';
import { praxiaStateLabel } from '@/components/praxia/PraxiaAvatar';
import PraxiaMascot from '@/components/praxia/PraxiaMascot';
import PraxiaChatMessage from '@/components/praxia/PraxiaChatMessage';
import PraxiaThinking from '@/components/praxia/PraxiaThinking';
import PraxiaUnavailableState from '@/components/praxia/PraxiaUnavailableState';
import { PageHero } from '@/components/layout/PraxisPage';
import { SectionLoadError } from '@/components/shared/SectionRead';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Button } from '@/components/ui/button';
import { usePraxiaAccess } from '@/hooks/usePraxiaAccess';
import { usePraxiaConversation } from '@/hooks/usePraxiaConversation';
import { MAX_MESSAGE_LENGTH } from '@/lib/praxiaChat';
import { buildPraxiaQuestionChips } from '@/lib/praxiaChips';
import { cn } from '@/lib/utils';

export default function PraxisIa() {
  const { user } = useAuth();
  const isDemo = isDemoUser(user);
  const reduced = Boolean(useReducedMotion());
  const praxiaAccess = usePraxiaAccess();
  const questionChips = useMemo(
    () => buildPraxiaQuestionChips({ user: praxiaAccess.user, enabledModules: praxiaAccess.enabledModules }),
    [praxiaAccess.user, praxiaAccess.enabledModules],
  );
  const conversation = usePraxiaConversation({ enabled: praxiaAccess.allowed });

  const limitReached = conversation.currentUsage?.limit_today != null
    && conversation.currentUsage.used_today >= conversation.currentUsage.limit_today;
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const inputRef = useRef(null);

  // Detecta teclado aberto no celular via visualViewport para manter o campo sempre visível.
  useEffect(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return undefined;
    const vv = window.visualViewport;
    const updateKeyboard = () => {
      const diff = window.innerHeight - vv.height;
      setKeyboardOpen(diff > 120);
    };
    updateKeyboard();
    vv.addEventListener('resize', updateKeyboard);
    vv.addEventListener('scroll', updateKeyboard);
    return () => {
      vv.removeEventListener('resize', updateKeyboard);
      vv.removeEventListener('scroll', updateKeyboard);
    };
  }, []);

  // Auto-ajusta a altura do campo de mensagem até ~4 linhas.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [conversation.draft]);

  // Rola até o fim do documento para que a última fala e qualquer cartão fiquem acima do campo fixo.
  useEffect(() => {
    if (conversation.messages.length === 0 && !conversation.isSending) return;
    const frame = window.requestAnimationFrame(() => {
      window.scrollTo({
        top: document.documentElement.scrollHeight,
        behavior: reduced ? 'auto' : 'smooth',
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [conversation.messages, conversation.isSending, reduced]);

  const handleShortcutClick = useCallback((shortcut) => {
    if (shortcut.mode === 'prefill') {
      conversation.setDraft(shortcut.text);
      window.requestAnimationFrame(() => {
        const el = inputRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(shortcut.text.length, shortcut.text.length);
      });
      return;
    }
    conversation.sendMessage(shortcut.text);
  }, [conversation]);

  const handleClearConversation = () => {
    conversation.clearConversation();
    inputRef.current?.focus();
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    conversation.sendMessage(conversation.draft);
  };

  const handleKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      conversation.sendMessage(conversation.draft);
    }
  };

  return (
    <div className="praxis-page flex min-h-[calc(100dvh-11.5rem)] max-w-4xl flex-col gap-3 space-y-0 sm:gap-4 lg:min-h-[calc(100dvh-8rem)]">
      {/* Cabeçalho unificado da PraxIA (PageHero da Fase A com o mascote da Fase B) */}
      <PageHero
        accent="ai"
        className="p-3.5 sm:p-5"
        leading={(
          <PraxiaMascot
            data-testid="praxia-page-mascot"
            estado={conversation.mascotState}
            tamanho={48}
          />
        )}
        kicker={`PraxIA · ${praxiaStateLabel(conversation.avatarState)}`}
        kickerBadge={praxiaAccess.allowed && conversation.usageText ? (
          <StatusBadge
            tone={conversation.currentUsage?.used_today >= conversation.currentUsage?.limit_today ? 'warning' : 'ai'}
            data-testid="praxia-usage-counter"
            className="tabular-nums"
          >
            {conversation.usageText}
          </StatusBadge>
        ) : null}
        title="PraxIA"
        description={<span className="hidden sm:inline">Converse sobre o seu dia, anote tarefas ou revise a semana.</span>}
        action={(
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline" shape="pill" className="min-h-11 px-3.5 sm:px-4">
              <Link to="/conexoes">
                <Plug className="h-4 w-4 text-ai-foreground" aria-hidden="true" />
                <span>Conexões</span>
              </Link>
            </Button>
            <Button asChild variant="outline" shape="pill" className="min-h-11 px-3.5 sm:px-4">
              <Link to="/captura">
                <Mic className="h-4 w-4 text-ai-foreground" aria-hidden="true" />
                <span>Captura por voz</span>
              </Link>
            </Button>
            <Button asChild variant="outline" shape="pill" className="min-h-11 px-3.5 sm:px-4">
              <Link to="/ajuda">
                <HelpCircle className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>Ajuda</span>
              </Link>
            </Button>
            {praxiaAccess.allowed && conversation.messages.length > 0 ? (
              <Button
                type="button"
                variant="subtle"
                shape="pill"
                onClick={handleClearConversation}
                className="min-h-11 px-3.5"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                <span>Nova conversa</span>
              </Button>
            ) : null}
          </div>
        )}
      />

      {!praxiaAccess.allowed ? (
        <section aria-label="Status da PraxIA" className="flex min-w-0 flex-1 flex-col justify-center py-2">
          <PraxiaUnavailableState reason={praxiaAccess.reason} />
        </section>
      ) : (
        <>
          {conversation.usageRead?.status === 'error' ? (
            <SectionLoadError
              what="o status da PraxIA"
              read={conversation.usageRead}
              testId="praxia-usage-error"
            />
          ) : null}

          {/* Área principal da conversa */}
          <section
            aria-label="Conversa com a PraxIA"
            aria-live="polite"
            aria-relevant="additions text"
            aria-busy={conversation.isSending}
            className={cn(
              'flex min-w-0 flex-1 flex-col gap-4',
              isDemo && conversation.messages.length === 0 && !conversation.isSending ? 'pb-40 lg:pb-2' : 'pb-2',
            )}
          >
            {conversation.messages.length === 0 && !conversation.isSending ? (
              <div className="flex flex-col items-center rounded-2xl border border-ai/20 bg-card/65 px-4 py-5 text-center sm:my-auto sm:px-8 sm:py-9">
                <div className="mb-3 flex h-16 w-16 items-center justify-center rounded-full border border-ai/25 bg-background/70 sm:mb-4 sm:h-20 sm:w-20">
                  <PraxiaMascot estado={conversation.mascotState} tamanho={60} decorative />
                </div>
                <h2 className="praxis-title text-lg font-semibold text-foreground sm:text-2xl [text-wrap:balance]">
                  O que vamos organizar agora?
                </h2>
                <p className="mt-1.5 max-w-md text-xs leading-relaxed text-muted-foreground sm:mt-2 sm:text-sm [text-wrap:pretty]">
                  Pergunte sobre seu dia, peça para anotar uma tarefa ou revise sua semana. Ações sensíveis só rodam depois do seu toque em Confirmar.
                </p>

                <div
                  data-tour="praxia-perguntas"
                  role="group"
                  aria-label="Atalhos da conversa"
                  className="mt-4 flex w-full max-w-2xl flex-wrap justify-center gap-2 sm:mt-6"
                >
                  {questionChips.map((chip) => (
                    <Button
                      key={chip.id}
                      type="button"
                      data-praxia-chip={chip.id}
                      variant={chip.featured ? 'ai' : 'subtle'}
                      shape="pill"
                      onClick={() => handleShortcutClick(chip)}
                      className="praxis-interactive h-auto min-h-11 max-w-full whitespace-normal px-3.5 py-2 text-center text-xs font-medium leading-snug active:scale-[0.97] motion-reduce:active:scale-100 sm:px-4 sm:text-sm"
                    >
                      <span>{chip.label}</span>
                    </Button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex min-w-0 flex-1 flex-col gap-3.5 pb-2" data-testid="praxia-thread">
                {conversation.messages.map((msg) => (
                  <PraxiaChatMessage
                    key={msg.id}
                    message={msg}
                    busyActionMap={conversation.busyActionMap}
                    onConfirmAction={(msgId, act) => conversation.handleActionDecision(msgId, act, 'confirm')}
                    onCancelAction={(msgId, act) => conversation.handleActionDecision(msgId, act, 'cancel')}
                    onRetryMessage={(text) => conversation.sendMessage(
                      text,
                      msg.retryRequestText ? { requestText: msg.retryRequestText } : null,
                    )}
                  />
                ))}
                {conversation.isSending ? <PraxiaThinking /> : null}
              </div>
            )}
          </section>

          {/* Limite do plano (Fase F): aviso com caminho para os planos */}
          {limitReached ? (
            <div
              role="status"
              data-testid="praxia-limit-banner"
              className="flex flex-col gap-2.5 rounded-2xl border border-warning/30 bg-warning/[0.07] px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <p className="text-xs leading-relaxed text-warning-foreground sm:text-sm">
                Você chegou ao limite de conversas de hoje no seu plano atual. As perguntas rápidas continuam funcionando normalmente.
              </p>
              <Button asChild size="sm" shape="pill" className="praxis-touch-target w-full shrink-0 px-4 font-semibold sm:w-auto">
                <Link to="/assinatura">Ver planos</Link>
              </Button>
            </div>
          ) : null}
          {/* Barra fixa inferior da conversa: respeita barra móvel e teclado virtual */}
          <div
            data-testid="praxia-composer"
            className={cn(
              'sticky z-20 rounded-2xl border border-ai/25 bg-card/95 p-2.5 shadow-elev-2 backdrop-blur-xl sm:p-3',
              keyboardOpen
                ? 'bottom-2'
                : 'bottom-[calc(5.25rem+env(safe-area-inset-bottom))] lg:bottom-4',
            )}
          >
            {conversation.messages.length > 0 ? (
              <div
                data-tour="praxia-perguntas"
                role="group"
                aria-label="Atalhos rápidos"
                className="praxis-scroll-x mb-2 flex items-center gap-1.5 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                {questionChips.map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    data-praxia-chip={chip.id}
                    disabled={conversation.isSending}
                    onClick={() => handleShortcutClick(chip)}
                    className="praxis-interactive inline-flex min-h-11 shrink-0 items-center rounded-full border border-white/[0.08] bg-background/60 px-3 text-xs font-medium text-secondary-foreground transition-colors duration-150 hover:border-ai/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 motion-reduce:transition-none"
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            ) : null}

            <form onSubmit={handleSubmit} className="flex items-end gap-2">
              <label htmlFor="praxia-chat-input" className="sr-only">
                Mensagem para a PraxIA
              </label>
              <textarea
                id="praxia-chat-input"
                ref={inputRef}
                rows={1}
                value={conversation.draft}
                maxLength={MAX_MESSAGE_LENGTH}
                disabled={conversation.isSending}
                onChange={(e) => conversation.setDraft(e.target.value)}
                onKeyDown={handleKeyDown}
                onFocus={() => {
                  window.setTimeout(() => {
                    inputRef.current?.scrollIntoView({ block: 'nearest' });
                  }, 120);
                }}
                placeholder="Pergunte sobre seu dia ou peça para anotar..."
                className="min-h-11 max-h-32 min-w-0 flex-1 resize-none overflow-y-auto rounded-xl border border-input bg-background/75 px-3.5 py-2.5 text-base leading-6 text-foreground placeholder:text-muted-foreground [scrollbar-width:none] [&::-webkit-scrollbar]:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ai disabled:opacity-60 sm:text-sm sm:leading-5"
              />
              <Button
                type="submit"
                variant="ai"
                shape="pill"
                disabled={!conversation.canSend}
                aria-label="Enviar mensagem"
                className="praxis-interactive h-11 min-h-11 min-w-11 shrink-0 px-4 font-semibold active:scale-[0.97] motion-reduce:active:scale-100"
              >
                <SendHorizontal className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">Enviar</span>
              </Button>
            </form>

            {conversation.draft.length >= 850 ? (
              <p className="mt-1.5 text-right text-xs tabular-nums text-muted-foreground">
                {conversation.draft.length} de {MAX_MESSAGE_LENGTH} caracteres
              </p>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
