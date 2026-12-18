import React, { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Lock,
  Plug,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { useAuth } from '@/lib/AuthContext';
import { fortalezaStamp } from '@/lib/financeClock';
import { isPlanEnforced } from '@/lib/planAccess';
import { buildSectionRead } from '@/lib/readState';
import { PageHero, PraxisEmptyState } from '@/components/layout/PraxisPage';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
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
  AI_PROVIDERS,
  CONNECTIONS_COPY,
  copyEndpointText,
  formatConnectionDate,
  formatLastUsed,
  formatTestConnectionMessage,
  getConnectionDisplayParts,
  groupConnectionsByProvider,
  isConnectionUnverified,
  resolveConnectionsAccessMode,
  shouldHideConnectionsCard,
  summarizeConnectionCapabilities,
} from '@/components/connect-ai/connectionsLogic';
import { cn } from '@/lib/utils';

const QUERY_KEY = ['oauth', 'connections'];

function ConexoesSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-busy="true" aria-label="Carregando conexões de IA">
      <Skeleton className="h-28 w-full rounded-2xl" />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Skeleton className="h-60 w-full rounded-2xl" />
        <Skeleton className="h-60 w-full rounded-2xl" />
        <Skeleton className="h-60 w-full rounded-2xl" />
        <Skeleton className="h-60 w-full rounded-2xl" />
      </div>
    </div>
  );
}

function ConnectionRow({ conn, disconnecting, onRequestDisconnect }) {
  const connectedDate = formatConnectionDate(conn.created_at);
  const connectedStamp = fortalezaStamp(conn.created_at);
  const lastUsed = formatLastUsed(conn.last_used_at);
  const lastUsedStamp = fortalezaStamp(conn.last_used_at);
  const parts = getConnectionDisplayParts(conn);
  const unverified = isConnectionUnverified(conn);
  const capabilities = summarizeConnectionCapabilities(conn.scopes);

  return (
    <li
      data-client-id={conn.client_id}
      className="flex flex-col gap-3 rounded-xl border border-white/[0.08] bg-background/50 px-3.5 py-3 sm:flex-row sm:items-start sm:justify-between"
    >
      <div className="min-w-0 flex-1 space-y-2">
        <p className="min-w-0 text-sm leading-relaxed tabular-nums text-muted-foreground [overflow-wrap:anywhere]">
          <span className="font-medium text-foreground">{conn.name}</span>
          {unverified ? (
            <>
              {' '}
              <span
                data-testid="connection-unverified-badge"
                className="inline-flex items-center gap-1.5 rounded-full border border-warning/35 bg-warning/12 px-2 py-0.5 align-middle text-xs font-medium leading-4 text-warning-foreground"
              >
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning" aria-hidden="true" />
                <span>{CONNECTIONS_COPY.unverifiedBadge}</span>
              </span>
            </>
          ) : null}
          {parts.hostLabel ? (
            <>
              {' · '}
              <span
                data-testid="connection-host"
                className="font-mono text-xs text-secondary-foreground [overflow-wrap:anywhere]"
              >
                {parts.hostLabel}
              </span>
            </>
          ) : null}
          {parts.destinationLabel ? (
            <>
              {parts.isDifferentHttps && parts.hostLabel ? ' · destino ' : ' · '}
              <span
                data-testid="connection-destination"
                className={cn(
                  '[overflow-wrap:anywhere]',
                  parts.isMonospaceDestination
                    ? 'font-mono text-xs text-secondary-foreground'
                    : 'text-secondary-foreground',
                  parts.isDifferentHttps && 'font-semibold text-warning-foreground',
                )}
              >
                {parts.destinationLabel}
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

        {capabilities.length > 0 ? (
          <div data-testid="connection-capabilities" className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">
              {CONNECTIONS_COPY.capabilitiesLabel}:
            </span>
            {capabilities.map((label) => (
              <span
                key={label}
                className="inline-flex max-w-full items-center rounded-full border border-primary/20 bg-primary/[0.07] px-2.5 py-0.5 text-xs text-secondary-foreground"
              >
                {label}
              </span>
            ))}
          </div>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center">
        <Button
          type="button"
          variant="outline"
          size="sm"
          shape="pill"
          disabled={disconnecting}
          onClick={() => onRequestDisconnect(conn)}
          className="praxis-touch-target w-full border-destructive/30 px-4 text-xs font-medium text-destructive hover:bg-destructive/10 sm:w-auto"
        >
          {CONNECTIONS_COPY.disconnectButton}
        </Button>
      </div>
    </li>
  );
}

function ProviderCard({
  provider,
  connections = [],
  canConnect,
  disconnecting,
  onRequestDisconnect,
}) {
  const connected = canConnect && connections.length > 0;
  const showSteps = canConnect;

  return (
    <Card
      data-testid={`provider-card-${provider.id}`}
      className={cn(
        'praxis-panel flex min-w-0 flex-col',
        connected && 'border-success/30',
      )}
    >
      <CardHeader className="space-y-2.5 pb-3">
        <div className="flex flex-wrap items-start justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-3">
            <AiInitialAvatar name={provider.avatarName} size="sm" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="praxis-card-title text-base leading-tight text-foreground">
                  {provider.name}
                </h2>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {canConnect ? (
              connected ? (
                <StatusBadge tone="success" dot data-testid={`provider-status-${provider.id}`}>
                  {CONNECTIONS_COPY.statusConnected}
                </StatusBadge>
              ) : (
                <StatusBadge tone="neutral" data-testid={`provider-status-${provider.id}`}>
                  {CONNECTIONS_COPY.statusDisconnected}
                </StatusBadge>
              )
            ) : null}
          </div>
        </div>

        <p className="text-sm leading-relaxed text-muted-foreground [text-wrap:pretty]">
          {provider.summary}
        </p>
      </CardHeader>

      <CardContent className="flex flex-1 flex-col justify-between gap-4 pt-1">
        {connected ? (
          <ul className="space-y-2" data-testid={`provider-connections-${provider.id}`}>
            {connections.map((conn) => (
              <ConnectionRow
                key={conn.client_id}
                conn={conn}
                disconnecting={disconnecting}
                onRequestDisconnect={onRequestDisconnect}
              />
            ))}
          </ul>
        ) : null}

        {showSteps ? (
          <div className="space-y-2" data-testid={`provider-steps-${provider.id}`}>
            <p className="text-xs font-semibold text-secondary-foreground">
              {CONNECTIONS_COPY.stepsTitle}
            </p>
            <ol className="space-y-2 rounded-xl border border-white/[0.07] bg-background/35 p-3.5">
              {provider.steps.map((step, idx) => (
                <li
                  key={step}
                  className="flex items-start gap-2.5 text-sm leading-relaxed text-secondary-foreground"
                >
                  <span
                    aria-hidden="true"
                    className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/14 text-xs font-semibold tabular-nums text-primary"
                  >
                    {idx + 1}
                  </span>
                  <span className="min-w-0">{step}</span>
                </li>
              ))}
            </ol>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function NoAccessBanner({ mode }) {
  if (mode === 'demo') {
    return (
      <Card data-testid="conexoes-demo-gate" className="praxis-panel min-w-0 border-primary/25">
        <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-1">
            <h2 className="praxis-card-title text-base text-foreground">
              {CONNECTIONS_COPY.demoBlockedTitle}
            </h2>
            <p className="text-sm leading-relaxed text-muted-foreground [text-wrap:pretty]">
              {CONNECTIONS_COPY.demoBlockedDescription}
            </p>
          </div>
          <Button asChild shape="pill" className="praxis-touch-target shrink-0 px-5 font-semibold">
            <Link to="/pedir-acesso">
              <span>Pedir convite</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (mode === 'plan_required') {
    return (
      <Card
        data-testid="conexoes-plan-gate"
        className="praxis-panel min-w-0 border-primary/30 bg-primary/[0.05]"
      >
        <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-start gap-3.5">
            <div className="praxis-empty-medal h-11 w-11 shrink-0" data-tone="gold">
              <Lock className="h-5 w-5 text-primary" aria-hidden="true" />
            </div>
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="praxis-card-title text-base text-foreground">
                  Ligue a IA que você já usa
                </h2>
                <StatusBadge tone="gold" data-testid="conexoes-plan-badge">
                  {CONNECTIONS_COPY.noAccessEnforcedBadge}
                </StatusBadge>
              </div>
              <p className="text-sm leading-relaxed text-muted-foreground [text-wrap:pretty]">
                {CONNECTIONS_COPY.noAccessEnforcedDescription}
              </p>
            </div>
          </div>

          <Button asChild shape="pill" className="praxis-touch-target shrink-0 px-5 font-semibold">
            <Link to="/assinatura?plano=pro">
              <span>Ver planos</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card data-testid="conexoes-closed-gate" className="praxis-panel min-w-0 border-border">
      <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="praxis-card-title text-base text-foreground">
              {CONNECTIONS_COPY.noAccessClosedTitle}
            </h2>
            <StatusBadge tone="neutral">{CONNECTIONS_COPY.noAccessClosedBadge}</StatusBadge>
          </div>
          <p className="text-sm leading-relaxed text-muted-foreground [text-wrap:pretty]">
            {CONNECTIONS_COPY.noAccessClosedDescription}
          </p>
        </div>

        <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
          <Button asChild variant="ai" shape="pill" className="praxis-touch-target shrink-0 px-5">
            <Link to="/praxis-ia">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              <span>Abrir PraxIA</span>
            </Link>
          </Button>
          <Button asChild variant="outline" shape="pill" className="praxis-touch-target shrink-0 px-5">
            <Link to="/assinatura">
              <span>Ver planos</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export default function Conexoes() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const endpointInputRef = useRef(null);

  const initialMode = resolveConnectionsAccessMode(user);
  const enforced = isPlanEnforced(user);

  const [copied, setCopied] = useState(false);
  const [copyNotice, setCopyNotice] = useState('');
  const [pendingDisconnect, setPendingDisconnect] = useState(null);
  const [disconnectNotice, setDisconnectNotice] = useState('');
  const [disconnectError, setDisconnectError] = useState('');
  const [testFeedback, setTestFeedback] = useState(null); // { tone: 'success'|'neutral'|'error', text }

  const connectionsQuery = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => praxisApi.oauth.listConnections(),
    retry: false,
    enabled: initialMode === 'enabled',
  });

  const testMutation = useMutation({
    mutationFn: () => praxisApi.oauth.testConnection(),
    onSuccess: (data) => {
      const formatted = formatTestConnectionMessage(data);
      setTestFeedback({
        tone: formatted.ok ? 'success' : 'neutral',
        text: formatted.text,
      });
    },
    onError: () => {
      setTestFeedback({
        tone: 'error',
        text: CONNECTIONS_COPY.testError,
      });
    },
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

  // Se o servidor devolver 404/403 (recurso fechado ou sem direito), respeita a resposta do servidor.
  const serverDenied = initialMode === 'enabled'
    && connectionsQuery.isError
    && shouldHideConnectionsCard(connectionsQuery.error);

  const effectiveMode = serverDenied
    ? (enforced ? 'plan_required' : 'closed')
    : initialMode;

  const canConnect = effectiveMode === 'enabled';
  const read = buildSectionRead(canConnect ? [connectionsQuery] : []);

  const endpoint = String(connectionsQuery.data?.endpoint || '').trim();
  const connections = useMemo(
    () => (Array.isArray(connectionsQuery.data?.connections) ? connectionsQuery.data.connections : []),
    [connectionsQuery.data?.connections],
  );
  const grouped = useMemo(() => groupConnectionsByProvider(connections), [connections]);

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
    <div className="praxis-page max-w-5xl space-y-6">
      <PageHero
        kicker="Integrações da conta"
        kickerIcon={Plug}
        title={CONNECTIONS_COPY.title}
        description={CONNECTIONS_COPY.description}
        action={(
          <>
            <Button asChild variant="outline" shape="pill" className="praxis-touch-target px-4">
              <Link to="/configuracoes#settings-conexoes-ia">
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>Configurações</span>
              </Link>
            </Button>
            <Button asChild variant="ai" shape="pill" className="praxis-touch-target px-4">
              <Link to="/praxis-ia">
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                <span>PraxIA</span>
              </Link>
            </Button>
          </>
        )}
      />

      {!canConnect ? (
        <>
          <NoAccessBanner mode={effectiveMode} />
          <div
            data-testid="conexoes-provider-grid"
            className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2"
          >
            {AI_PROVIDERS.map((provider) => (
              <ProviderCard
                key={provider.id}
                provider={provider}
                connections={[]}
                canConnect={false}
                disconnecting={false}
                onRequestDisconnect={() => {}}
              />
            ))}
          </div>
        </>
      ) : read.status === 'loading' ? (
        <ConexoesSkeleton />
      ) : read.status === 'error' ? (
        <Card className="praxis-panel min-w-0">
          <CardContent className="p-5">
            <div
              role="alert"
              className="flex flex-col gap-3 rounded-xl border border-warning/35 bg-warning/[0.08] p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <p className="text-sm font-medium text-warning-foreground">
                {CONNECTIONS_COPY.loadError}
              </p>
              <Button
                type="button"
                variant="outline"
                shape="pill"
                disabled={connectionsQuery.isFetching}
                onClick={() => connectionsQuery.refetch()}
                className="praxis-touch-target w-full shrink-0 border-warning/40 px-4 text-foreground hover:bg-warning/15 sm:w-auto"
              >
                <RefreshCw
                  className={cn('h-4 w-4', connectionsQuery.isFetching && 'animate-spin motion-reduce:animate-none')}
                  aria-hidden="true"
                />
                <span>{CONNECTIONS_COPY.retryButton}</span>
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-5" data-testid="conexoes-content">
          {/* Endereço único para colar em qualquer IA compatível + Testar conexão */}
          <Card className="praxis-panel min-w-0 border-primary/25" data-testid="conexoes-endpoint-card">
            <CardContent className="space-y-3 p-4 sm:p-5">
              <Label
                htmlFor="ai-connections-endpoint"
                className="text-sm font-medium text-foreground"
              >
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
                  className="h-11 min-w-0 flex-1 bg-background/80 font-mono text-base text-foreground sm:text-sm"
                />
                <div className="flex flex-col gap-2 sm:flex-row sm:shrink-0">
                  <Button
                    type="button"
                    shape="pill"
                    disabled={!endpoint}
                    onClick={handleCopyEndpoint}
                    className="praxis-touch-target w-full shrink-0 px-5 font-semibold sm:w-auto"
                  >
                    {copied ? (
                      <Check className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Copy className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>{CONNECTIONS_COPY.copyButton}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    shape="pill"
                    data-testid="ai-test-connection-button"
                    disabled={testMutation.isPending}
                    aria-busy={testMutation.isPending || undefined}
                    onClick={() => testMutation.mutate()}
                    className="praxis-touch-target w-full shrink-0 border-primary/35 px-5 font-medium text-foreground hover:bg-primary/10 sm:w-auto"
                  >
                    <Activity
                      className={cn('h-4 w-4 text-primary', testMutation.isPending && 'animate-pulse motion-reduce:animate-none')}
                      aria-hidden="true"
                    />
                    <span>
                      {testMutation.isPending
                        ? CONNECTIONS_COPY.testingButton
                        : CONNECTIONS_COPY.testButton}
                    </span>
                  </Button>
                </div>
              </div>
              <p
                role="status"
                aria-live="polite"
                data-testid="ai-endpoint-copy-status"
                className={copyNotice ? 'text-xs font-medium text-success-foreground' : 'sr-only'}
              >
                {copyNotice}
              </p>
              {testFeedback ? (
                <div
                  role="status"
                  aria-live="polite"
                  data-testid="ai-test-connection-result"
                  className={cn(
                    'rounded-xl border px-3.5 py-2.5 text-sm leading-relaxed tabular-nums',
                    testFeedback.tone === 'success' && 'border-success/35 bg-success/10 font-medium text-success-foreground',
                    testFeedback.tone === 'neutral' && 'border-primary/25 bg-background/60 text-secondary-foreground',
                    testFeedback.tone === 'error' && 'border-destructive/35 bg-destructive/10 text-foreground',
                  )}
                >
                  {testFeedback.text}
                </div>
              ) : null}
            </CardContent>
          </Card>

          {/* Avisos de desconexão */}
          <p
            role="status"
            aria-live="polite"
            data-testid="ai-disconnect-status"
            className={
              disconnectNotice
                ? 'rounded-xl border border-success/30 bg-success/10 px-4 py-3 text-sm font-medium text-success-foreground'
                : 'sr-only'
            }
          >
            {disconnectNotice}
          </p>

          {disconnectError ? (
            <div
              role="alert"
              className="rounded-xl border border-destructive/35 bg-destructive/10 px-4 py-3 text-sm text-foreground"
            >
              {disconnectError}
            </div>
          ) : null}

          {connections.length === 0 ? (
            <PraxisEmptyState
              compact
              icon={Plug}
              title={<span data-testid="ai-connections-empty">{CONNECTIONS_COPY.empty}</span>}
              description="Copie o endereço acima e cole no ChatGPT, Claude ou Muse para conectar sua conta."
              action={(
                <Button
                  type="button"
                  variant="outline"
                  shape="pill"
                  disabled={!endpoint}
                  onClick={handleCopyEndpoint}
                  className="praxis-touch-target"
                >
                  <Copy className="h-4 w-4" aria-hidden="true" />
                  <span>{CONNECTIONS_COPY.copyButton}</span>
                </Button>
              )}
            />
          ) : null}

          {/* Grade 2x2 com ChatGPT, Claude, Muse (Meta) e Outra IA */}
          <div
            data-testid="conexoes-provider-grid"
            className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2"
          >
            {AI_PROVIDERS.map((provider) => (
              <ProviderCard
                key={provider.id}
                provider={provider}
                connections={grouped[provider.id] || []}
                canConnect={canConnect}
                disconnecting={disconnectMutation.isPending}
                onRequestDisconnect={(conn) => {
                  setDisconnectError('');
                  setPendingDisconnect(conn);
                }}
              />
            ))}
          </div>
        </div>
      )}

      {/* Confirmação de desligamento no diálogo do próprio app */}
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
    </div>
  );
}
