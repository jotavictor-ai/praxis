import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  BookOpen,
  Briefcase,
  Check,
  Clapperboard,
  Flame,
  Lightbulb,
  ListTodo,
  Lock,
  Plug,
  Repeat,
  SlidersHorizontal,
  Sparkles,
  Target,
  Wallet,
} from 'lucide-react';
import PraxiaAvatar from '@/components/praxia/PraxiaAvatar';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Checkbox } from '@/components/ui/checkbox';
import { Textarea } from '@/components/ui/textarea';
import { motionTransition } from '@/lib/motion';
import { splitFallbackTasks } from '@/lib/onboarding';
import {
  AI_MODES,
  ONBOARDING_GOALS,
  aiModeLabel,
  getGoalPlanBadge,
  summarizeActiveModules,
} from '@/lib/onboardingGoals';
import { getModulePlanState } from '@/lib/planAccess';
import { cn } from '@/lib/utils';

const GOAL_ICONS = {
  rotina: Flame,
  tarefas: ListTodo,
  estudos: BookOpen,
  metas: Target,
  dinheiro: Wallet,
  ideias: Lightbulb,
  trabalho: Briefcase,
  conteudo: Clapperboard,
};

const QUICK_EXAMPLES = [
  'Responder o orçamento, pagar a luz e ligar para o dentista às 15h',
  'Organizar a semana, revisar tarefas e separar 20 min de foco',
];

function AnimatedXpNumber({ value, reduced }) {
  const [shown, setShown] = useState(reduced ? value : 0);

  useEffect(() => {
    if (reduced) {
      setShown(value);
      return undefined;
    }
    const start = performance.now();
    const duration = 280;
    let rafId = 0;
    const tick = (now) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setShown(Math.round(value * eased));
      if (progress < 1) rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [value, reduced]);

  return <span className="tabular-nums">+{shown} XP</span>;
}

export function StepWelcome({ firstName, titleId, reduced }) {
  const entrance = motionTransition('progress', reduced);

  return (
    <div className="my-auto flex flex-col items-center py-6 text-center sm:py-10" data-testid="onboarding-step-1">
      <motion.div
        initial={reduced ? false : { opacity: 0, scale: 0.94, y: 6 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={entrance}
        className="relative mb-6 flex items-center justify-center"
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -inset-3 rounded-full border border-ai/20 bg-ai/[0.06]"
        />
        <PraxiaAvatar state="disponivel" size="xl" />
      </motion.div>

      <motion.div
        initial={reduced ? false : { opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ ...entrance, delay: reduced ? 0 : 0.06 }}
        className="max-w-md space-y-3"
      >
        <p className="inline-flex items-center gap-1.5 rounded-full border border-ai/30 bg-ai/10 px-3 py-1 text-xs font-medium text-ai-foreground">
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          <span>praxIA</span>
        </p>

        <h2
          id={titleId}
          className="praxis-title text-3xl font-bold leading-tight text-foreground text-balance sm:text-4xl"
        >
          {firstName ? `Oi, ${firstName}.` : 'Oi, boas-vindas.'}
        </h2>

        <p className="text-base leading-relaxed text-muted-foreground text-pretty">
          Em dois minutos sua Praxis fica com a sua cara.
        </p>
      </motion.div>
    </div>
  );
}

export function StepGoals({
  titleId,
  selectedGoals,
  onToggleGoal,
  user,
  busy,
  firstFocusRef,
  reduced,
}) {
  const checkTransition = motionTransition('press', reduced);

  return (
    <div className="space-y-4" data-testid="onboarding-step-2">
      <div className="space-y-1.5">
        <h2
          id={titleId}
          className="praxis-title text-2xl font-bold leading-tight text-foreground text-balance"
        >
          O que você quer organizar?
        </h2>
        <p className="text-sm leading-relaxed text-muted-foreground text-pretty">
          Escolha o que importa agora. Dá para mudar depois em Configurações.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {ONBOARDING_GOALS.map((goal, index) => {
          const Icon = GOAL_ICONS[goal.id] || ListTodo;
          const selected = selectedGoals.includes(goal.id);
          const planBadge = getGoalPlanBadge(goal.id, user);

          return (
            <button
              key={goal.id}
              ref={index === 0 ? firstFocusRef : undefined}
              type="button"
              aria-pressed={selected}
              data-goal-id={goal.id}
              disabled={busy}
              onClick={() => onToggleGoal(goal.id)}
              className={cn(
                'praxis-interactive flex min-h-[64px] w-full min-w-0 items-start gap-3 rounded-xl border p-3.5 text-left transition-[border-color,background-color,transform] duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:pointer-events-none disabled:opacity-50 motion-reduce:transform-none motion-reduce:transition-none',
                selected
                  ? 'border-primary/60 bg-primary/12'
                  : 'border-border bg-background/40 hover:border-white/20 hover:bg-white/[0.04]',
              )}
            >
              <span
                className={cn(
                  'mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors duration-150 motion-reduce:transition-none',
                  selected
                    ? 'border-primary/45 bg-primary/18 text-primary'
                    : 'border-border bg-card text-muted-foreground',
                )}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
              </span>

              <span className="min-w-0 flex-1">
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0 flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-semibold leading-snug text-foreground">
                      {goal.label}
                    </span>
                    {planBadge ? (
                      <span
                        data-testid={`goal-plan-badge-${goal.id}`}
                        className="inline-flex shrink-0 items-center gap-1 rounded-full border border-primary/35 bg-primary/12 px-2 py-0.5 text-[11px] font-medium leading-4 text-primary"
                      >
                        <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                        <span>{planBadge.label}</span>
                      </span>
                    ) : null}
                  </span>

                  <span
                    aria-hidden="true"
                    className={cn(
                      'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors duration-150 motion-reduce:transition-none',
                      selected
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-transparent',
                    )}
                  >
                    {selected ? (
                      <motion.span
                        initial={reduced ? false : { scale: 0.75, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={checkTransition}
                      >
                        <Check className="h-3 w-3 stroke-[2.75]" />
                      </motion.span>
                    ) : null}
                  </span>
                </span>
                <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                  {goal.description}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {selectedGoals.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          Sem marcar nada, começamos com Rotina e hábitos.
        </p>
      ) : null}
    </div>
  );
}

export function StepAiMode({
  titleId,
  aiMode,
  onSelectAiMode,
  busy,
  firstFocusRef,
  reduced,
}) {
  const checkTransition = motionTransition('press', reduced);

  const handleRadioKeyDown = (event, index) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowRight' && event.key !== 'ArrowUp' && event.key !== 'ArrowLeft') {
      return;
    }
    event.preventDefault();
    const delta = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1;
    const nextIndex = (index + delta + AI_MODES.length) % AI_MODES.length;
    onSelectAiMode(AI_MODES[nextIndex].id);
  };

  return (
    <div className="space-y-4" data-testid="onboarding-step-3">
      <div className="space-y-1.5">
        <h2
          id={titleId}
          className="praxis-title text-2xl font-bold leading-tight text-foreground text-balance"
        >
          Como você quer usar IA?
        </h2>
        <p className="text-sm leading-relaxed text-muted-foreground text-pretty">
          Escolha o papel da IA no seu dia. Você pode trocar quando quiser.
        </p>
      </div>

      <div
        role="radiogroup"
        aria-labelledby={titleId}
        className="space-y-2.5"
      >
        {AI_MODES.map((option, index) => {
          const selected = aiMode === option.id;
          const isPraxia = option.id === 'praxia';
          const Icon = option.id === 'own' ? Plug : SlidersHorizontal;

          return (
            <button
              key={option.id}
              ref={index === 0 ? firstFocusRef : undefined}
              type="button"
              role="radio"
              aria-checked={selected}
              data-ai-mode={option.id}
              disabled={busy}
              onClick={() => onSelectAiMode(option.id)}
              onKeyDown={(e) => handleRadioKeyDown(e, index)}
              className={cn(
                'praxis-interactive flex min-h-[76px] w-full min-w-0 items-start gap-3.5 rounded-xl border p-4 text-left transition-[border-color,background-color,transform] duration-150 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:pointer-events-none disabled:opacity-50 motion-reduce:transform-none motion-reduce:transition-none',
                selected
                  ? isPraxia
                    ? 'border-ai/60 bg-ai/12'
                    : 'border-primary/60 bg-primary/12'
                  : 'border-border bg-background/40 hover:border-white/20 hover:bg-white/[0.04]',
              )}
            >
              {isPraxia ? (
                <PraxiaAvatar state={selected ? 'disponivel' : 'disponivel'} size="sm" className="mt-0.5" />
              ) : (
                <span
                  className={cn(
                    'mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors duration-150 motion-reduce:transition-none',
                    selected
                      ? 'border-primary/45 bg-primary/18 text-primary'
                      : 'border-border bg-card text-muted-foreground',
                  )}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
              )}

              <span className="min-w-0 flex-1 space-y-1">
                <span className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-foreground sm:text-base">
                    {option.title}
                  </span>
                  <span
                    aria-hidden="true"
                    className={cn(
                      'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors duration-150 motion-reduce:transition-none',
                      selected
                        ? isPraxia
                          ? 'border-ai bg-ai text-background'
                          : 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-transparent',
                    )}
                  >
                    {selected ? (
                      <motion.span
                        initial={reduced ? false : { scale: 0.75, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={checkTransition}
                      >
                        <Check className="h-3 w-3 stroke-[2.75]" />
                      </motion.span>
                    ) : null}
                  </span>
                </span>
                <span className="block text-xs leading-relaxed text-muted-foreground sm:text-sm">
                  {option.description}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function StepFirstConquest({
  titleId,
  tasksTextareaId,
  tasksText,
  onChangeText,
  asHabit,
  onToggleAsHabit,
  createdItems,
  conqueredIds,
  awardedXp,
  completingItemId,
  onConquerItem,
  error,
  busy,
  firstFocusRef,
  reduced,
}) {
  const previewCount = createdItems.length === 0 ? splitFallbackTasks(tasksText, 3).length : 0;
  const hasConquered = conqueredIds.length > 0;
  const xpMotion = motionTransition('feedback', reduced);

  return (
    <div className="space-y-4" data-testid="onboarding-step-4">
      <div className="flex items-start gap-3">
        <PraxiaAvatar
          state={hasConquered ? 'concluido' : createdItems.length > 0 ? 'executando' : 'disponivel'}
          size="md"
          className="mt-0.5"
        />
        <div className="min-w-0 space-y-1">
          <h2
            id={titleId}
            className="praxis-title text-2xl font-bold leading-tight text-foreground text-balance"
          >
            {createdItems.length > 0 ? 'Conclua sua primeira conquista' : 'Sua primeira conquista'}
          </h2>
          <p className="text-sm leading-relaxed text-muted-foreground text-pretty">
            {createdItems.length > 0
              ? 'Toque no círculo de uma delas para marcar como feita agora e ganhar seu primeiro XP.'
              : 'Escreva de 1 a 3 coisas para hoje. Separamos na hora para você já marcar uma.'}
          </p>
        </div>
      </div>

      {createdItems.length === 0 ? (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <label htmlFor={tasksTextareaId} className="block text-sm font-medium text-foreground">
              O que você quer fazer hoje?
            </label>
            <Textarea
              ref={firstFocusRef}
              id={tasksTextareaId}
              value={tasksText}
              onChange={(event) => onChangeText(event.target.value)}
              rows={3}
              disabled={busy}
              placeholder="Ex.: responder o orçamento, pagar a luz, ligar para o dentista às 15h"
              className="min-h-[96px] w-full resize-none rounded-xl border-border bg-background/60 p-3.5 text-base leading-relaxed text-foreground placeholder:text-muted-foreground focus-visible:ring-primary sm:text-sm"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl border border-border bg-background/40 px-3.5 py-2 text-sm text-foreground transition-colors hover:border-white/20">
              <Checkbox
                checked={asHabit}
                disabled={busy}
                onCheckedChange={(checked) => onToggleAsHabit(Boolean(checked))}
                aria-label="Repetir todo dia como hábito"
              />
              <Repeat className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              <span>Repetir todo dia</span>
            </label>

            {previewCount > 0 ? (
              <span className="text-xs font-medium tabular-nums text-muted-foreground">
                {previewCount === 1
                  ? `1 ${asHabit ? 'hábito' : 'tarefa'} pronta`
                  : `${previewCount} ${asHabit ? 'hábitos' : 'tarefas'} prontas`}
              </span>
            ) : null}
          </div>

          {!tasksText.trim() ? (
            <div className="flex flex-wrap gap-2 pt-1">
              {QUICK_EXAMPLES.map((example) => (
                <button
                  key={example}
                  type="button"
                  disabled={busy}
                  onClick={() => onChangeText(example)}
                  className="inline-flex min-h-11 max-w-full items-center rounded-full border border-border/80 bg-background/35 px-3.5 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="truncate">Usar exemplo: {example}</span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : (
        <div className="space-y-3">
          {hasConquered ? (
            <motion.div
              initial={reduced ? false : { opacity: 0, scale: 0.96, y: 4 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={xpMotion}
              role="status"
              aria-live="polite"
              data-testid="onboarding-xp-reward"
              className="flex items-center justify-between gap-3 rounded-xl border border-primary/40 bg-primary/12 px-4 py-3"
            >
              <div className="min-w-0">
                <p className="text-sm font-semibold text-foreground">Primeira conquista registrada</p>
                <p className="text-xs text-muted-foreground">Já entrou no seu placar de hoje.</p>
              </div>
              <span className="shrink-0 rounded-full border border-primary/40 bg-primary/20 px-3 py-1 font-display text-base font-bold text-primary">
                <AnimatedXpNumber value={awardedXp || 15} reduced={reduced} />
              </span>
            </motion.div>
          ) : null}

          <ul className="space-y-2" data-testid="onboarding-created-items">
            {createdItems.map((item, index) => {
              const isDone = conqueredIds.includes(String(item.id));
              const isSavingThis = completingItemId === String(item.id);
              return (
                <li
                  key={item.id}
                  data-done={isDone ? 'true' : 'false'}
                  className="praxis-board-card flex min-w-0 items-center gap-3 rounded-xl px-3 py-2.5"
                >
                  <button
                    ref={index === 0 ? firstFocusRef : undefined}
                    type="button"
                    disabled={busy || isDone || Boolean(completingItemId)}
                    aria-pressed={isDone}
                    aria-label={isDone ? `Concluída: ${item.title}` : `Concluir ${item.title}`}
                    onClick={(event) => onConquerItem(item, event.currentTarget)}
                    className={cn(
                      'flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 transition-[border-color,background-color,transform] duration-150 active:scale-[0.95] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default motion-reduce:transform-none motion-reduce:transition-none',
                      isDone
                        ? 'border-success bg-success text-background'
                        : 'border-primary/50 bg-background/50 text-transparent hover:border-primary hover:bg-primary/10',
                    )}
                  >
                    <Check
                      className={cn('h-5 w-5 stroke-[2.5]', isSavingThis && 'opacity-50')}
                      aria-hidden="true"
                    />
                  </button>
                  <div className="min-w-0 flex-1">
                    <p
                      className={cn(
                        'break-words text-sm font-medium leading-snug',
                        isDone ? 'text-muted-foreground line-through' : 'text-foreground',
                      )}
                    >
                      {item.title}
                    </p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span>{item.kind === 'habit' ? 'Hábito diário' : 'Hoje'}</span>
                      {item.time ? (
                        <span className="font-mono tabular-nums text-primary">{item.time}</span>
                      ) : null}
                      {isDone ? (
                        <span className="font-medium text-success-foreground">Feita</span>
                      ) : null}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-sm text-foreground"
        >
          {error}
        </div>
      ) : null}
    </div>
  );
}

export function StepReady({
  titleId,
  modulesMap,
  aiMode,
  createdItems,
  conqueredIds,
  awardedXp,
  user,
  reduced,
}) {
  const activeModules = summarizeActiveModules(modulesMap);
  const entrance = motionTransition('feedback', reduced);

  return (
    <div className="space-y-5" data-testid="onboarding-step-5">
      <div className="flex items-start gap-3.5">
        <motion.div
          initial={reduced ? false : { opacity: 0, scale: 0.94 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={entrance}
        >
          <PraxiaAvatar state="concluido" size="lg" />
        </motion.div>
        <div className="min-w-0 space-y-1">
          <h2
            id={titleId}
            className="praxis-title text-2xl font-bold leading-tight text-foreground text-balance sm:text-3xl"
          >
            Sua Praxis está pronta
          </h2>
          <p className="text-sm leading-relaxed text-muted-foreground text-pretty">
            Tudo organizado do seu jeito. Você pode ajustar qualquer escolha depois em Configurações.
          </p>
        </div>
      </div>

      {/* Resumo único com divisores finos (sem card dentro de card) */}
      <div className="divide-y divide-white/[0.07] rounded-2xl border border-border bg-background/45">
        <div className="space-y-2.5 p-4">
          <p className="text-xs font-medium text-muted-foreground">Ligado no seu menu</p>
          <div className="flex flex-wrap gap-1.5" data-testid="onboarding-summary-modules">
            {activeModules.map((mod) => {
              const planState = getModulePlanState(mod.id, user);
              return (
                <StatusBadge
                  key={mod.id}
                  tone={planState.access === 'locked' ? 'gold' : 'neutral'}
                  icon={planState.access === 'locked' ? Lock : undefined}
                >
                  {planState.access === 'locked' && planState.onboardingBadge
                    ? `${mod.label} (${planState.onboardingBadge})`
                    : mod.label}
                </StatusBadge>
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 p-4">
          <p className="text-xs font-medium text-muted-foreground">Como usar IA</p>
          <p className="text-sm font-medium text-foreground" data-testid="onboarding-summary-ai">
            {aiModeLabel(aiMode)}
          </p>
        </div>

        <div className="space-y-2 p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-muted-foreground">Seu dia hoje</p>
            {conqueredIds.length > 0 ? (
              <StatusBadge tone="gold">+{awardedXp || 15} XP</StatusBadge>
            ) : null}
          </div>
          {createdItems.length > 0 ? (
            <ul className="space-y-1.5" data-testid="onboarding-summary-tasks">
              {createdItems.map((item) => {
                const done = conqueredIds.includes(String(item.id));
                return (
                  <li key={item.id} className="flex items-center gap-2 text-sm text-foreground">
                    <span
                      aria-hidden="true"
                      className={cn(
                        'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                        done ? 'border-success bg-success text-background' : 'border-border',
                      )}
                    >
                      {done ? <Check className="h-2.5 w-2.5 stroke-[3]" /> : null}
                    </span>
                    <span className={cn('min-w-0 truncate', done && 'text-muted-foreground line-through')}>
                      {item.title}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">
              Seu Hoje já está pronto para receber a primeira tarefa.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
