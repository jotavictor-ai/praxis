import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, LifeBuoy, Mail } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { PraxisEmptyState, SectionHeading } from '@/components/layout/PraxisPage';
import { SectionLoadError, SectionLoading, StaleCopyNote } from '@/components/shared/SectionRead';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { buildSectionRead, isReadable } from '@/lib/readState';
import { fortalezaStamp } from '@/lib/financeClock';

export default function SupportRequestsCard() {
  const queryClient = useQueryClient();
  const [actionError, setActionError] = useState('');

  const requestsQuery = useQuery({
    queryKey: ['support', 'requests'],
    queryFn: () => praxisApi.support.listRequests(),
    retry: false,
  });
  const read = buildSectionRead([requestsQuery]);
  const requests = Array.isArray(requestsQuery.data?.requests) ? requestsQuery.data.requests : [];
  const openCount = requests.filter((item) => item.status !== 'resolved').length;

  const resolveMutation = useMutation({
    mutationFn: (id) => praxisApi.support.resolveRequest(id),
    onSuccess: () => {
      setActionError('');
      queryClient.invalidateQueries({ queryKey: ['support', 'requests'] });
    },
    onError: (err) => {
      setActionError(err?.body?.error || 'Não foi possível marcar como resolvido agora. Tente de novo.');
    },
  });

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <SectionHeading title="Suporte" icon={LifeBuoy} />
        <p className="text-sm leading-relaxed text-muted-foreground [text-wrap:pretty]">
          Pedidos enviados pelo formulário de ajuda. Marque como resolvido assim que responder pelo e-mail da conta.
        </p>
      </div>

      {actionError ? (
        <div
          role="alert"
          className="rounded-2xl border border-warning/35 bg-warning/[0.08] px-4 py-3 text-sm text-warning-foreground"
        >
          {actionError}
        </div>
      ) : null}

      <Card role="region" aria-labelledby="titulo-pedidos-suporte" className="praxis-panel min-w-0">
        <CardHeader className="pb-3">
          <CardTitle id="titulo-pedidos-suporte" className="flex flex-wrap items-center gap-2 text-base">
            <LifeBuoy className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>
              Pedidos de suporte
              {isReadable(read) ? (
                <>
                  {' '}
                  <span className="font-sans text-sm font-medium tabular-nums text-muted-foreground">
                    ({requests.length})
                  </span>
                </>
              ) : null}
            </span>
            {isReadable(read) && openCount > 0 ? (
              <StatusBadge tone="gold" className="tabular-nums">
                {openCount === 1 ? '1 aberto' : `${openCount} abertos`}
              </StatusBadge>
            ) : null}
          </CardTitle>
        </CardHeader>

        <CardContent className="space-y-3">
          <StaleCopyNote read={read} />
          {read.status === 'loading' ? (
            <SectionLoading className="h-24" label="Carregando os pedidos de suporte" />
          ) : read.status === 'error' ? (
            <SectionLoadError what="os pedidos de suporte" read={read} />
          ) : requests.length === 0 ? (
            <PraxisEmptyState
              compact
              icon={LifeBuoy}
              title="Nenhum pedido de suporte"
              description="Quando alguém enviar uma mensagem pela página Ajuda, ela aparece aqui."
            />
          ) : (
            <ul className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.06] bg-background/35">
              {requests.map((item) => {
                const isResolved = item.status === 'resolved';
                const createdStamp = fortalezaStamp(item.created_at);
                const resolvedStamp = fortalezaStamp(item.resolved_at);
                const accountTitle = item.account_name || item.account_username || 'Conta';
                const isResolvingThis = resolveMutation.isPending && resolveMutation.variables === item.id;
                return (
                  <li
                    key={item.id}
                    data-testid={`support-request-${item.id}`}
                    className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-start sm:justify-between"
                  >
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-foreground [text-wrap:pretty]">
                          {item.subject}
                        </p>
                        <StatusBadge tone={isResolved ? 'success' : 'gold'}>
                          {isResolved ? 'Resolvido' : 'Aberto'}
                        </StatusBadge>
                      </div>

                      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-secondary-foreground">
                        {item.message}
                      </p>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                        <span>{accountTitle}</span>
                        {item.account_username ? <span>@{item.account_username}</span> : null}
                        {item.account_email ? (
                          <span className="inline-flex items-center gap-1 break-all">
                            <Mail className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>{item.account_email}</span>
                          </span>
                        ) : null}
                        {createdStamp ? (
                          <time dateTime={item.created_at} className="tabular-nums">
                            {createdStamp}
                          </time>
                        ) : null}
                        {isResolved && resolvedStamp ? (
                          <span className="tabular-nums text-success-foreground">
                            Resolvido em {resolvedStamp}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {!isResolved ? (
                      <div className="flex shrink-0 items-center">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          shape="pill"
                          disabled={resolveMutation.isPending}
                          onClick={() => resolveMutation.mutate(item.id)}
                          className="min-h-11 border-primary/35 px-4 text-xs font-medium text-foreground hover:border-primary hover:text-primary"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{isResolvingThis ? 'Marcando…' : 'Marcar como resolvido'}</span>
                        </Button>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
