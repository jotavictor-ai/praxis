import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { praxisApi, getOfflineStatus, getStaleState, showServerCopy, subscribeStaleState } from '@/api/praxisClient';
import { WifiOff } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { ptBR } from 'date-fns/locale';

// Mounted once in AppLayout, so any screen served from the offline cache warns
// the user instead of showing yesterday's numbers as if they were fresh.
// Two signals: the client telling us it fell back to cache (__stale), and the
// health endpoint / navigator saying the backend is unreachable.
export default function OfflineBanner() {
  const [navigatorOnline, setNavigatorOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [stale, setStale] = useState(() => getStaleState());

  useEffect(() => {
    const onChange = () => setNavigatorOnline(navigator.onLine);
    window.addEventListener('online', onChange);
    window.addEventListener('offline', onChange);
    return () => {
      window.removeEventListener('online', onChange);
      window.removeEventListener('offline', onChange);
    };
  }, []);

  useEffect(() => subscribeStaleState(setStale), []);

  const { isError, error, dataUpdatedAt } = useQuery({
    queryKey: ['health'],
    queryFn: () => praxisApi.health(),
    refetchInterval: 60_000,
    retry: 0,
    staleTime: 30_000,
  });

  const serverError = stale.serverError || error?.kind === 'server';
  const isDown = !navigatorOnline || isError || stale.stale || serverError;
  if (!isDown) return null;

  const syncedAt = stale.cachedAt || dataUpdatedAt || null;
  const lastSync = syncedAt
    ? formatDistanceToNow(syncedAt, { locale: ptBR, addSuffix: true })
    : null;

  const message = !navigatorOnline
    ? 'Você está offline. Mostrando a última cópia local.'
    : serverError
      ? stale.stale ? 'O servidor falhou. Você está vendo uma cópia local salva.' : 'O servidor falhou ao carregar dados.'
      : stale.stale
        ? 'Sem resposta do servidor. Estes dados são de uma cópia local salva.'
        : 'Não foi possível consultar a API.';

  return (
    <div
      role="status"
      className="mb-4 flex min-h-11 flex-wrap items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-300"
    >
      <WifiOff className="h-4 w-4 shrink-0" aria-hidden />
      {/* A frase guarda largura mínima: o link e a hora descem de linha em vez de espremer o texto em uma coluna. */}
      <span className="min-w-0 flex-1 basis-48">{message}</span>
      {serverError && !stale.stale && getOfflineStatus().lastSyncAt && (
        <button type="button" onClick={showServerCopy} className="min-h-11 shrink-0 rounded-md px-2 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">Ver cópia local</button>
      )}
      {lastSync && <span className="shrink-0 opacity-70">salvo {lastSync}</span>}
    </div>
  );
}
