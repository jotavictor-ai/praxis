import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion, useReducedMotion } from 'framer-motion';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { motionTransition } from '@/lib/motion';
import {
  formatCountdown,
  isActionExpired,
  remainingSeconds,
  safeInternalLink,
} from '@/lib/praxiaChat';
import { cn } from '@/lib/utils';

const DEFAULT_LABELS = {
  done: 'Feito',
  pending: 'Confirmar ação',
  blocked: 'Só você decide no app',
  canceled: 'Ação cancelada',
  failed: 'Não concluída',
};

const RESOLVED_BADGES = {
  confirmed: { tone: 'success', text: 'Confirmada' },
  canceled: { tone: 'neutral', text: 'Cancelada' },
  expired: { tone: 'warning', text: 'Expirada' },
};

/**
 * Cartão de ação vindo exclusivamente de `actions[]` da resposta do servidor (FROZEN 8.2 e 8.3).
 * Todo texto é renderizado puro e todo link passa pela validação de caminho interno `/`.
 */
export default function PraxiaActionCard({
  action,
  resolvedState = null,
  busyDecision = null,
  onConfirm,
  onCancel,
  onRetry,
}) {
  const reduced = Boolean(useReducedMotion());
  const status = action?.status || 'failed';
  const safeLink = safeInternalLink(action?.link);
  const isPending = status === 'pending';
  const hasExpiry = isPending && Boolean(action?.expires_at);

  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!hasExpiry || resolvedState) return undefined;
    if (isActionExpired(action, Date.now())) return undefined;
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasExpiry, resolvedState, action]);

  const secsLeft = hasExpiry ? remainingSeconds(action.expires_at, now) : null;
  const expired = isPending && !resolvedState && hasExpiry && secsLeft <= 0;
  const countdownText = hasExpiry && !resolvedState && !expired
    ? formatCountdown(secsLeft)
    : null;

  const title = action?.label || DEFAULT_LABELS[status] || DEFAULT_LABELS.failed;
  const summary = action?.summary || '';
  const isBusy = Boolean(busyDecision);

  const shellClass = cn(
    'rounded-2xl border p-3.5 sm:p-4 transition-colors duration-150 motion-reduce:transition-none',
    status === 'done' && 'border-success/30 bg-success/[0.07]',
    status === 'pending' && !expired && !resolvedState && 'border-primary/35 bg-primary/[0.06]',
    status === 'pending' && (expired || resolvedState) && 'border-border bg-background/50',
    status === 'blocked' && 'border-warning/35 bg-warning/[0.07]',
    status === 'canceled' && 'border-border bg-background/45',
    status === 'failed' && 'border-destructive/35 bg-destructive/[0.08]',
  );

  const StatusIcon = status === 'done'
    ? CheckCircle2
    : status === 'pending'
      ? ShieldCheck
      : status === 'blocked'
        ? ShieldAlert
        : status === 'canceled'
          ? XCircle
          : AlertCircle;

  const iconClass = cn(
    'mt-0.5 h-4 w-4 shrink-0',
    status === 'done' && 'text-success-foreground',
    status === 'pending' && (!expired && !resolvedState ? 'text-primary' : 'text-muted-foreground'),
    status === 'blocked' && 'text-warning-foreground',
    status === 'canceled' && 'text-muted-foreground',
    status === 'failed' && 'text-destructive',
  );

  const linkLabel = status === 'done'
    ? 'Ver'
    : safeLink?.startsWith('/assinatura')
      ? 'Ver planos'
      : 'Abrir no app';

  const resolvedMeta = resolvedState ? RESOLVED_BADGES[resolvedState] : null;

  return (
    <motion.div
      data-testid={`praxia-action-${status}`}
      data-action-status={status}
      data-action-id={action?.action_id || undefined}
      initial={reduced ? false : { opacity: 0, y: 6, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={motionTransition('feedback', reduced)}
      className={shellClass}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <StatusIcon className={iconClass} aria-hidden="true" />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="text-xs font-semibold tracking-wide text-secondary-foreground">
              {title}
            </p>
            {summary ? (
              <p className="text-sm font-medium leading-snug text-foreground [overflow-wrap:anywhere]">
                {summary}
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {status === 'done' ? (
            <StatusBadge tone="success">Feito</StatusBadge>
          ) : null}
          {status === 'canceled' ? (
            <StatusBadge tone="neutral">Cancelada</StatusBadge>
          ) : null}
          {status === 'blocked' ? (
            <StatusBadge tone="warning">No app</StatusBadge>
          ) : null}
          {status === 'failed' ? (
            <StatusBadge tone="danger">Falhou</StatusBadge>
          ) : null}
          {isPending && resolvedMeta ? (
            <StatusBadge tone={resolvedMeta.tone}>{resolvedMeta.text}</StatusBadge>
          ) : null}
          {isPending && !resolvedState && expired ? (
            <StatusBadge tone="warning" icon={Clock} data-testid="praxia-action-expired">
              Expirada
            </StatusBadge>
          ) : null}
          {isPending && !resolvedState && countdownText ? (
            <span
              data-testid="praxia-action-countdown"
              className="inline-flex items-center gap-1 rounded-full border border-primary/25 bg-background/65 px-2.5 py-0.5 font-mono text-xs tabular-nums text-secondary-foreground"
              aria-label={`Expira em ${countdownText}`}
            >
              <Clock className="h-3 w-3 text-primary" aria-hidden="true" />
              {countdownText}
            </span>
          ) : null}
        </div>
      </div>

      {/* Ações pendentes: Confirmar dourado + Cancelar; desabilita ao expirar */}
      {isPending && !resolvedState ? (
        <div className="mt-3.5 space-y-2 border-t border-white/[0.07] pt-3">
          {expired ? (
            <p className="text-xs text-muted-foreground">
              O tempo desta confirmação acabou. Peça de novo se ainda quiser aplicar.
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="default"
              shape="pill"
              disabled={expired || isBusy || !action?.action_id}
              onClick={() => onConfirm?.(action)}
              className="praxis-interactive min-h-11 px-5 font-semibold active:scale-[0.97] motion-reduce:active:scale-100"
            >
              {busyDecision === 'confirm' ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                  <span>Confirmando...</span>
                </>
              ) : (
                <span>Confirmar</span>
              )}
            </Button>
            <Button
              type="button"
              variant="outline"
              shape="pill"
              disabled={expired || isBusy || !action?.action_id}
              onClick={() => onCancel?.(action)}
              className="praxis-interactive min-h-11 px-4 active:scale-[0.97] motion-reduce:active:scale-100"
            >
              {busyDecision === 'cancel' ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                  <span>Cancelando...</span>
                </>
              ) : (
                <span>Cancelar</span>
              )}
            </Button>
          </div>
        </div>
      ) : null}

      {/* Link interno seguro para done e blocked */}
      {safeLink && (status === 'done' || status === 'blocked') ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-2.5">
          <Button
            asChild
            variant={status === 'blocked' && safeLink.startsWith('/assinatura') ? 'default' : 'outline'}
            shape="pill"
            className="min-h-11 px-4 text-sm font-medium"
          >
            <Link to={safeLink}>
              <span>{linkLabel}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
        </div>
      ) : null}

      {/* Retentativa para ação falha */}
      {status === 'failed' && onRetry ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-2.5">
          <Button
            type="button"
            variant="outline"
            shape="pill"
            onClick={onRetry}
            className="min-h-11 px-4 text-sm font-medium"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Tentar de novo</span>
          </Button>
        </div>
      ) : null}
    </motion.div>
  );
}
