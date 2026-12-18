import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Crown, Link2, Mail, MessageSquare, Plus, Ticket, Trash2, UserPlus, X } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { SectionHeading } from '@/components/layout/PraxisPage';
import { SectionLoadError, SectionLoading, StaleCopyNote } from '@/components/shared/SectionRead';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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
import { buildSectionRead, isReadable } from '@/lib/readState';
import { fortalezaDateKey } from '@/lib/dates';
import { fortalezaStamp } from '@/lib/financeClock';

const FORTALEZA_SHORT_DATE = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Fortaleza',
  day: '2-digit',
  month: '2-digit',
});

const INTEREST_LABELS = {
  rotina: 'Rotina',
  trabalho: 'Trabalho',
  dinheiro: 'Dinheiro',
  estudos: 'Estudos',
  negocio: 'Negócio',
};

function formatShortDayFortaleza(iso) {
  if (!iso) return null;
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return null;
  const parts = Object.fromEntries(
    FORTALEZA_SHORT_DATE.formatToParts(date)
      .filter((p) => p.type !== 'literal')
      .map((p) => [p.type, p.value]),
  );
  if (!parts.day || !parts.month) return null;
  return `${parts.day}/${parts.month}`;
}

function formatRelativeFortaleza(iso, now = Date.now()) {
  if (!iso) return '';
  const created = new Date(iso);
  if (!Number.isFinite(created.getTime())) return '';
  const diffMs = Math.max(0, now - created.getTime());
  if (diffMs < 60_000) return 'há instantes';
  if (diffMs < 3_600_000) return `há ${Math.floor(diffMs / 60_000)} min`;
  if (diffMs < 86_400_000) return `há ${Math.floor(diffMs / 3_600_000)} h`;
  const createdKey = fortalezaDateKey(created);
  const nowKey = fortalezaDateKey(new Date(now));
  const days = Math.max(
    1,
    Math.round((Date.parse(`${nowKey}T00:00:00Z`) - Date.parse(`${createdKey}T00:00:00Z`)) / 86_400_000),
  );
  return days === 1 ? 'há 1 dia' : `há ${days} dias`;
}

function buildInviteMessage({ nameHint, fullUrl, expiresAt }) {
  const cleanName = String(nameHint || '').trim();
  const greeting = cleanName ? `Oi, ${cleanName}!` : 'Oi!';
  const day = formatShortDayFortaleza(expiresAt);
  const validity = day ? ` Ele vale até ${day}.` : '';
  return `${greeting} Aqui está seu convite para o Praxis: ${fullUrl} .${validity}`;
}

function inviteStatusBadge(invite) {
  if (invite.status === 'open') {
    const day = formatShortDayFortaleza(invite.expires_at);
    return {
      tone: 'gold',
      label: day ? `Aberto até ${day}` : 'Aberto',
    };
  }
  if (invite.status === 'used') {
    return {
      tone: 'success',
      label: invite.used_by_username ? `Usado por ${invite.used_by_username}` : 'Usado',
    };
  }
  if (invite.status === 'revoked') {
    return { tone: 'danger', label: 'Revogado' };
  }
  return { tone: 'neutral', label: 'Vencido' };
}

export default function AccessInvitesCard() {
  const queryClient = useQueryClient();
  const [showNewForm, setShowNewForm] = useState(false);
  const [nameHint, setNameHint] = useState('');
  const [isFounderInvite, setIsFounderInvite] = useState(false);
  const [createdInvite, setCreatedInvite] = useState(null);
  const [copyStatus, setCopyStatus] = useState('');
  const [copiedKind, setCopiedKind] = useState(null);
  const [fallbackMessage, setFallbackMessage] = useState('');
  const [mutationError, setMutationError] = useState('');
  const [pendingDismiss, setPendingDismiss] = useState(null);
  const [pendingRevoke, setPendingRevoke] = useState(null);
  const [pendingRevokeFounder, setPendingRevokeFounder] = useState(null);

  const createdBoxRef = useRef(null);
  const linkInputRef = useRef(null);
  const fallbackMessageRef = useRef(null);

  const requestsQuery = useQuery({
    queryKey: ['access', 'requests'],
    queryFn: () => praxisApi.access.listRequests(),
    retry: false,
  });

  const invitesQuery = useQuery({
    queryKey: ['access', 'invites'],
    queryFn: () => praxisApi.access.listInvites(),
    retry: false,
  });

  const foundersQuery = useQuery({
    queryKey: ['access', 'founders'],
    queryFn: () => praxisApi.access.listFounders(),
    retry: false,
  });

  const requestsRead = buildSectionRead([requestsQuery]);
  const invitesRead = buildSectionRead([invitesQuery]);
  const foundersRead = buildSectionRead([foundersQuery]);

  const requests = Array.isArray(requestsQuery.data?.requests) ? requestsQuery.data.requests : [];
  const invites = Array.isArray(invitesQuery.data?.invites) ? invitesQuery.data.invites : [];
  const founders = Array.isArray(foundersQuery.data?.founders) ? foundersQuery.data.founders : [];

  const reloadLists = () => {
    queryClient.invalidateQueries({ queryKey: ['access', 'requests'] });
    queryClient.invalidateQueries({ queryKey: ['access', 'invites'] });
    queryClient.invalidateQueries({ queryKey: ['access', 'founders'] });
  };

  const createInviteMutation = useMutation({
    mutationFn: (payload) => praxisApi.access.createInvite(payload),
    onSuccess: (data, variables) => {
      const path = data?.path || (data?.token ? `/convite/${data.token}` : '');
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const fullUrl = path ? `${origin}${path}` : '';
      const invite = data?.invite || {};
      setCreatedInvite({
        id: invite.id || null,
        nameHint: invite.name_hint || variables?.name_hint || '',
        expiresAt: invite.expires_at || null,
        isFounder: Boolean(invite.is_founder ?? variables?.is_founder),
        path,
        fullUrl,
      });
      setCopyStatus('');
      setCopiedKind(null);
      setFallbackMessage('');
      setMutationError('');
      setNameHint('');
      setIsFounderInvite(false);
      setShowNewForm(false);
      reloadLists();
    },
    onError: (err) => {
      setMutationError(err?.body?.error || 'Não deu para gerar o convite. Tente de novo.');
    },
  });

  const dismissRequestMutation = useMutation({
    mutationFn: (id) => praxisApi.access.dismissRequest(id),
    onSuccess: () => {
      setMutationError('');
      reloadLists();
    },
    onError: (err) => {
      setMutationError(err?.body?.error || 'Não deu para apagar o pedido. Tente de novo.');
    },
  });

  const revokeInviteMutation = useMutation({
    mutationFn: (id) => praxisApi.access.revokeInvite(id),
    onSuccess: (_data, revokedId) => {
      setMutationError('');
      if (createdInvite?.id && createdInvite.id === revokedId) {
        setCreatedInvite(null);
        setCopyStatus('');
        setFallbackMessage('');
      }
      reloadLists();
    },
    onError: (err) => {
      setMutationError(err?.body?.error || 'Não deu para revogar o convite. Tente de novo.');
    },
  });

  const revokeFounderMutation = useMutation({
    mutationFn: (id) => praxisApi.access.revokeFounder(id),
    onSuccess: () => {
      setMutationError('');
      reloadLists();
    },
    onError: (err) => {
      setMutationError(err?.body?.error || 'Não deu para tirar o selo Founders agora. Tente de novo.');
    },
  });

  useEffect(() => {
    if (!createdInvite || !createdBoxRef.current) return;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    createdBoxRef.current.scrollIntoView({
      behavior: reduceMotion ? 'auto' : 'smooth',
      block: 'nearest',
    });
  }, [createdInvite]);

  const handleCreateSubmit = (event) => {
    event.preventDefault();
    const trimmed = nameHint.trim();
    const payload = {
      ...(trimmed ? { name_hint: trimmed } : {}),
      ...(isFounderInvite ? { is_founder: true } : {}),
    };
    createInviteMutation.mutate(payload);
  };

  const copyWithFallback = async (text, kind, successMessage) => {
    setFallbackMessage('');
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopiedKind(kind);
        setCopyStatus(successMessage);
        return;
      }
    } catch {
      // Sem permissão de área de transferência: cai na seleção do campo.
    }

    if (kind === 'link' && linkInputRef.current) {
      linkInputRef.current.focus();
      linkInputRef.current.select();
      try {
        if (document.execCommand?.('copy')) {
          setCopiedKind(kind);
          setCopyStatus(successMessage);
          return;
        }
      } catch {
        // Mantém o link selecionado para cópia manual.
      }
      setCopiedKind(null);
      setCopyStatus('Link selecionado. Copie com Ctrl+C.');
      return;
    }

    setFallbackMessage(text);
    window.requestAnimationFrame(() => {
      if (fallbackMessageRef.current) {
        fallbackMessageRef.current.focus();
        fallbackMessageRef.current.select();
        try {
          if (document.execCommand?.('copy')) {
            setCopiedKind(kind);
            setCopyStatus(successMessage);
            return;
          }
        } catch {
          // Mantém a mensagem selecionada para cópia manual.
        }
      }
      setCopiedKind(null);
      setCopyStatus('Mensagem selecionada. Copie com Ctrl+C.');
    });
  };

  const handleCopyLink = () => {
    if (!createdInvite?.fullUrl) return;
    copyWithFallback(createdInvite.fullUrl, 'link', 'Link copiado.');
  };

  const handleCopyMessage = () => {
    if (!createdInvite?.fullUrl) return;
    const msg = buildInviteMessage(createdInvite);
    copyWithFallback(msg, 'message', 'Mensagem copiada.');
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <SectionHeading title="Convites" icon={Ticket} />
        <p className="text-sm leading-relaxed text-muted-foreground [text-wrap:pretty]">
          Quem pediu acesso e os convites que você gerou. Nada é enviado sozinho: você copia o link e manda.
        </p>
      </div>

      {mutationError ? (
        <div
          role="alert"
          className="rounded-2xl border border-warning/35 bg-warning/[0.08] px-4 py-3 text-sm text-warning-foreground"
        >
          {mutationError}
        </div>
      ) : null}

      {createdInvite ? (
        <Card
          ref={createdBoxRef}
          data-testid="invite-created-card"
          className="praxis-panel min-w-0 border-primary/35 bg-primary/[0.07]"
        >
          <CardHeader className="pb-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 space-y-1">
                <CardTitle className="flex flex-wrap items-center gap-2 text-base text-foreground">
                  <Link2 className="h-4 w-4 text-primary" aria-hidden="true" />
                  <span>Convite criado</span>
                  {createdInvite.isFounder ? (
                    <StatusBadge tone="gold" icon={Crown}>Founders</StatusBadge>
                  ) : null}
                </CardTitle>
                <p className="text-xs leading-relaxed text-secondary-foreground">
                  O link aparece só agora. Se perder, gere outro.
                </p>
              </div>
              <button
                type="button"
                aria-label="Fechar aviso do convite"
                onClick={() => {
                  setCreatedInvite(null);
                  setCopyStatus('');
                  setCopiedKind(null);
                  setFallbackMessage('');
                }}
                className="-mr-1.5 -mt-1.5 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-white/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="created-invite-link" className="sr-only">
                Link do convite
              </Label>
              <Input
                id="created-invite-link"
                ref={linkInputRef}
                type="text"
                readOnly
                value={createdInvite.fullUrl}
                onFocus={(e) => e.target.select()}
                className="h-11 bg-background/70 font-mono text-xs text-foreground sm:text-sm"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                shape="pill"
                className="min-h-11 px-4 font-semibold"
                onClick={handleCopyLink}
              >
                {copiedKind === 'link' ? (
                  <Check className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Copy className="h-4 w-4" aria-hidden="true" />
                )}
                <span>Copiar link</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                shape="pill"
                className="min-h-11 border-white/15 px-4"
                onClick={handleCopyMessage}
              >
                {copiedKind === 'message' ? (
                  <Check className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <MessageSquare className="h-4 w-4" aria-hidden="true" />
                )}
                <span>Copiar mensagem</span>
              </Button>
            </div>

            <p
              role="status"
              aria-live="polite"
              className={copyStatus ? 'text-xs font-medium text-success-foreground' : 'sr-only'}
            >
              {copyStatus}
            </p>

            {fallbackMessage ? (
              <div className="space-y-1">
                <Label htmlFor="created-invite-message" className="text-xs text-muted-foreground">
                  Mensagem pronta para copiar
                </Label>
                <textarea
                  id="created-invite-message"
                  ref={fallbackMessageRef}
                  readOnly
                  rows={3}
                  value={fallbackMessage}
                  onFocus={(e) => e.target.select()}
                  className="w-full rounded-xl border border-input bg-background/70 p-3 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
                />
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {/* Bloco Pedidos de acesso */}
      <Card role="region" aria-labelledby="titulo-pedidos-acesso" className="praxis-panel min-w-0">
        <CardHeader className="pb-3">
          <CardTitle id="titulo-pedidos-acesso" className="flex items-center gap-2 text-base">
            <Mail className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>
              Pedidos de acesso
              {isReadable(requestsRead) ? (
                <>
                  {' '}
                  <span className="font-sans text-sm font-medium tabular-nums text-muted-foreground">
                    ({requests.length})
                  </span>
                </>
              ) : null}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <StaleCopyNote read={requestsRead} />
          {requestsRead.status === 'loading' ? (
            <SectionLoading className="h-24" label="Carregando os pedidos de acesso" />
          ) : requestsRead.status === 'error' ? (
            <SectionLoadError what="os pedidos de acesso" read={requestsRead} />
          ) : requests.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border/70 bg-background/35 px-4 py-5 text-sm leading-relaxed text-muted-foreground">
              Nenhum pedido por enquanto. Quem pedir convite pela página do Praxis aparece aqui.
            </p>
          ) : (
            <ul className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.06] bg-background/35">
              {requests.map((req) => {
                const isInvited = req.status === 'invited';
                const relative = formatRelativeFortaleza(req.created_at);
                const stamp = fortalezaStamp(req.created_at);
                const interests = Array.isArray(req.interests) ? req.interests : [];
                return (
                  <li
                    key={req.id}
                    className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <p className="truncate text-sm font-medium text-foreground">{req.name}</p>
                        {relative ? (
                          <time
                            dateTime={req.created_at}
                            title={stamp ? `Em ${stamp} (America/Fortaleza)` : undefined}
                            className="text-xs tabular-nums text-muted-foreground"
                          >
                            {relative}
                          </time>
                        ) : null}
                      </div>
                      <p className="break-all text-xs text-secondary-foreground">{req.contact}</p>
                      {interests.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {interests.map((item) => (
                            <StatusBadge key={item} tone="neutral">
                              {INTEREST_LABELS[item] || item}
                            </StatusBadge>
                          ))}
                        </div>
                      ) : null}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {isInvited ? (
                        <StatusBadge tone="success">Convidado</StatusBadge>
                      ) : (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            shape="pill"
                            className="min-h-11 px-4 text-xs font-semibold"
                            disabled={createInviteMutation.isPending}
                            onClick={() =>
                              createInviteMutation.mutate({
                                name_hint: req.name,
                                request_id: req.id,
                              })
                            }
                          >
                            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Gerar convite</span>
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            shape="pill"
                            className="min-h-11 border-white/15 px-3.5 text-xs text-muted-foreground hover:text-destructive"
                            disabled={dismissRequestMutation.isPending}
                            onClick={() => setPendingDismiss(req)}
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Dispensar</span>
                          </Button>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Bloco Convites */}
      <Card role="region" aria-labelledby="titulo-lista-convites" className="praxis-panel min-w-0">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle id="titulo-lista-convites" className="flex items-center gap-2 text-base">
              <Ticket className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Convites</span>
            </CardTitle>
            <Button
              type="button"
              variant={showNewForm ? 'secondary' : 'outline'}
              size="sm"
              shape="pill"
              className="min-h-11 px-4 text-xs font-medium"
              aria-expanded={showNewForm}
              onClick={() => {
                setShowNewForm((prev) => !prev);
                setMutationError('');
              }}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Novo convite</span>
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {showNewForm ? (
            <form
              onSubmit={handleCreateSubmit}
              className="space-y-3 rounded-xl border border-white/[0.08] bg-background/45 p-3.5"
            >
              <div className="space-y-1.5">
                <Label htmlFor="invite-name-hint" className="text-xs text-muted-foreground">
                  Para quem?
                </Label>
                <Input
                  id="invite-name-hint"
                  type="text"
                  value={nameHint}
                  onChange={(e) => setNameHint(e.target.value)}
                  placeholder="Nome (opcional)"
                  maxLength={80}
                  className="h-11 bg-secondary/50 text-base sm:text-sm"
                />
              </div>
              <label className="flex min-h-11 cursor-pointer items-start gap-2.5 rounded-xl border border-white/[0.08] bg-card/45 px-3 py-2.5 text-sm">
                <input
                  type="checkbox"
                  checked={isFounderInvite}
                  onChange={(e) => setIsFounderInvite(e.target.checked)}
                  data-testid="invite-founder-checkbox"
                  className="mt-1 h-4 w-4 shrink-0 accent-primary"
                />
                <span className="min-w-0 space-y-0.5">
                  <span className="block font-medium text-foreground">Convite Founders</span>
                  <span className="block text-xs text-muted-foreground">
                    Libera o plano Business grátis e sem prazo para esta conta.
                  </span>
                </span>
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="submit"
                  shape="pill"
                  className="min-h-11 px-5 font-semibold"
                  disabled={createInviteMutation.isPending}
                >
                  {createInviteMutation.isPending ? 'Gerando…' : 'Gerar link'}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  shape="pill"
                  className="min-h-11 px-4 text-muted-foreground hover:text-foreground"
                  onClick={() => {
                    setShowNewForm(false);
                    setNameHint('');
                    setIsFounderInvite(false);
                  }}
                >
                  Cancelar
                </Button>
              </div>
            </form>
          ) : null}

          <StaleCopyNote read={invitesRead} />
          {invitesRead.status === 'loading' ? (
            <SectionLoading className="h-24" label="Carregando os convites" />
          ) : invitesRead.status === 'error' ? (
            <SectionLoadError what="os convites" read={invitesRead} />
          ) : invites.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border/70 bg-background/35 px-4 py-5 text-sm leading-relaxed text-muted-foreground">
              Nenhum convite ainda.
            </p>
          ) : (
            <ul className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.06] bg-background/35">
              {invites.map((invite) => {
                const badge = inviteStatusBadge(invite);
                const displayName = String(invite.name_hint || '').trim() || 'Sem nome';
                const relative = formatRelativeFortaleza(invite.created_at);
                const stamp = fortalezaStamp(invite.created_at);
                return (
                  <li
                    key={invite.id}
                    className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-sm font-medium text-foreground">{displayName}</p>
                        {invite.is_founder ? (
                          <StatusBadge tone="gold" icon={Crown}>Founders</StatusBadge>
                        ) : null}
                        <StatusBadge tone={badge.tone} className="tabular-nums">
                          {badge.label}
                        </StatusBadge>
                      </div>
                      {relative ? (
                        <p className="text-xs tabular-nums text-muted-foreground">
                          <time
                            dateTime={invite.created_at}
                            title={stamp ? `Em ${stamp} (America/Fortaleza)` : undefined}
                          >
                            Criado {relative}
                          </time>
                        </p>
                      ) : null}
                    </div>

                    {invite.status === 'open' ? (
                      <div className="flex shrink-0 items-center">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          shape="pill"
                          className="min-h-11 border-destructive/25 px-4 text-xs text-destructive hover:bg-destructive/10"
                          disabled={revokeInviteMutation.isPending}
                          onClick={() => setPendingRevoke(invite)}
                        >
                          Revogar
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

      {/* Bloco Contas Founders */}
      <Card role="region" aria-labelledby="titulo-contas-founders" className="praxis-panel min-w-0">
        <CardHeader className="pb-3">
          <CardTitle id="titulo-contas-founders" className="flex items-center gap-2 text-base">
            <Crown className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>
              Contas Founders
              {isReadable(foundersRead) ? (
                <>
                  {' '}
                  <span className="font-sans text-sm font-medium tabular-nums text-muted-foreground">
                    ({founders.length})
                  </span>
                </>
              ) : null}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <StaleCopyNote read={foundersRead} />
          {foundersRead.status === 'loading' ? (
            <SectionLoading className="h-20" label="Carregando contas Founders" />
          ) : foundersRead.status === 'error' ? (
            <SectionLoadError what="as contas Founders" read={foundersRead} />
          ) : founders.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border/70 bg-background/35 px-4 py-4 text-sm leading-relaxed text-muted-foreground">
              Nenhuma conta Founders ativa ainda. Marque a opção Convite Founders ao gerar um novo link.
            </p>
          ) : (
            <ul className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.06] bg-background/35">
              {founders.map((account) => (
                <li
                  key={account.id}
                  data-testid={`founder-account-${account.username}`}
                  className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-sm font-medium text-foreground">
                        {account.display_name || account.username}
                      </p>
                      <StatusBadge tone="gold">Business grátis</StatusBadge>
                    </div>
                    <p className="truncate text-xs text-muted-foreground">@{account.username}</p>
                  </div>
                  <div className="flex shrink-0 items-center">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      shape="pill"
                      className="min-h-11 border-destructive/25 px-4 text-xs text-destructive hover:bg-destructive/10"
                      disabled={revokeFounderMutation.isPending}
                      onClick={() => setPendingRevokeFounder(account)}
                    >
                      Tirar selo
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Confirmação: Dispensar pedido */}
      <AlertDialog
        open={Boolean(pendingDismiss)}
        onOpenChange={(isOpen) => {
          if (!isOpen) setPendingDismiss(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pendingDismiss ? `Apagar o pedido de ${pendingDismiss.name}?` : 'Apagar pedido?'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              Os dados dele saem do Praxis.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11 rounded-full">Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: 'destructive', shape: 'pill' })}
              onClick={() => {
                const target = pendingDismiss;
                setPendingDismiss(null);
                if (target) dismissRequestMutation.mutate(target.id);
              }}
            >
              Apagar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirmação: Revogar convite */}
      <AlertDialog
        open={Boolean(pendingRevoke)}
        onOpenChange={(isOpen) => {
          if (!isOpen) setPendingRevoke(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revogar este convite?</AlertDialogTitle>
            <AlertDialogDescription>
              O link para de funcionar na hora.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11 rounded-full">Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: 'destructive', shape: 'pill' })}
              onClick={() => {
                const target = pendingRevoke;
                setPendingRevoke(null);
                if (target) revokeInviteMutation.mutate(target.id);
              }}
            >
              Revogar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirmação: Tirar selo Founders */}
      <AlertDialog
        open={Boolean(pendingRevokeFounder)}
        onOpenChange={(isOpen) => {
          if (!isOpen) setPendingRevokeFounder(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pendingRevokeFounder
                ? `Tirar o selo Founders de ${pendingRevokeFounder.display_name || pendingRevokeFounder.username}?`
                : 'Tirar selo Founders?'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              A conta passa para o plano Free. Os dados já salvos nos módulos pagos continuam guardados em modo só leitura.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11 rounded-full">Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: 'destructive', shape: 'pill' })}
              onClick={() => {
                const target = pendingRevokeFounder;
                setPendingRevokeFounder(null);
                if (target) revokeFounderMutation.mutate(target.id);
              }}
            >
              Tirar selo
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
