import React from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Activity, Bot, ChevronRight, Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/shared/StatusBadge';

const APPROVAL_LABELS = {
  'content.review': 'Aprovação de conteúdo antes de publicar',
  'crm.dispatch.real': 'Envio real de mensagens no CRM',
  'ops.export': 'Exportação completa de dados',
};

const AUTH_MODE_LABELS = {
  shared_key_declared_actor: 'Chave compartilhada com ator declarado',
  scoped_token: 'Chave isolada por agente',
  session_only: 'Somente sessão humana',
};

const DOMAIN_LABELS = {
  negocios: 'Negócios',
  crm: 'CRM',
  conteudo: 'Conteúdo',
  rotina: 'Rotina',
  financas: 'Finanças',
  frentes: 'Frentes',
};

function formatDateTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

async function fetchGovernance() {
  const res = await fetch('/api/ops/governance', { credentials: 'include' });
  if (res.status === 404 || res.status === 501 || res.status === 503) {
    return { unavailable: true, status: res.status };
  }
  if (!res.ok) {
    const err = new Error('Não foi possível consultar a central de agentes.');
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  return { unavailable: false, data };
}

export default function AgentsGovernanceCard() {
  const query = useQuery({
    queryKey: ['ops', 'governance'],
    queryFn: fetchGovernance,
    retry: false,
    staleTime: 60_000,
  });

  const payload = query.data;
  const gov = payload && !payload.unavailable ? payload.data : null;

  return (
    <Card role="region" aria-labelledby="titulo-agentes" className="praxis-ai-panel min-w-0">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle id="titulo-agentes" className="flex items-center gap-2 text-base">
            <Bot className="h-4 w-4 text-ai-foreground" aria-hidden />
            Central de Agentes e Permissões
          </CardTitle>
          <div className="flex items-center gap-2">
            {gov?.account?.is_demo ? (
              <StatusBadge tone="ai" dot>Modo demonstração</StatusBadge>
            ) : gov ? (
              <StatusBadge tone="success" dot>Governança ativa</StatusBadge>
            ) : (
              <StatusBadge tone="neutral">Leitura local</StatusBadge>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-9 w-9 rounded-full text-muted-foreground hover:text-foreground"
              aria-label="Atualizar central de agentes"
              onClick={() => query.refetch()}
              disabled={query.isFetching}
            >
              <RefreshCw className={`h-4 w-4 ${query.isFetching ? 'animate-spin' : ''}`} aria-hidden />
            </Button>
          </div>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Transparência real sobre quem acessa a Praxis via API, o que exige aprovação humana e as últimas ações registradas.
        </p>
      </CardHeader>
      <CardContent className="space-y-5">
        {query.isLoading ? (
          <div className="space-y-3" role="status" aria-label="Carregando governança de agentes">
            <Skeleton className="h-14 w-full rounded-xl" />
            <Skeleton className="h-20 w-full rounded-xl" />
          </div>
        ) : query.isError ? (
          <div className="space-y-3 rounded-xl border border-warning/30 bg-warning/[0.06] p-4 text-sm">
            <p className="font-medium text-warning-foreground">Não foi possível consultar a governança agora.</p>
            <p className="text-xs text-muted-foreground">
              Suas aprovações humanas continuam exigidas no servidor. Tente atualizar novamente em instantes.
            </p>
            <Button type="button" variant="outline" shape="pill" size="sm" onClick={() => query.refetch()}>
              Tentar de novo
            </Button>
          </div>
        ) : payload?.unavailable ? (
          <div className="space-y-3 rounded-xl border border-white/[0.08] bg-background/40 p-4">
            <div className="flex items-center gap-2 text-sm font-medium text-foreground">
              <ShieldCheck className="h-4 w-4 text-ai-foreground" aria-hidden />
              <span>Painel de governança aguardando ativação no servidor</span>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              A rota de governança ainda não está publicada nesta instância. Assim que disponível, os agentes conectados, os domínios permitidos e as aprovações pendentes aparecem aqui em tempo real.
            </p>
            <div className="space-y-2 border-t border-white/[0.06] pt-3">
              <p className="text-xs font-medium text-muted-foreground">Fronteiras padrão de controle humano</p>
              <div className="flex flex-wrap gap-1.5">
                {Object.values(APPROVAL_LABELS).map((label) => (
                  <StatusBadge key={label} tone="neutral" icon={Lock}>{label}</StatusBadge>
                ))}
              </div>
            </div>
          </div>
        ) : gov ? (
          <>
            {/* Postura de autenticação */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-white/[0.07] bg-background/40 p-3.5 space-y-1">
                <p className="text-xs text-muted-foreground">Modelo de autenticação dos agentes</p>
                <p className="text-sm font-medium text-foreground">
                  {AUTH_MODE_LABELS[gov.auth_posture?.agent_auth_mode] || gov.auth_posture?.agent_auth_mode || 'Sem dado'}
                </p>
              </div>
              <div className="rounded-xl border border-white/[0.07] bg-background/40 p-3.5 space-y-1">
                <p className="text-xs text-muted-foreground">Aprovações humanas pendentes</p>
                <p className="praxis-stat-value text-xl">
                  {Array.isArray(gov.pending_approvals) ? gov.pending_approvals.length : 0}
                </p>
              </div>
            </div>

            {/* Fronteiras de aprovação obrigatória */}
            {Array.isArray(gov.auth_posture?.human_approval_enforced) && gov.auth_posture.human_approval_enforced.length > 0 ? (
              <div className="space-y-2">
                <p className="text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">
                  Aprovação humana obrigatória
                </p>
                <div className="flex flex-wrap gap-2">
                  {gov.auth_posture.human_approval_enforced.map((rule) => (
                    <StatusBadge key={rule} tone="warning" icon={Lock}>
                      {APPROVAL_LABELS[rule] || rule}
                    </StatusBadge>
                  ))}
                </div>
              </div>
            ) : null}

            {/* Atores conectados */}
            <div className="space-y-2">
              <p className="text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">
                Agentes e domínios permitidos
              </p>
              {Array.isArray(gov.actors) && gov.actors.length > 0 ? (
                <ul className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.06] bg-background/35">
                  {gov.actors.map((actor) => (
                    <li key={actor.id} className="flex flex-col gap-2 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground">{actor.label || actor.id}</p>
                        <p className="font-mono text-[11px] text-muted-foreground">ator: {actor.id}</p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {(actor.domains || []).map((dom) => (
                          <StatusBadge key={dom} tone="ai">
                            {DOMAIN_LABELS[dom] || dom}
                          </StatusBadge>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">Nenhum ator externo registrado neste momento.</p>
              )}
            </div>

            {/* Aprovações pendentes */}
            {Array.isArray(gov.pending_approvals) && gov.pending_approvals.length > 0 ? (
              <div className="space-y-2">
                <p className="text-xs font-medium uppercase tracking-[0.12em] text-warning-foreground">
                  Aguardando sua revisão
                </p>
                <ul className="space-y-1.5">
                  {gov.pending_approvals.map((item) => (
                    <li key={`${item.domain}-${item.id}`}>
                      <Link
                        to={item.href || '/'}
                        className="flex min-h-11 items-center justify-between gap-3 rounded-xl border border-warning/25 bg-warning/[0.06] px-3.5 py-2.5 text-sm transition-colors hover:bg-warning/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-foreground">{item.title}</p>
                          <p className="text-xs text-muted-foreground">
                            {DOMAIN_LABELS[item.domain] || item.domain} · {item.stage}
                          </p>
                        </div>
                        <ChevronRight className="h-4 w-4 shrink-0 text-warning-foreground" aria-hidden />
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {/* Últimas atividades */}
            <div className="space-y-2">
              <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">
                <Activity className="h-3.5 w-3.5" aria-hidden />
                Últimas atividades dos agentes
              </p>
              {Array.isArray(gov.recent_activity) && gov.recent_activity.length > 0 ? (
                <ul className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.06] bg-background/35">
                  {gov.recent_activity.slice(0, 6).map((act) => (
                    <li key={act.id} className="px-3.5 py-2.5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusBadge tone="ai">{act.actor}</StatusBadge>
                            <StatusBadge tone="neutral">{DOMAIN_LABELS[act.domain] || act.domain}</StatusBadge>
                            {act.at ? (
                              <span className="text-[11px] tabular-nums text-muted-foreground">{formatDateTime(act.at)}</span>
                            ) : null}
                          </div>
                          <p className="text-sm text-foreground">{act.summary}</p>
                        </div>
                        {act.href ? (
                          <Link
                            to={act.href}
                            className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-primary hover:bg-white/[0.05]"
                          >
                            <span>Abrir</span>
                            <ChevronRight className="h-3.5 w-3.5" aria-hidden />
                          </Link>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">Nenhuma atividade recente de agentes registrada.</p>
              )}
            </div>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
