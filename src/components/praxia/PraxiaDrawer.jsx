import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useReducedMotion } from 'framer-motion';
import { Maximize2, RotateCcw, SendHorizontal, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { StatusBadge } from '@/components/shared/StatusBadge';
import PraxiaMascot from './PraxiaMascot';
import PraxiaChatMessage from './PraxiaChatMessage';
import PraxiaThinking from './PraxiaThinking';
import PraxiaUnavailableState from './PraxiaUnavailableState';
import { usePraxiaAccess } from '@/hooks/usePraxiaAccess';
import { usePraxiaConversation } from '@/hooks/usePraxiaConversation';
import { MAX_MESSAGE_LENGTH } from '@/lib/praxiaChat';
import { buildPraxiaQuestionChips } from '@/lib/praxiaChips';

const MASCOT_STATUS_LABEL = {
  parado: 'Pronta para ajudar com sua rotina',
  pensando: 'Pensando na resposta...',
  comemorando: 'Ação concluída com sucesso',
};

/**
 * Gaveta de conversa da PraxIA acessível em toda tela autenticada.
 * Exibe o mascote grande no topo com os estados parado, pensando e comemorando (1,5 s).
 */
export default function PraxiaDrawer({ open, onClose, onMascotStateChange = null, openerRef = null }) {
  const reduced = Boolean(useReducedMotion());
  const praxiaAccess = usePraxiaAccess();
  const questionChips = useMemo(
    () => buildPraxiaQuestionChips({ user: praxiaAccess.user, enabledModules: praxiaAccess.enabledModules }),
    [praxiaAccess.user, praxiaAccess.enabledModules],
  );
  const conversation = usePraxiaConversation({
    enabled: open && praxiaAccess.allowed,
    onMascotStateChange,
  });

  const returnFocusRef = useRef(null);
  const inputRef = useRef(null);
  const scrollRef = useRef(null);
  const prevOpenRef = useRef(false);

  // Recarrega o histórico salvo na conta sempre que a gaveta abre.
  useEffect(() => {
    if (open && !prevOpenRef.current) {
      conversation.syncHistory();
    }
    prevOpenRef.current = open;
  }, [open, conversation]);

  // Auto-ajusta a altura do campo de mensagem até ~4 linhas.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, [conversation.draft]);

  // Mantém a última resposta visível ao final da conversa.
  useEffect(() => {
    if (!open) return undefined;
    const container = scrollRef.current;
    if (!container) return undefined;
    const frame = window.requestAnimationFrame(() => {
      container.scrollTo({
        top: container.scrollHeight,
        behavior: reduced ? 'auto' : 'smooth',
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, conversation.messages, conversation.isSending, reduced]);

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

  const statusText = praxiaAccess.allowed
    ? (MASCOT_STATUS_LABEL[conversation.mascotState] || MASCOT_STATUS_LABEL.parado)
    : 'Recurso indisponível nesta conta';

  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <SheetContent
        side="right"
        hideClose
        data-testid="praxia-drawer"
        onOpenAutoFocus={(event) => {
          returnFocusRef.current = openerRef?.current || document.activeElement;
          if (praxiaAccess.allowed && inputRef.current) {
            event.preventDefault();
            inputRef.current.focus();
          }
        }}
        onCloseAutoFocus={(event) => {
          const opener = openerRef?.current || returnFocusRef.current;
          if (opener && opener.isConnected && typeof opener.focus === 'function') {
            event.preventDefault();
            opener.focus();
          }
        }}
        className="praxis-ai-panel flex h-full w-full max-w-md flex-col gap-0 overflow-hidden border-l border-ai/25 bg-card p-0 shadow-elev-3 sm:max-w-md"
      >
        <header className="shrink-0 border-b border-border/80 px-4 py-3.5 sm:px-5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-3.5">
              <div className="flex h-[76px] w-[76px] shrink-0 items-center justify-center rounded-2xl border border-ai/30 bg-background/70">
                <PraxiaMascot
                  data-testid="praxia-drawer-mascot"
                  estado={conversation.mascotState}
                  tamanho={68}
                />
              </div>
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <SheetTitle className="praxis-title text-lg font-semibold leading-tight text-foreground">
                    PraxIA
                  </SheetTitle>
                  {praxiaAccess.allowed && conversation.usageText ? (
                    <StatusBadge
                      tone={conversation.currentUsage?.used_today >= conversation.currentUsage?.limit_today ? 'warning' : 'ai'}
                      className="tabular-nums"
                    >
                      {conversation.usageText}
                    </StatusBadge>
                  ) : null}
                </div>
                <SheetDescription className="text-xs leading-snug text-muted-foreground">
                  {statusText}
                </SheetDescription>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {praxiaAccess.allowed && conversation.messages.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    conversation.clearConversation();
                    inputRef.current?.focus();
                  }}
                  aria-label="Nova conversa"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-white/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : null}
              <Link
                to="/praxis-ia"
                onClick={onClose}
                aria-label="Abrir PraxIA em tela cheia"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-white/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Maximize2 className="h-4 w-4" aria-hidden="true" />
              </Link>
              <SheetClose
                aria-label="Fechar"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-white/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </SheetClose>
            </div>
          </div>
        </header>

        <div
          ref={scrollRef}
          className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 py-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:px-5"
        >
          {!praxiaAccess.allowed ? (
            <PraxiaUnavailableState reason={praxiaAccess.reason} onNavigate={onClose} />
          ) : conversation.messages.length === 0 && !conversation.isSending ? (
            <div className="space-y-4">
              <div className="rounded-2xl border border-ai/20 bg-background/55 p-4">
                <p className="text-sm font-medium text-foreground">
                  O que vamos conferir agora?
                </p>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  Pergunte sobre seus hábitos, tarefas, foco e agenda. Ações que mudam dados importantes só rodam depois do seu toque em Confirmar.
                </p>
              </div>

              <div
                data-testid="praxia-drawer-chips"
                role="group"
                aria-label="Perguntas prontas da PraxIA"
                className="flex flex-wrap gap-2"
              >
                {questionChips.map((chip) => (
                  <Button
                    key={chip.id}
                    type="button"
                    data-praxia-chip={chip.id}
                    variant={chip.featured ? 'ai' : 'subtle'}
                    shape="pill"
                    onClick={() => handleShortcutClick(chip)}
                    className="praxis-interactive h-auto min-h-11 max-w-full whitespace-normal px-3.5 py-2 text-left text-xs font-medium leading-snug active:scale-[0.97] motion-reduce:active:scale-100"
                  >
                    <span>{chip.label}</span>
                  </Button>
                ))}
              </div>
            </div>
          ) : (
            <div
              data-testid="praxia-drawer-thread"
              aria-live="polite"
              aria-relevant="additions text"
              aria-busy={conversation.isSending}
              className="flex min-w-0 flex-col gap-3.5 pb-1"
            >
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
        </div>

        {praxiaAccess.allowed ? (
          <footer className="shrink-0 border-t border-border/80 bg-card/95 px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-5">
            <form onSubmit={handleSubmit} className="flex items-end gap-2">
              <label htmlFor="praxia-drawer-input" className="sr-only">
                Mensagem para a PraxIA
              </label>
              <textarea
                id="praxia-drawer-input"
                data-testid="praxia-drawer-input"
                ref={inputRef}
                rows={1}
                value={conversation.draft}
                maxLength={MAX_MESSAGE_LENGTH}
                disabled={conversation.isSending}
                onChange={(e) => conversation.setDraft(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Pergunte sobre seu dia ou peça para anotar..."
                className="min-h-11 max-h-28 min-w-0 flex-1 resize-none overflow-y-auto rounded-xl border border-input bg-background/75 px-3.5 py-2.5 text-base leading-6 text-foreground placeholder:text-muted-foreground [scrollbar-width:none] [&::-webkit-scrollbar]:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ai disabled:opacity-60 sm:text-sm sm:leading-5"
              />
              <Button
                type="submit"
                variant="ai"
                shape="pill"
                disabled={!conversation.canSend}
                aria-label="Enviar mensagem"
                className="praxis-interactive h-11 min-h-11 min-w-11 shrink-0 px-3.5 font-semibold active:scale-[0.97] motion-reduce:active:scale-100"
              >
                <SendHorizontal className="h-4 w-4" aria-hidden="true" />
              </Button>
            </form>
          </footer>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
