import React, { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Plug } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import AiInitialAvatar from '@/components/connect-ai/AiInitialAvatar';
import {
  CONNECTIONS_COPY,
  copyEndpointText,
  formatConnectionDate,
  formatLastUsed,
  getConnectionDestination,
  getConnectionHost,
  isConnectionUnverified,
  shouldHideConnectionsCard,
} from '@/components/connect-ai/connectionsLogic';
import { fortalezaStamp } from '@/lib/financeClock';
import { useAuth } from '@/lib/AuthContext';

const QUERY_KEY = ['oauth', 'connections'];

export default function AiConnectionsCard() {
  const { user } = useAuth();
  // Só chama /api/oauth/connections quando a conta pode conectar IA (evita 404/403 no console).
  const canConnect = Boolean(user?.mcp_enabled);
  const queryClient = useQueryClient();
  const endpointInputRef = useRef(null);
  const [copied, setCopied] = useState(false);
  const [copyNotice, setCopyNotice] = useState('');
  const [pendingDisconnect, setPendingDisconnect] = useState(null);
  const [disconnectNotice, setDisconnectNotice] = useState('');
  const [disconnectError, setDisconnectError] = useState('');

  const connectionsQuery = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => praxisApi.oauth.listConnections(),
    retry: false,
    enabled: canConnect,
  });

  const disconnectMutation = useMutation({
    mutationFn: (connection) => praxisApi.oauth.disconnect(connection.client_id),
    onSuccess: (_data, target) => {
      setDisconnectError('');
      setDisconnectNotice(CONNECTIONS_COPY.disconnectedNotice(target.name));
      queryClient.setQueryData(QUERY_KEY, (current) => {
        if (!current || !Array.isArray(current.connections)) return current;
        return {
          ...current,
          connections: current.connections.filter((item) => item.client_id !== target.client_id),
        };
      });
    },
    onError: () => {
      setDisconnectError(CONNECTIONS_COPY.disconnectError);
    },
  });

  if (!canConnect || connectionsQuery.isLoading) {
    return null;
  }

  if (connectionsQuery.isError) {
    if (shouldHideConnectionsCard(connectionsQuery.error)) {
      return null;
    }

    return (
      <section id="settings-conexoes-ia" aria-labelledby="titulo-conexoes-ia" className="scroll-mt-20 space-y-4">
        <Card className="praxis-ai-panel min-w-0">
          <CardHeader className="pb-3">
            <h2 id="titulo-conexoes-ia" className="praxis-card-title flex items-center gap-2 text-base leading-tight text-foreground">
              <Plug className="h-4 w-4 shrink-0 text-ai-foreground" aria-hidden="true" />
              <span>{CONNECTIONS_COPY.title}</span>
            </h2>
          </CardHeader>
          <CardContent>
            <div
              role="alert"
              className="flex flex-col gap-3 rounded-xl border border-warning/35 bg-warning/[0.08] p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <p className="text-sm font-medium text-warning-foreground">{CONNECTIONS_COPY.loadError}</p>
              <Button
                type="button"
                variant="outline"
                shape="pill"
                disabled={connectionsQuery.isFetching}
                onClick={() => connectionsQuery.refetch()}
                className="praxis-touch-target w-full shrink-0 border-warning/40 px-4 text-foreground hover:bg-warning/15 sm:w-auto"
              >
                {CONNECTIONS_COPY.retryButton}
              </Button>
            </div>
          </CardContent>
        </Card>
      </section>
    );
  }

  if (!connectionsQuery.data) {
    return null;
  }

  const endpoint = String(connectionsQuery.data.endpoint || '').trim();
  const connections = Array.isArray(connectionsQuery.data.connections)
    ? connectionsQuery.data.connections
    : [];

  const handleCopyEndpoint = async () => {
    if (!endpoint) return;
    const result = await copyEndpointText(endpoint, {
      clipboard: typeof navigator !== 'undefined' ? navigator.clipboard : null,
      inputEl: endpointInputRef.current,
      execCommand: typeof document !== 'undefined' ? (cmd) => document.execCommand?.(cmd) : null,
    });
    if (result.copied) {
      setCopied(true);
      setCopyNotice(CONNECTIONS_COPY.copiedNotice);
    } else {
      setCopied(false);
      setCopyNotice('');
    }
  };

  return (
    <section id="settings-conexoes-ia" aria-labelledby="titulo-conexoes-ia" className="scroll-mt-20 space-y-4">
      <Card className="praxis-ai-panel min-w-0">
        <CardHeader className="space-y-1.5 pb-4">
          <h2 id="titulo-conexoes-ia" className="praxis-card-title flex items-center gap-2 text-base leading-tight text-foreground">
            <Plug className="h-4 w-4 shrink-0 text-ai-foreground" aria-hidden="true" />
            <span>{CONNECTIONS_COPY.title}</span>
          </h2>
          <p className="text-sm leading-relaxed text-muted-foreground [text-wrap:pretty]">
            {CONNECTIONS_COPY.description}
          </p>
        </CardHeader>

        <CardContent className="space-y-5">
          {/* Endereço MCP + botão de cópia com plano B por seleção */}
          <div className="space-y-2.5 rounded-xl border border-ai/20 bg-background/45 p-4">
            <Label htmlFor="ai-connections-endpoint" className="text-xs font-medium text-secondary-foreground sm:text-sm">
              {CONNECTIONS_COPY.endpointLabel}
            </Label>
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <Input
                id="ai-connections-endpoint"
                ref={endpointInputRef}
                type="text"
                readOnly
                value={endpoint}
                onFocus={(e) => e.target.select()}
                className="h-11 min-w-0 flex-1 bg-background/80 font-mono text-xs text-foreground sm:text-sm"
              />
              <Button
                type="button"
                shape="pill"
                disabled={!endpoint}
                onClick={handleCopyEndpoint}
                className="praxis-touch-target w-full shrink-0 px-4 font-semibold sm:w-auto"
              >
                {copied ? (
                  <Check className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Copy className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{CONNECTIONS_COPY.copyButton}</span>
              </Button>
            </div>
            <p
              role="status"
              aria-live="polite"
              data-testid="ai-endpoint-copy-status"
              className={copyNotice ? 'text-xs font-medium text-success-foreground' : 'sr-only'}
            >
              {copyNotice}
            </p>
          </div>

          {/* Passos de conexão */}
          <div className="space-y-2.5">
            <h3 className="text-sm font-semibold text-foreground">{CONNECTIONS_COPY.stepsTitle}</h3>
            <ol className="space-y-2 rounded-xl border border-white/[0.07] bg-background/35 p-3.5">
              {CONNECTIONS_COPY.steps.map((step, index) => (
                <li key={step} className="flex items-start gap-2.5 text-sm leading-relaxed text-secondary-foreground">
                  <span
                    aria-hidden="true"
                    className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ai/15 text-xs font-semibold tabular-nums text-ai-foreground"
                  >
                    {index + 1}
                  </span>
                  <span className="min-w-0">{step}</span>
                </li>
              ))}
            </ol>
          </div>

          {/* Aviso pós-desconexão e erro de ação */}
          <p
            role="status"
            aria-live="polite"
            data-testid="ai-disconnect-status"
            className={
              disconnectNotice
                ? 'rounded-xl border border-success/30 bg-success/10 px-3.5 py-2.5 text-sm font-medium text-success-foreground'
                : 'sr-only'
            }
          >
            {disconnectNotice}
          </p>

          {disconnectError ? (
            <div
              role="alert"
              className="rounded-xl border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-sm text-foreground"
            >
              {disconnectError}
            </div>
          ) : null}

          {/* Lista de IAs conectadas ou estado vazio */}
          {connections.length === 0 ? (
            <p
              data-testid="ai-connections-empty"
              className="rounded-xl border border-dashed border-border/70 bg-background/35 px-4 py-5 text-sm leading-relaxed text-muted-foreground"
            >
              {CONNECTIONS_COPY.empty}
            </p>
          ) : (
            <ul
              data-testid="ai-connections-list"
              className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-background/35"
            >
              {connections.map((conn) => {
                const connectedDate = formatConnectionDate(conn.created_at);
                const connectedStamp = fortalezaStamp(conn.created_at);
                const lastUsed = formatLastUsed(conn.last_used_at);
                const lastUsedStamp = fortalezaStamp(conn.last_used_at);
                const host = getConnectionHost(conn);
                const destinationText = getConnectionDestination(conn);
                const isMonospaceTarget = Boolean(host) || conn.destination?.kind !== 'loopback';
                const unverified = isConnectionUnverified(conn);

                return (
                  <li
                    key={conn.client_id}
                    data-client-id={conn.client_id}
                    className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center">
                      <AiInitialAvatar name={conn.name} size="sm" className="mt-0.5 sm:mt-0" />
                      <p className="min-w-0 flex-1 text-sm leading-relaxed tabular-nums text-muted-foreground [overflow-wrap:anywhere]">
                        <span className="font-medium text-foreground">{conn.name}</span>
                        {unverified ? (
                          <>
                            {' '}
                            <span
                              data-testid="connection-unverified-badge"
                              className="inline-flex items-center gap-1.5 align-middle rounded-full border border-warning/35 bg-warning/12 px-2 py-0.5 text-xs font-medium leading-4 text-warning-foreground"
                            >
                              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning" aria-hidden="true" />
                              <span>{CONNECTIONS_COPY.unverifiedBadge}</span>
                            </span>
                          </>
                        ) : null}
                        {destinationText ? (
                          <>
                            {' · '}
                            <span
                              data-testid={host ? 'connection-host' : 'connection-destination'}
                              className={
                                isMonospaceTarget
                                  ? 'font-mono text-xs text-secondary-foreground [overflow-wrap:anywhere]'
                                  : 'text-secondary-foreground [overflow-wrap:anywhere]'
                              }
                            >
                              {destinationText}
                            </span>
                          </>
                        ) : null}
                        {connectedDate ? (
                          <>
                            {' · conectada em '}
                            <time
                              dateTime={conn.created_at}
                              title={connectedStamp ? `Em ${connectedStamp} (America/Fortaleza)` : undefined}
                              className="tabular-nums"
                            >
                              {connectedDate}
                            </time>
                          </>
                        ) : null}
                        {conn.last_used_at ? (
                          <>
                            {' · último uso '}
                            <time
                              dateTime={conn.last_used_at}
                              title={lastUsedStamp ? `Em ${lastUsedStamp} (America/Fortaleza)` : undefined}
                              className="tabular-nums"
                            >
                              {lastUsed}
                            </time>
                          </>
                        ) : (
                          <span>{` · ${lastUsed}`}</span>
                        )}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        shape="pill"
                        disabled={disconnectMutation.isPending}
                        onClick={() => {
                          setDisconnectError('');
                          setPendingDisconnect(conn);
                        }}
                        className="praxis-touch-target w-full border-destructive/30 px-4 text-xs font-medium text-destructive hover:bg-destructive/10 sm:w-auto"
                      >
                        {CONNECTIONS_COPY.disconnectButton}
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Confirmação de desconexão no diálogo do próprio app */}
      <AlertDialog
        open={Boolean(pendingDisconnect)}
        onOpenChange={(isOpen) => {
          if (!isOpen) setPendingDisconnect(null);
        }}
      >
        <AlertDialogContent className="max-w-[calc(100vw-2rem)] rounded-2xl border-white/10 sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pendingDisconnect
                ? CONNECTIONS_COPY.confirmTitle(pendingDisconnect.name)
                : CONNECTIONS_COPY.disconnectButton}
            </AlertDialogTitle>
            <AlertDialogDescription>{CONNECTIONS_COPY.confirmBody}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:gap-0">
            <AlertDialogCancel className="h-11 min-h-11 min-w-11 rounded-full">
              {CONNECTIONS_COPY.cancelButton}
            </AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({
                variant: 'destructive',
                shape: 'pill',
                className: 'h-11 min-h-11 min-w-11 font-semibold',
              })}
              onClick={() => {
                const target = pendingDisconnect;
                setPendingDisconnect(null);
                if (target) disconnectMutation.mutate(target);
              }}
            >
              {CONNECTIONS_COPY.disconnectButton}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
