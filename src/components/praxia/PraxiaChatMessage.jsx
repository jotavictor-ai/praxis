import React from 'react';
import { Link } from 'react-router-dom';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowRight, Clock, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/shared/StatusBadge';
import PraxiaMascot from './PraxiaMascot';
import PraxiaActionCard from './PraxiaActionCard';
import { motionTransition } from '@/lib/motion';
import { formatResetLabel, formatResetTime, safeInternalLink } from '@/lib/praxiaChat';
import { cn } from '@/lib/utils';

const shortDate = (date) => (date ? `${date.slice(8, 10)}/${date.slice(5, 7)}` : '');
const countLabel = (value, singular, plural) => `${value} ${value === 1 ? singular : plural}`;

const brl = (value) => Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const isCount = (value) => Number.isInteger(value) && value >= 0;

/** Contagens simples das respostas locais, na ordem em que aparecem no texto. */
export function buildSimpleFacts(facts) {
  if (!facts || typeof facts !== 'object') return [];
  const out = [];
  if (isCount(facts.tasks_today)) out.push({ key: 'tasks-today', label: countLabel(facts.tasks_today, 'tarefa hoje', 'tarefas hoje') });
  if (isCount(facts.overdue)) out.push({ key: 'overdue', label: countLabel(facts.overdue, 'atrasada', 'atrasadas') });
  if (isCount(facts.habits_pending)) out.push({ key: 'habits-pending', label: countLabel(facts.habits_pending, 'hábito pendente', 'hábitos pendentes') });
  if (isCount(facts.calendar_events)) out.push({ key: 'calendar', label: countLabel(facts.calendar_events, 'compromisso na agenda', 'compromissos na agenda') });
  if (isCount(facts.goals)) out.push({ key: 'goals', label: countLabel(facts.goals, 'meta ativa', 'metas ativas') });
  if (Number.isFinite(facts.safe_to_spend)) out.push({ key: 'safe', label: `${brl(facts.safe_to_spend)} livres` });
  return out;
}

function LocalFactsStrip({ facts }) {
  if (!facts || typeof facts !== 'object') return null;
  const period = facts.week_start
    ? `${shortDate(facts.week_start)} a ${shortDate(facts.through)}`
    : facts.date
      ? `Hoje, ${shortDate(facts.date)}`
      : '';
  // Contagens das respostas locais da Fase B (hoje, atrasadas, hábitos pendentes, agenda, metas, saldo):
  // o cartão mostra a mesma base que o texto usou, nunca "sem registros" quando a resposta trouxe dado.
  const simpleFacts = buildSimpleFacts(facts);
  const hasAnyFact = Boolean(facts.habits || facts.tasks || facts.focus || facts.streak_days != null || simpleFacts.length);

  return (
    <div
      data-testid="praxia-evidence"
      className="mt-3 space-y-2 rounded-xl border border-white/[0.07] bg-background/50 p-3 text-xs text-muted-foreground"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium text-foreground/85">Base desta resposta</p>
        {period ? (
          <p data-testid="praxia-period" className="font-mono text-[11px] tabular-nums text-muted-foreground">
            Período: {period}
          </p>
        ) : null}
      </div>
      {hasAnyFact ? (
        <div className="flex flex-wrap gap-1.5 tabular-nums">
          {facts.habits ? (
            <span
              data-testid="fact-habits"
              className="rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-0.5 text-foreground/85"
            >
              {facts.habits.done} de {facts.habits.due} hábitos previstos
            </span>
          ) : null}
          {facts.tasks ? (
            <span
              data-testid="fact-tasks"
              className="rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-0.5 text-foreground/85"
            >
              {countLabel(facts.tasks.open, 'tarefa', 'tarefas')} em aberto
              {facts.tasks.postponed != null ? ` · ${countLabel(facts.tasks.postponed, 'adiada', 'adiadas')}` : ''}
              {facts.tasks.overdue != null ? ` · ${countLabel(facts.tasks.overdue, 'vencida', 'vencidas')}` : ''}
            </span>
          ) : null}
          {facts.focus ? (
            <span
              data-testid="fact-focus"
              className="rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-0.5 text-foreground/85"
            >
              {countLabel(facts.focus.sessions, 'sessão', 'sessões')} de foco
              {facts.focus.minutes == null ? '' : ` · ${facts.focus.minutes} min`}
            </span>
          ) : null}
          {simpleFacts.map((fact) => (
            <span
              key={fact.key}
              data-testid={`fact-${fact.key}`}
              className="rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-0.5 text-foreground/85"
            >
              {fact.label}
            </span>
          ))}
          {facts.streak_days != null ? (
            <span
              data-testid="fact-streak"
              className="rounded-full border border-primary/25 bg-primary/10 px-2.5 py-0.5 text-primary"
            >
              {countLabel(facts.streak_days, 'dia', 'dias')} de sequência
            </span>
          ) : null}
        </div>
      ) : (
        <p>Sem registros para esta resposta</p>
      )}
    </div>
  );
}

/**
 * Bolha de mensagem da conversa aberta da PraxIA.
 * Segurança (FROZEN 8.2 e 8.3): `message.text` é SEMPRE renderizado como texto puro.
 * Nada de markdown, HTML, link automático ou imagem dentro da resposta.
 */
export default function PraxiaChatMessage({
  message,
  busyActionMap = {},
  onConfirmAction,
  onCancelAction,
  onRetryMessage,
}) {
  const reduced = Boolean(useReducedMotion());
  const isUser = message.role === 'user';
  const transition = motionTransition('feedback', reduced);

  if (isUser) {
    return (
      <motion.article
        data-testid="praxia-msg-user"
        aria-label="Sua mensagem"
        initial={reduced ? false : { opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={transition}
        className="flex justify-end"
      >
        <div className="max-w-[88%] rounded-2xl rounded-tr-md border border-ai/35 bg-ai/18 px-4 py-3 text-[15px] leading-relaxed text-foreground shadow-elev-1 sm:max-w-[78%]">
          <p className="whitespace-pre-wrap break-words">{message.text}</p>
        </div>
      </motion.article>
    );
  }

  const actions = Array.isArray(message.actions) ? message.actions : [];
  const isLimit = message.route === 'limit';

  if (isLimit) {
    const planAction = actions.find((item) => safeInternalLink(item?.link));
    const planLink = planAction ? safeInternalLink(planAction.link) : null;
    const otherActions = actions.filter((item) => item !== planAction);
    const resetLabel = formatResetLabel(message.usage?.resets_at) || (
      formatResetTime(message.usage?.resets_at) ? `Zera às ${formatResetTime(message.usage?.resets_at)}` : ''
    );

    return (
      <motion.article
        data-testid="praxia-msg-assistant"
        aria-label="Aviso de limite da PraxIA"
        initial={reduced ? false : { opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={transition}
        className="flex items-start gap-2.5"
      >
        <PraxiaMascot estado="parado" tamanho={26} decorative className="mt-1" />
        <div className="min-w-0 max-w-[92%] flex-1 space-y-2.5 sm:max-w-[84%]">
          <div
            data-testid="praxia-limit-card"
            className="rounded-2xl rounded-tl-md border border-primary/35 bg-primary/[0.06] p-4 shadow-elev-1"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="praxis-card-title text-sm text-foreground">
                Limite de conversas de hoje
              </p>
              {resetLabel ? (
                <StatusBadge tone="gold" icon={Clock} className="tabular-nums" data-testid="praxia-limit-reset">
                  {resetLabel}
                </StatusBadge>
              ) : null}
            </div>
            <p
              data-testid="praxia-reply-text"
              className="mt-2 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-foreground/95"
            >
              {message.text}
            </p>
            {planLink ? (
              <div className="mt-3.5">
                <Button asChild shape="pill" className="h-auto min-h-11 px-5 py-2.5 font-semibold">
                  <Link to={planLink}>
                    <span>Ver planos</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </Button>
              </div>
            ) : null}
          </div>

          {otherActions.length > 0 ? (
            <div className="space-y-2">
              {otherActions.map((action, index) => (
                <PraxiaActionCard
                  key={`${message.id}-act-${index}`}
                  action={action}
                />
              ))}
            </div>
          ) : null}
        </div>
      </motion.article>
    );
  }

  const mascotState = actions.some((a) => a.status === 'done') && message.route === 'confirm'
    ? 'comemorando'
    : 'parado';

  return (
    <motion.article
      data-testid="praxia-msg-assistant"
      data-route={message.route || undefined}
      aria-label="Resposta da PraxIA"
      initial={reduced ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={transition}
      className="flex items-start gap-2.5"
    >
      <PraxiaMascot estado={mascotState} tamanho={26} decorative className="mt-1" />
      <div className="min-w-0 max-w-[92%] flex-1 space-y-2.5 sm:max-w-[84%]">
        <div
          className={cn(
            'rounded-2xl rounded-tl-md border px-4 py-3 shadow-elev-1',
            message.isError
              ? 'border-destructive/35 bg-destructive/[0.08]'
              : 'border-ai/22 bg-card/95',
          )}
        >
          <p
            data-testid="praxia-reply-text"
            className="whitespace-pre-wrap break-words text-[15px] leading-relaxed text-foreground/95"
          >
            {message.text}
          </p>

          {message.route === 'local' && message.facts ? (
            <LocalFactsStrip facts={message.facts} />
          ) : null}

          {message.isError && message.retryMessage && onRetryMessage ? (
            <div className="mt-3">
              <Button
                type="button"
                variant="outline"
                shape="pill"
                onClick={() => onRetryMessage(message.retryMessage)}
                className="h-auto min-h-11 px-4 text-sm font-medium"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                <span>Tentar de novo</span>
              </Button>
            </div>
          ) : null}
        </div>

        {actions.length > 0 ? (
          <div className="space-y-2" data-testid="praxia-actions-group">
            {actions.map((action, index) => {
              const actionKey = action.action_id || `${message.id}-act-${index}`;
              const resolvedState = action.action_id
                ? message.resolvedActionIds?.[action.action_id] || null
                : null;
              const busyDecision = action.action_id
                ? busyActionMap[action.action_id] || null
                : null;
              return (
                <PraxiaActionCard
                  key={actionKey}
                  action={action}
                  resolvedState={resolvedState}
                  busyDecision={busyDecision}
                  onConfirm={(act) => onConfirmAction?.(message.id, act)}
                  onCancel={(act) => onCancelAction?.(message.id, act)}
                  onRetry={
                    action.status === 'failed' && message.retryMessage && onRetryMessage
                      ? () => onRetryMessage(message.retryMessage)
                      : undefined
                  }
                />
              );
            })}
          </div>
        ) : null}
      </div>
    </motion.article>
  );
}
