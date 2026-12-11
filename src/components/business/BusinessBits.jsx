import React from 'react';
import { PraxisEmptyState } from '@/components/layout/PraxisPage';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Check, ChevronRight } from 'lucide-react';
import {
  actorLabel,
  categoryLabel,
  describeEvent,
  formatCents,
  formatDueDate,
  isFollowupOverdue,
  stageLabel,
  stageTransition,
} from '@/lib/business';
import { stageColor } from '@/lib/businessStageColors';
import { cn } from '@/lib/utils';
import { useAuth } from '@/lib/AuthContext';
import { usesNeutralLabels } from '@/lib/demoUser';

export const ROW_SURFACE =
  'rounded-xl border border-white/[0.06] bg-[#141820]/70 transition-[background-color,border-color] duration-150 ease-out hover:border-white/15 hover:bg-[#181d27]';
export const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-domain-gold/50 focus-visible:ring-offset-2 focus-visible:ring-offset-background';
export const PRESS = 'transition-transform duration-150 ease-out active:scale-[0.99] motion-reduce:transform-none';

export function StageLabel({ stage }) {
  return (
    <span className="inline-flex items-center gap-1.5" style={{ color: stageColor(stage) }}>
      <span aria-hidden className="size-2 shrink-0 rounded-full bg-current" />
      {stageLabel(stage)}
    </span>
  );
}

export function StageChange({ change }) {
  return <><StageLabel stage={change.from} />{' → '}<StageLabel stage={change.to} /></>;
}

export function StageTag({ stage, className }) {
  return (
    <span className={cn('inline-flex min-h-6 shrink-0 items-center rounded-full border border-white/10 bg-white/[0.02] px-2 text-[11px] font-medium', className)}>
      <StageLabel stage={stage} />
    </span>
  );
}

export function ConfirmedMoney({ deal }) {
  const { user } = useAuth();
  return Number(deal.money_confirmed) === 1 && (
    <span className="inline-flex items-center gap-1 rounded-full border border-white/10 px-1.5 text-[10px] text-stone-300">
      <Check className="size-3" aria-hidden /> {usesNeutralLabels(user) ? 'Confirmado pelo titular' : 'Confirmado por Jota'}
    </span>
  );
}

/** Data de retorno: vencido em destaque semântico de alerta, com a palavra (não só a cor). */
export function DueLabel({ deal, today, className }) {
  if (!deal?.next_step_due) return null;
  const overdue = isFollowupOverdue(deal, today);
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 text-xs tabular-nums',
        overdue ? 'font-medium text-destructive' : 'text-muted-foreground',
        className,
      )}
      data-overdue={overdue ? 'true' : 'false'}
    >
      {overdue ? (
        <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-destructive" />
      ) : null}
      Retorno {formatDueDate(deal.next_step_due, today)}
      {overdue ? <span>· vencido</span> : null}
    </span>
  );
}

/** Próximo passo da frente ligada: leitura, até duas linhas, com caminho para Frentes. */
export function FrenteStep({ frente, className, showLink = true }) {
  if (!frente) return null;
  const step = String(frente.next_step || '').trim();
  return (
    <div className={cn('min-w-0 space-y-1', className)}>
      <p className="text-[11px] font-medium text-muted-foreground">Frente {frente.name}</p>
      {step ? (
        <p className="line-clamp-2 text-[13px] leading-snug text-stone-300 [text-wrap:pretty]">{step}</p>
      ) : (
        <p className="text-[13px] text-muted-foreground/70">Sem próximo passo na frente.</p>
      )}
      {showLink ? (
        <Link
          to="/frentes"
          className={cn('inline-flex min-h-11 items-center gap-1 text-xs font-medium text-domain-gold hover:underline', FOCUS_RING)}
        >
          Abrir frente
          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
        </Link>
      ) : null}
    </div>
  );
}

/** Cartão de negócio da visão geral: tocar abre o detalhe. */
export function DealCard({ deal, onOpen }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(deal)}
      className={cn('group flex w-full min-w-0 flex-col gap-2 p-3.5 text-left', ROW_SURFACE, FOCUS_RING, PRESS)}
      data-testid="negocio-cartao"
    >
      <span className="flex w-full min-w-0 items-start justify-between gap-2">
        <span className="praxis-card-title min-w-0 text-sm leading-snug text-stone-100 [overflow-wrap:anywhere] group-hover:text-white">
          {deal.title}
        </span>
        <StageTag stage={deal.stage} />
      </span>
      <span className="text-xs text-muted-foreground">{categoryLabel(deal.category)}</span>
      {deal.frente ? <FrenteStep frente={deal.frente} showLink={false} className="border-t border-white/[0.05] pt-2" /> : null}
    </button>
  );
}

/** Oportunidade: título, cliente, próximo passo, retorno e valor estimado (respeita ocultar). */
export function OpportunityCard({ deal, today, hidden, onOpen, age, compact = false }) {
  const value = formatCents(deal.est_value_cents, hidden);
  const step = String(deal.next_step || '').trim();
  return (
    <button
      type="button"
      onClick={() => onOpen(deal)}
      className={cn(
        'group flex w-full min-w-0 flex-col gap-1.5 p-3.5 text-left',
        ROW_SURFACE,
        FOCUS_RING,
        PRESS,
        deal.followup_overdue && 'border-domain-gold/25',
      )}
      style={{ borderInlineStart: `3px solid ${stageColor(deal.stage)}` }}
      data-testid="oportunidade-cartao"
    >
      <span className="praxis-card-title text-sm leading-snug text-stone-100 [overflow-wrap:anywhere] group-hover:text-white">
        {deal.title}
      </span>
      <span className="truncate text-xs text-muted-foreground">{deal.client?.name || 'Sem cliente'}</span>
      {age && <span className="text-xs text-muted-foreground">{age.days === null ? 'Sem data de entrada' : age.days === 0 ? 'Entrou no estágio hoje' : `Há ${age.days} ${age.days === 1 ? 'dia' : 'dias'} no estágio`}</span>}
      {!compact && step ? (
        <span className="line-clamp-2 text-[13px] leading-snug text-stone-300 [text-wrap:pretty]">{step}</span>
      ) : null}
      {deal.next_step_due || value ? (
        <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pt-0.5">
          <DueLabel deal={deal} today={today} />
          {value ? <span className="ml-auto inline-flex flex-wrap items-center justify-end gap-1.5 text-xs tabular-nums text-stone-300">{value}<ConfirmedMoney deal={deal} /></span> : null}
        </span>
      ) : null}
    </button>
  );
}

/** Cabeçalho tocável de um grupo de cliente. */
export function ClientGroupHeader({ name, meta, onOpen }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        'group flex min-h-11 w-full min-w-0 items-center justify-between gap-3 rounded-lg px-1 text-left',
        FOCUS_RING,
      )}
      aria-label={`Abrir cliente ${name}`}
    >
      <span className="min-w-0">
        <span className="praxis-card-title block truncate text-sm text-stone-100 group-hover:text-white">{name}</span>
        {meta ? <span className="block truncate text-xs text-muted-foreground">{meta}</span> : null}
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden />
    </button>
  );
}

/** Sem leitura: diz de onde a leitura vai vir. Nunca R$ 0, nunca verde. */
export function NoReadingBlock({ title, sentence, icon, testId, onOpen }) {
  return (
    <PraxisEmptyState compact icon={icon} title={`${title} · Sem leitura`} description={sentence}
      actionLabel={`Abrir ${title}`} onAction={onOpen} data-testid={testId} data-reading="none" />
  );
}

/** Linha do tempo: data, autor, tipo e o que aconteceu. */
export function BusinessTimeline({ events = [], today, actionLabel, onAction }) {
  if (!events.length) {
    return <PraxisEmptyState compact title="Nada registrado ainda." actionLabel={actionLabel} onAction={onAction} />;
  }
  return (
    <ol className="space-y-3" data-testid="linha-do-tempo">
      {events.map((event) => {
        const view = describeEvent(event);
        const change = stageTransition(event);
        return (
          <li key={event.id} className="relative min-w-0 pl-4">
            <span aria-hidden className="absolute left-0 top-1.5 h-1.5 w-1.5 rounded-full bg-domain-gold/70" />
            <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground/80">
              <span className="tabular-nums">{formatDueDate(event.date, today)}</span>
              <span>{actorLabel(event.actor)}</span>
              <span className="rounded-full border border-white/10 px-1.5 text-[10px]">{view.label}</span>
            </p>
            <p className="mt-0.5 text-[13px] leading-relaxed text-stone-200/90 [overflow-wrap:anywhere]">{change && !view.detail ? <StageChange change={change} /> : view.text}</p>
            {view.detail ? <p className="text-xs text-muted-foreground">{change ? <StageChange change={change} /> : view.detail}</p> : null}
          </li>
        );
      })}
    </ol>
  );
}

/** Pequeno bloco de seção do detalhe. */
export function DetailSection({ title, children, className, trailing, testId }) {
  return (
    <section className={cn('space-y-2.5 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4', className)} data-testid={testId}>
      <div className="flex min-h-6 items-center justify-between gap-3">
        <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
        {trailing}
      </div>
      {children}
    </section>
  );
}
