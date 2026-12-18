import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useReducedMotion } from 'framer-motion';
import {
  Mic,
  Plug,
  RotateCcw,
  SendHorizontal,
  Sparkles,
} from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { useAuth } from '@/lib/AuthContext';
import { isDemoUser } from '@/lib/demoUser';
import PraxiaAvatar, { praxiaStateLabel } from '@/components/praxia/PraxiaAvatar';
import PraxiaChatMessage from '@/components/praxia/PraxiaChatMessage';
import PraxiaThinking from '@/components/praxia/PraxiaThinking';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Button } from '@/components/ui/button';
import {
  MAX_MESSAGE_LENGTH,
  PRAXIA_SHORTCUTS,
  buildRequestHistory,
  clearChatHistory,
  formatChatError,
  formatUsageCounter,
  loadChatHistory,
  sanitizeChatActions,
  saveChatHistory,
} from '@/lib/praxiaChat';
import { cn } from '@/lib/utils';

const USAGE_QUERY_KEY = ['praxia', 'usage'];

function nextMessageId(prefix = 'msg') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export default function PraxisIa() {
  const { user } = useAuth();
  const isDemo = isDemoUser(user);
  const queryClient = useQueryClient();
  const reduced = Boolean(useReducedMotion());
  const accountKey = useMemo(() => String(user?.id || user?.username || ''), [user?.id, user?.username]);

  const [messages, setMessages] = useState(() => loadChatHistory(accountKey));
  const [loadedAccount, setLoadedAccount] = useState(accountKey);
  const [draft, setDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [busyActionMap, setBusyActionMap] = useState({});
  const [liveUsage, setLiveUsage] = useState(null);
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  const inputRef = useRef(null);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const sendingRef = useRef(false);

  // Troca de conta na sessão: recarrega apenas o histórico desta conta.
  if (loadedAccount !== accountKey) {
    setLoadedAccount(accountKey);
    setMessages(loadChatHistory(accountKey));
    setLiveUsage(null);
  }

  // Persiste histórico desta conta em sessionStorage.
  useEffect(() => {
    if (!accountKey) return;
    saveChatHistory(accountKey, messages);
  }, [accountKey, messages]);

  // Lê o medidor diário da conta ao abrir a tela.
  const usageQuery = useQuery({
    queryKey: USAGE_QUERY_KEY,
    queryFn: ({ signal }) => praxisApi.praxia.usage(signal),
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 30_000,
  });

  const currentUsage = liveUsage || usageQuery.data || null;
  const usageText = formatUsageCounter(currentUsage);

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
  }, [draft]);

  // Rola até o fim do documento para que a última fala e qualquer cartão fiquem acima do campo fixo.
  useEffect(() => {
    if (messages.length === 0 && !isSending) return;
    const frame = window.requestAnimationFrame(() => {
      window.scrollTo({
        top: document.documentElement.scrollHeight,
        behavior: reduced ? 'auto' : 'smooth',
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [messages, isSending, reduced]);

  const invalidateAfterDone = useCallback((actions) => {
    if (!actions.some((a) => a.status === 'done')) return;
    queryClient.invalidateQueries({ queryKey: ['tasks'] });
    queryClient.invalidateQueries({ queryKey: ['habits'] });
    queryClient.invalidateQueries({ queryKey: ['habitLogs'] });
    queryClient.invalidateQueries({ queryKey: ['dayStreak'] });
    queryClient.invalidateQueries({ queryKey: USAGE_QUERY_KEY });
  }, [queryClient]);

  const sendMessage = useCallback(async (rawText, options = null) => {
    const clean = String(rawText || '').trim();
    if (!clean || sendingRef.current) return;

    const clipped = clean.slice(0, MAX_MESSAGE_LENGTH);
    const requestClean = typeof options?.requestText === 'string' && options.requestText.trim()
      ? options.requestText.trim()
      : clipped;
    const requestClipped = requestClean.slice(0, MAX_MESSAGE_LENGTH);
    const historyToSend = buildRequestHistory(messagesRef.current);

    const userMsg = {
      id: nextMessageId('u'),
      role: 'user',
      text: clipped,
      createdAt: new Date().toISOString(),
    };

    sendingRef.current = true;
    setIsSending(true);
    setDraft('');
    setMessages((prev) => [...prev, userMsg]);

    try {
      const payload = {
        message: requestClipped,
        ...(historyToSend.length > 0 ? { history: historyToSend } : {}),
      };
      const data = await praxisApi.praxia.chat(payload);
      const actions = sanitizeChatActions(data?.actions);

      if (data?.usage && typeof data.usage === 'object') {
        setLiveUsage(data.usage);
        queryClient.setQueryData(USAGE_QUERY_KEY, (prev) => ({
          ...(prev || {}),
          ...data.usage,
        }));
      }

      const assistantMsg = {
        id: nextMessageId('a'),
        role: 'assistant',
        text: typeof data?.reply === 'string' && data.reply.trim()
          ? data.reply
          : 'Pronto.',
        route: typeof data?.route === 'string' ? data.route : 'chat',
        actions,
        ...(data?.route === 'local' && data?.facts && typeof data.facts === 'object'
          ? { facts: data.facts }
          : {}),
        ...(data?.usage && typeof data.usage === 'object' ? { usage: data.usage } : {}),
        retryMessage: clipped,
        ...(requestClipped !== clipped ? { retryRequestText: requestClipped } : {}),
        createdAt: new Date().toISOString(),
      };

      setMessages((prev) => [...prev, assistantMsg]);
      invalidateAfterDone(actions);
    } catch (err) {
      const errorMsg = {
        id: nextMessageId('e'),
        role: 'assistant',
        text: formatChatError(err),
        actions: [],
        isError: true,
        retryMessage: clipped,
        ...(requestClipped !== clipped ? { retryRequestText: requestClipped } : {}),
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, errorMsg]);
    } finally {
      sendingRef.current = false;
      setIsSending(false);
    }
  }, [invalidateAfterDone, queryClient]);

  const handleActionDecision = useCallback(async (sourceMessageId, action, decision) => {
    const actionId = action?.action_id;
    if (!actionId) return;
    if (busyActionMap[actionId]) return;

    setBusyActionMap((prev) => ({ ...prev, [actionId]: decision }));

    try {
      const data = await praxisApi.praxia.chat({
        confirm: {
          action_id: actionId,
          decision,
        },
      });
      const actions = sanitizeChatActions(data?.actions);

      if (data?.usage && typeof data.usage === 'object') {
        setLiveUsage(data.usage);
        queryClient.setQueryData(USAGE_QUERY_KEY, (prev) => ({
          ...(prev || {}),
          ...data.usage,
        }));
      }

      const resolvedTag = decision === 'cancel' ? 'canceled' : 'confirmed';
      const assistantMsg = {
        id: nextMessageId('c'),
        role: 'assistant',
        text: typeof data?.reply === 'string' && data.reply.trim()
          ? data.reply
          : decision === 'cancel'
            ? 'Ação cancelada.'
            : 'Pronto, ação confirmada.',
        route: typeof data?.route === 'string' ? data.route : 'confirm',
        actions,
        ...(data?.usage && typeof data.usage === 'object' ? { usage: data.usage } : {}),
        createdAt: new Date().toISOString(),
      };

      setMessages((prev) => [
        ...prev.map((m) => (
          m.id === sourceMessageId
            ? { ...m, resolvedActionIds: { ...(m.resolvedActionIds || {}), [actionId]: resolvedTag } }
            : m
        )),
        assistantMsg,
      ]);
      invalidateAfterDone(actions);
    } catch (err) {
      const isExpiredError = err?.status === 404 || err?.body?.code === 'action_not_found';
      const errorMsg = {
        id: nextMessageId('e'),
        role: 'assistant',
        text: formatChatError(err),
        actions: [],
        isError: true,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [
        ...prev.map((m) => (
          m.id === sourceMessageId && isExpiredError
            ? { ...m, resolvedActionIds: { ...(m.resolvedActionIds || {}), [actionId]: 'expired' } }
            : m
        )),
        errorMsg,
      ]);
    } finally {
      setBusyActionMap((prev) => {
        const next = { ...prev };
        delete next[actionId];
        return next;
      });
    }
  }, [busyActionMap, invalidateAfterDone, queryClient]);

  const handleShortcutClick = useCallback((shortcut) => {
    if (shortcut.mode === 'prefill') {
      setDraft(shortcut.text);
      window.requestAnimationFrame(() => {
        const el = inputRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(shortcut.text.length, shortcut.text.length);
      });
      return;
    }
    sendMessage(shortcut.text);
  }, [sendMessage]);

  const handleClearConversation = () => {
    clearChatHistory(accountKey);
    setMessages([]);
    setDraft('');
    inputRef.current?.focus();
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    sendMessage(draft);
  };

  const handleKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendMessage(draft);
    }
  };

  const lastMessage = messages[messages.length - 1] || null;
  const hasBusyAction = Object.keys(busyActionMap).length > 0;
  const avatarState = isSending
    ? 'pensando'
    : hasBusyAction
      ? 'executando'
      : lastMessage?.isError
        ? 'erro'
        : lastMessage?.route === 'limit'
          ? 'atencao'
          : lastMessage?.role === 'assistant'
            ? 'concluido'
            : 'disponivel';

  const canSend = draft.trim().length > 0 && !isSending;
  const limitReached = currentUsage?.limit_today != null && currentUsage.used_today >= currentUsage.limit_today;

  return (
    <div className="praxis-page flex min-h-[calc(100dvh-11.5rem)] max-w-4xl flex-col gap-4 space-y-0 lg:min-h-[calc(100dvh-8rem)]">
      {/* Cabeçalho compacto da praxIA */}
      <header className="praxis-ai-panel min-w-0 rounded-2xl p-3.5 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <PraxiaAvatar state={avatarState} size="md" showStatusDot />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="praxis-kicker text-ai-foreground">
                  praxIA · {praxiaStateLabel(avatarState)}
                </p>
                {usageText ? (
                  <StatusBadge
                    tone={currentUsage?.used_today >= currentUsage?.limit_today ? 'warning' : 'ai'}
                    data-testid="praxia-usage-counter"
                    className="tabular-nums"
                  >
                    {usageText}
                  </StatusBadge>
                ) : null}
              </div>
              <h1 className="praxis-title mt-0.5 text-2xl font-bold leading-[1.12] sm:text-3xl">
                Praxis IA
              </h1>
            </div>
          </div>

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
            {messages.length > 0 ? (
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
        </div>
      </header>

      {/* Área principal da conversa */}
      <section
        aria-label="Conversa com a praxIA"
        aria-live="polite"
        aria-relevant="additions text"
        aria-busy={isSending}
        className={cn(
          'flex min-w-0 flex-1 flex-col gap-4',
          isDemo && messages.length === 0 && !isSending ? 'pb-40 lg:pb-2' : 'pb-2',
        )}
      >
        {messages.length === 0 && !isSending ? (
          <div className="flex flex-col items-center rounded-2xl border border-ai/20 bg-card/65 px-4 py-5 text-center sm:my-auto sm:px-8 sm:py-9">
            <div className="praxis-empty-medal mb-3 h-11 w-11 sm:mb-4 sm:h-14 sm:w-14" data-tone="ai">
              <Sparkles className="h-5 w-5 text-ai-foreground sm:h-6 sm:w-6" aria-hidden="true" />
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
              {PRAXIA_SHORTCUTS.map((shortcut) => (
                <Button
                  key={shortcut.id}
                  type="button"
                  variant={shortcut.featured ? 'ai' : 'subtle'}
                  shape="pill"
                  onClick={() => handleShortcutClick(shortcut)}
                  className="praxis-interactive min-h-11 max-w-full px-3.5 text-xs font-medium active:scale-[0.97] motion-reduce:active:scale-100 sm:px-4 sm:text-sm"
                >
                  <span className="truncate">{shortcut.label}</span>
                </Button>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 flex-col gap-3.5 pb-2" data-testid="praxia-thread">
            {messages.map((msg) => (
              <PraxiaChatMessage
                key={msg.id}
                message={msg}
                busyActionMap={busyActionMap}
                onConfirmAction={(msgId, act) => handleActionDecision(msgId, act, 'confirm')}
                onCancelAction={(msgId, act) => handleActionDecision(msgId, act, 'cancel')}
                onRetryMessage={(text) => sendMessage(text, msg.retryRequestText ? { requestText: msg.retryRequestText } : null)}
              />
            ))}
            {isSending ? <PraxiaThinking /> : null}
          </div>
        )}
      </section>

      {/* Barra fixa inferior da conversa: respeita barra móvel e teclado virtual */}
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
      <div
        data-testid="praxia-composer"
        className={cn(
          'sticky z-20 rounded-2xl border border-ai/25 bg-card/95 p-2.5 shadow-elev-2 backdrop-blur-xl sm:p-3',
          keyboardOpen
            ? 'bottom-2'
            : 'bottom-[calc(5.25rem+env(safe-area-inset-bottom))] lg:bottom-4',
        )}
      >
        {messages.length > 0 ? (
          <div
            data-tour="praxia-perguntas"
            role="group"
            aria-label="Atalhos rápidos"
            className="praxis-scroll-x mb-2 flex items-center gap-1.5 pb-0.5"
          >
            {PRAXIA_SHORTCUTS.map((shortcut) => (
              <button
                key={shortcut.id}
                type="button"
                disabled={isSending}
                onClick={() => handleShortcutClick(shortcut)}
                className="praxis-interactive inline-flex min-h-11 shrink-0 items-center rounded-full border border-white/[0.08] bg-background/60 px-3 text-xs font-medium text-secondary-foreground transition-colors duration-150 hover:border-ai/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 motion-reduce:transition-none"
              >
                {shortcut.label}
              </button>
            ))}
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="flex items-end gap-2">
          <label htmlFor="praxia-chat-input" className="sr-only">
            Mensagem para a praxIA
          </label>
          <textarea
            id="praxia-chat-input"
            ref={inputRef}
            rows={1}
            value={draft}
            maxLength={MAX_MESSAGE_LENGTH}
            disabled={isSending}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            onFocus={() => {
              window.setTimeout(() => {
                inputRef.current?.scrollIntoView({ block: 'nearest' });
              }, 120);
            }}
            placeholder="Pergunte sobre seu dia ou peça para anotar..."
            className="min-h-11 max-h-32 min-w-0 flex-1 resize-none rounded-xl border border-input bg-background/75 px-3.5 py-2.5 text-base leading-6 text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ai disabled:opacity-60 sm:text-sm sm:leading-5"
          />
          <Button
            type="submit"
            variant="ai"
            shape="pill"
            disabled={!canSend}
            aria-label="Enviar mensagem"
            className="praxis-interactive h-11 min-h-11 min-w-11 shrink-0 px-4 font-semibold active:scale-[0.97] motion-reduce:active:scale-100"
          >
            <SendHorizontal className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Enviar</span>
          </Button>
        </form>

        {draft.length >= 850 ? (
          <p className="mt-1.5 text-right text-xs tabular-nums text-muted-foreground">
            {draft.length} de {MAX_MESSAGE_LENGTH} caracteres
          </p>
        ) : null}
      </div>
    </div>
  );
}
