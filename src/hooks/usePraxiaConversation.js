import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { praxisApi } from '@/api/praxisClient';
import { useAuth } from '@/lib/AuthContext';
import { buildSectionRead } from '@/lib/readState';
import {
  MAX_MESSAGE_LENGTH,
  buildRequestHistory,
  clearChatHistory,
  formatChatError,
  formatUsageCounter,
  loadChatHistory,
  sanitizeChatActions,
  saveChatHistory,
} from '@/lib/praxiaChat';
import {
  PRAXIA_CELEBRATION_MS,
  computePraxiaMascotState,
  shouldCelebrateActionConfirm,
} from '@/lib/praxiaPresence';

export const PRAXIA_USAGE_QUERY_KEY = ['praxia', 'usage'];

function nextMessageId(prefix = 'msg') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function usePraxiaConversation({ enabled = true, onMascotStateChange = null } = {}) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const accountKey = useMemo(() => String(user?.id || user?.username || ''), [user?.id, user?.username]);

  const [messages, setMessages] = useState(() => loadChatHistory(accountKey));
  const [loadedAccount, setLoadedAccount] = useState(accountKey);
  const [draft, setDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [busyActionMap, setBusyActionMap] = useState({});
  const [celebrating, setCelebrating] = useState(false);
  const [liveUsage, setLiveUsage] = useState(null);

  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const sendingRef = useRef(false);
  const celebrateTimerRef = useRef(null);

  // Troca de conta na sessão: recarrega apenas o histórico desta conta.
  if (loadedAccount !== accountKey) {
    setLoadedAccount(accountKey);
    setMessages(loadChatHistory(accountKey));
    setLiveUsage(null);
    setCelebrating(false);
  }

  useEffect(() => () => {
    if (celebrateTimerRef.current) window.clearTimeout(celebrateTimerRef.current);
  }, []);

  // Persiste histórico desta conta em sessionStorage.
  useEffect(() => {
    if (!accountKey) return;
    saveChatHistory(accountKey, messages);
  }, [accountKey, messages]);

  const syncHistory = useCallback(() => {
    if (!accountKey) return;
    setMessages(loadChatHistory(accountKey));
  }, [accountKey]);

  const triggerCelebration = useCallback(() => {
    setCelebrating(true);
    if (celebrateTimerRef.current) window.clearTimeout(celebrateTimerRef.current);
    celebrateTimerRef.current = window.setTimeout(() => {
      setCelebrating(false);
      celebrateTimerRef.current = null;
    }, PRAXIA_CELEBRATION_MS);
  }, []);

  const usageQuery = useQuery({
    queryKey: PRAXIA_USAGE_QUERY_KEY,
    queryFn: ({ signal }) => praxisApi.praxia.usage(signal),
    enabled: Boolean(enabled && accountKey),
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 30_000,
  });

  const usageRead = buildSectionRead([usageQuery]);
  const currentUsage = liveUsage || usageQuery.data || null;
  const usageText = formatUsageCounter(currentUsage);

  const invalidateAfterDone = useCallback((actions) => {
    if (!actions.some((a) => a.status === 'done')) return;
    queryClient.invalidateQueries({ queryKey: ['tasks'] });
    queryClient.invalidateQueries({ queryKey: ['habits'] });
    queryClient.invalidateQueries({ queryKey: ['habitLogs'] });
    queryClient.invalidateQueries({ queryKey: ['dayStreak'] });
    queryClient.invalidateQueries({ queryKey: PRAXIA_USAGE_QUERY_KEY });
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
        queryClient.setQueryData(PRAXIA_USAGE_QUERY_KEY, (prev) => ({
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
        queryClient.setQueryData(PRAXIA_USAGE_QUERY_KEY, (prev) => ({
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
      if (shouldCelebrateActionConfirm({ decision, actions })) {
        triggerCelebration();
      }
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
  }, [busyActionMap, invalidateAfterDone, queryClient, triggerCelebration]);

  const clearConversation = useCallback(() => {
    clearChatHistory(accountKey);
    setMessages([]);
    setDraft('');
    setCelebrating(false);
  }, [accountKey]);

  const isConfirming = Object.keys(busyActionMap).length > 0;
  const mascotState = computePraxiaMascotState({
    isSending,
    isConfirming,
    celebrating,
  });

  useEffect(() => {
    onMascotStateChange?.(mascotState);
  }, [mascotState, onMascotStateChange]);

  const lastMessage = messages[messages.length - 1] || null;
  const avatarState = isSending
    ? 'pensando'
    : isConfirming
      ? 'executando'
      : celebrating
        ? 'concluido'
        : lastMessage?.isError
          ? 'erro'
          : lastMessage?.route === 'limit'
            ? 'atencao'
            : lastMessage?.role === 'assistant'
              ? 'concluido'
              : 'disponivel';

  return {
    accountKey,
    messages,
    draft,
    setDraft,
    isSending,
    isConfirming,
    busyActionMap,
    currentUsage,
    usageText,
    usageRead,
    mascotState,
    avatarState,
    canSend: draft.trim().length > 0 && !isSending,
    sendMessage,
    handleActionDecision,
    clearConversation,
    syncHistory,
  };
}
