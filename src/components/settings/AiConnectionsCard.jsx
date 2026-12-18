import React from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Plug, RefreshCw } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { useAuth } from '@/lib/AuthContext';
import { getEntitlementAccess, isPlanRequiredError } from '@/lib/planAccess';
import PlanRequiredCard from '@/components/shared/PlanRequiredCard';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/shared/StatusBadge';
import AiInitialAvatar from '@/components/connect-ai/AiInitialAvatar';
import {
  CONNECTIONS_COPY,
  getConnectionDestination,
  isConnectionUnverified,
  resolveConnectionsAccessMode,
  shouldHideConnectionsCard,
} from '@/components/connect-ai/connectionsLogic';
import { cn } from '@/lib/utils';

const QUERY_KEY = ['oauth', 'connections'];

/**
 * Cartão resumo de "Conexões de IA" em Configurações (FROZEN 5.2).
 * Exibe estado resumido e leva para a central completa em `/conexoes`.
 */
export default function AiConnectionsCard() {
  const { user } = useAuth();
  const mode = resolveConnectionsAccessMode(user);
  const canConnect = mode === 'enabled';

  const connectionsQuery = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => praxisApi.oauth.listConnections(),
    retry: false,
    enabled: canConnect,
  });

  if (mode === 'demo') {
    return null;
  }

  // Sem direito à conexão externa: explica o motivo (plano ou acesso fechado) e leva para /conexoes.
  if (!canConnect) {
    const isReadOnlyMcp = mode === 'plan_required' && getEntitlementAccess(user, 'mcp') === 'read_only';
    const ctaHref = mode === 'plan_required' ? '/assinatura?plano=pro' : '/conexoes';
    const ctaLabel = mode === 'plan_required'
      ? (isReadOnlyMcp ? 'Voltar a assinar' : 'Ver planos')
      : CONNECTIONS_COPY.openHubButton;

    return (
      <section id="settings-conexoes-ia" aria-labelledby="titulo-conexoes-ia" className="scroll-mt-20 space-y-4">
        <Card className="praxis-panel min-w-0">
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2
                id="titulo-conexoes-ia"
                className="praxis-card-title flex items-center gap-2 text-base leading-tight text-foreground"
              >
                <Plug className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <span>{CONNECTIONS_COPY.title}</span>
              </h2>
              <StatusBadge tone={mode === 'plan_required' ? 'gold' : 'neutral'}>
                {mode === 'plan_required'
                  ? CONNECTIONS_COPY.noAccessEnforcedBadge
                  : CONNECTIONS_COPY.noAccessClosedBadge}
              </StatusBadge>
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-3.5 pt-1 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm leading-relaxed text-muted-foreground [text-wrap:pretty]">
              {mode === 'plan_required'
                ? CONNECTIONS_COPY.noAccessEnforcedDescription
                : CONNECTIONS_COPY.noAccessClosedDescription}
            </p>
            <Button asChild variant={mode === 'plan_required' ? 'default' : 'outline'} shape="pill" className="praxis-touch-target w-full shrink-0 px-4 sm:w-auto">
              <Link to={ctaHref}>
                <span>{ctaLabel}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
          </CardContent>
        </Card>
      </section>
    );
  }

  if (connectionsQuery.isLoading) {
    return (
      <section id="settings-conexoes-ia" aria-labelledby="titulo-conexoes-ia" className="scroll-mt-20 space-y-4">
        <Skeleton className="h-32 w-full rounded-2xl" aria-label="Carregando conexões de IA" />
      </section>
    );
  }

  if (connectionsQuery.isError) {
    if (isPlanRequiredError(connectionsQuery.error)) {
      return (
        <section id="settings-conexoes-ia" aria-labelledby="titulo-conexoes-ia" className="scroll-mt-20 space-y-4">
          <PlanRequiredCard error={connectionsQuery.error} compact />
        </section>
      );
    }
    if (shouldHideConnectionsCard(connectionsQuery.error)) {
      return null;
    }

    return (
      <section id="settings-conexoes-ia" aria-labelledby="titulo-conexoes-ia" className="scroll-mt-20 space-y-4">
        <Card className="praxis-panel min-w-0">
          <CardHeader className="pb-3">
            <h2
              id="titulo-conexoes-ia"
              className="praxis-card-title flex items-center gap-2 text-base leading-tight text-foreground"
            >
              <Plug className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <span>{CONNECTIONS_COPY.title}</span>
            </h2>
          </CardHeader>
          <CardContent className="space-y-3">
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
                <RefreshCw
                  className={cn('h-4 w-4', connectionsQuery.isFetching && 'animate-spin motion-reduce:animate-none')}
                  aria-hidden="true"
                />
                <span>{CONNECTIONS_COPY.retryButton}</span>
              </Button>
            </div>
            <Button asChild variant="outline" shape="pill" className="praxis-touch-target w-full sm:w-auto">
              <Link to="/conexoes">
                <span>{CONNECTIONS_COPY.openHubButton}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
          </CardContent>
        </Card>
      </section>
    );
  }

  if (!connectionsQuery.data) {
    return null;
  }

  const connections = Array.isArray(connectionsQuery.data.connections)
    ? connectionsQuery.data.connections
    : [];

  const countLabel = connections.length === 0
    ? 'Nenhuma ligada'
    : connections.length === 1
      ? '1 ligada'
      : `${connections.length} ligadas`;

  return (
    <section id="settings-conexoes-ia" aria-labelledby="titulo-conexoes-ia" className="scroll-mt-20 space-y-4">
      <Card className="praxis-panel min-w-0">
        <CardHeader className="space-y-1.5 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2
              id="titulo-conexoes-ia"
              className="praxis-card-title flex items-center gap-2 text-base leading-tight text-foreground"
            >
              <Plug className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <span>{CONNECTIONS_COPY.title}</span>
            </h2>
            <StatusBadge
              tone={connections.length > 0 ? 'success' : 'neutral'}
              dot={connections.length > 0}
              className="tabular-nums"
              data-testid="ai-connections-summary-count"
            >
              {countLabel}
            </StatusBadge>
          </div>
          <p className="text-sm leading-relaxed text-muted-foreground [text-wrap:pretty]">
            {CONNECTIONS_COPY.description}
          </p>
        </CardHeader>

        <CardContent className="space-y-4 pt-1">
          {connections.length === 0 ? (
            <p
              data-testid="ai-connections-empty"
              className="rounded-xl border border-dashed border-border/70 bg-background/35 px-4 py-3.5 text-sm leading-relaxed text-muted-foreground"
            >
              {CONNECTIONS_COPY.empty}
            </p>
          ) : (
            <ul
              data-testid="ai-connections-summary-list"
              className="flex flex-wrap gap-2"
            >
              {connections.map((conn) => {
                const destination = getConnectionDestination(conn);
                const unverified = isConnectionUnverified(conn);
                return (
                  <li
                    key={conn.client_id}
                    data-client-id={conn.client_id}
                    className="inline-flex max-w-full items-center gap-2 rounded-full border border-white/[0.08] bg-background/55 py-1 pl-1.5 pr-3 text-xs text-secondary-foreground"
                  >
                    <AiInitialAvatar name={conn.name} size="sm" className="h-6 w-6 text-[11px]" />
                    <span className="truncate font-medium text-foreground">{conn.name}</span>
                    {destination ? (
                      <span className="truncate font-mono text-[11px] text-muted-foreground">
                        {destination}
                      </span>
                    ) : null}
                    {unverified ? (
                      <span className="shrink-0 rounded-full border border-warning/35 bg-warning/12 px-1.5 py-0.5 text-[10px] font-medium text-warning-foreground">
                        {CONNECTIONS_COPY.unverifiedBadge}
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}

          <div>
            <Button
              asChild
              shape="pill"
              className="praxis-touch-target w-full px-5 font-semibold sm:w-auto"
            >
              <Link to="/conexoes" data-testid="ai-connections-manage-link">
                <span>{CONNECTIONS_COPY.manageButton}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}
