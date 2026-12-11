import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { motion, useReducedMotion } from 'framer-motion';
import {
  Briefcase,
  Check,
  Flame,
  Lightbulb,
  ListTodo,
  Plus,
  ShoppingBag,
  Target,
  Timer,
  Wallet,
} from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { useAuth } from '@/lib/AuthContext';
import { useFortalezaToday } from '@/hooks/useFortalezaToday';
import { latestRelease } from '@/data/changelog';
import { markReleaseSeen } from '@/lib/whatsNew';
import { writeEnabledModules } from '@/lib/modules';
import { motionTransition } from '@/lib/motion';
import {
  DEFAULT_SELECTED_MODULE_IDS,
  MAX_HABIT_TITLE_LENGTH,
  MAX_ONBOARDING_HABITS,
  ONBOARDING_MODULE_CARDS,
  PARSE_VOICE_TIMEOUT_MS,
  SUGGESTED_HABITS,
  addCustomOnboardingHabit,
  buildDefaultOnboardingModulesMap,
  buildOnboardingHabitPayload,
  buildOnboardingModulesMap,
  buildOnboardingTaskPayload,
  createPendingOnboardingItems,
  firstNameOf,
  parseTasksWithTimeout,
  toggleOnboardingHabit,
} from '@/lib/onboarding';
import { WEEK_QUERY_KEY } from '@/components/dashboard/WeekPanel';
import PraxiaAvatar from '@/components/praxia/PraxiaAvatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

const MODULE_ICONS = {
  'tarefas-sempre': ListTodo,
  'habitos-sempre': Flame,
  foco: Timer,
  financas: Wallet,
  metas: Target,
  ideias: Lightbulb,
  compras: ShoppingBag,
  negocios: Briefcase,
};

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'textarea:not([disabled])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function getFocusableElements(container) {
  if (!container) return [];
  return [...container.querySelectorAll(FOCUSABLE_SELECTOR)].filter((el) => {
    if (el.getAttribute('aria-hidden') === 'true') return false;
    return el.getClientRects().length > 0;
  });
}

function habitNormalizedKey(title) {
  return String(title || '').trim().toLocaleLowerCase('pt-BR');
}

export default function OnboardingGate() {
  const { user, updateOnboarding } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const today = useFortalezaToday();
  const prefersReducedMotion = useReducedMotion();

  const titleId = useId();
  const customHabitInputId = useId();
  const tasksTextareaId = useId();

  const dialogRef = useRef(null);
  const stepFocusRef = useRef(null);
  const customInputRef = useRef(null);
  const listHeadingRef = useRef(null);
  const busyRef = useRef(false);
  const parseSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const createdHabitsRef = useRef(new Set());
  const createdTasksRef = useRef(new Set());

  // 1 | 2 | 3 | 'done'
  const [step, setStep] = useState(1);
  const [selectedModules, setSelectedModules] = useState(() => [...DEFAULT_SELECTED_MODULE_IDS]);

  // Passo 2 · Hábitos
  const [selectedHabits, setSelectedHabits] = useState([]);
  const [customHabits, setCustomHabits] = useState([]);
  const [customOpen, setCustomOpen] = useState(false);
  const [customDraft, setCustomDraft] = useState('');
  const [customHint, setCustomHint] = useState('');
  const [savingHabits, setSavingHabits] = useState(false);
  const [habitsError, setHabitsError] = useState('');

  // Passo 3 · Tarefas de hoje
  const [tasksText, setTasksText] = useState('');
  const [organizing, setOrganizing] = useState(false);
  const [draftTasks, setDraftTasks] = useState(null);
  const [usedFallback, setUsedFallback] = useState(false);
  const [savingTasks, setSavingTasks] = useState(false);
  const [tasksError, setTasksError] = useState('');

  // Fechamento / Pular tudo
  const [skippingAll, setSkippingAll] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [globalError, setGlobalError] = useState('');

  const busy = savingHabits || organizing || savingTasks || skippingAll || completing;
  const firstName = useMemo(() => firstNameOf(user), [user]);
  const numericStep = step === 'done' ? 3 : step;

  useEffect(() => {
    mountedRef.current = true;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      mountedRef.current = false;
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  // Esc nunca fecha o onboarding; Tab fica preso dentro do diálogo.
  useEffect(() => {
    const onWindowKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const onFocusIn = (event) => {
      const dialog = dialogRef.current;
      if (!dialog || dialog.contains(event.target)) return;
      const focusables = getFocusableElements(dialog);
      (stepFocusRef.current || focusables[0])?.focus?.({ preventScroll: true });
    };
    window.addEventListener('keydown', onWindowKeyDown, true);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      window.removeEventListener('keydown', onWindowKeyDown, true);
      document.removeEventListener('focusin', onFocusIn);
    };
  }, []);

  // Foco no primeiro controle a cada mudança de passo.
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const target = stepFocusRef.current || getFocusableElements(dialogRef.current)[0];
      target?.focus?.({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [step]);

  useEffect(() => {
    if (customOpen) {
      const frame = window.requestAnimationFrame(() => {
        customInputRef.current?.focus?.({ preventScroll: true });
      });
      return () => window.cancelAnimationFrame(frame);
    }
    return undefined;
  }, [customOpen]);

  const handleDialogKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.key !== 'Tab') return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const focusables = getFocusableElements(dialog);
    if (focusables.length === 0) {
      event.preventDefault();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (!dialog.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
      return;
    }
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const invalidateTodayQueries = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['tasks'] });
    queryClient.invalidateQueries({ queryKey: ['dashboardTasks'] });
    queryClient.invalidateQueries({ queryKey: ['allTasks'] });
    queryClient.invalidateQueries({ queryKey: ['pendingTasks'] });
    queryClient.invalidateQueries({ queryKey: ['habits'] });
    queryClient.invalidateQueries({ queryKey: ['allHabits'] });
    queryClient.invalidateQueries({ queryKey: ['habitLogs'] });
    queryClient.invalidateQueries({ queryKey: ['dayStreak'] });
    queryClient.invalidateQueries({ queryKey: ['yearMap'] });
    queryClient.invalidateQueries({ queryKey: [WEEK_QUERY_KEY] });
    queryClient.invalidateQueries({ queryKey: ['gamification'] });
  }, [queryClient]);

  const toggleModule = (moduleId) => {
    if (busy) return;
    setSelectedModules((current) =>
      current.includes(moduleId)
        ? current.filter((id) => id !== moduleId)
        : [...current, moduleId],
    );
  };

  const handleContinueStep1 = () => {
    if (busyRef.current) return;
    setGlobalError('');
    writeEnabledModules(buildOnboardingModulesMap(selectedModules));
    setStep(2);
  };

  const handleSkipCurrentStep = () => {
    if (busyRef.current) return;
    setGlobalError('');
    if (step === 1) {
      writeEnabledModules(buildDefaultOnboardingModulesMap());
      setStep(2);
    } else if (step === 2) {
      setHabitsError('');
      setStep(3);
    } else if (step === 3) {
      setTasksError('');
      setStep('done');
    }
  };

  const handleSkipAll = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setSkippingAll(true);
    setGlobalError('');
    try {
      writeEnabledModules(buildDefaultOnboardingModulesMap());
      if (latestRelease?.id) markReleaseSeen(latestRelease.id);
      await updateOnboarding('skip');
      invalidateTodayQueries();
      navigate('/', { replace: true });
    } catch {
      if (mountedRef.current) {
        setGlobalError('Não deu para pular agora. Tente de novo.');
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setSkippingAll(false);
    }
  };

  const handleToggleHabit = (title) => {
    if (busy) return;
    setHabitsError('');
    setCustomHint('');
    setSelectedHabits((current) => toggleOnboardingHabit(current, title, MAX_ONBOARDING_HABITS));
  };

  const handleAddCustomHabit = (event) => {
    event?.preventDefault();
    if (busy) return;
    const result = addCustomOnboardingHabit(selectedHabits, customDraft, MAX_ONBOARDING_HABITS);
    if (!result.ok) {
      if (result.reason === 'empty') setCustomHint('Digite um nome para o hábito.');
      else if (result.reason === 'duplicate') setCustomHint('Esse hábito já está marcado.');
      else if (result.reason === 'limit') setCustomHint('Escolha no máximo 3 hábitos.');
      return;
    }
    setCustomHint('');
    setHabitsError('');
    setSelectedHabits(result.list);
    setCustomHabits((current) => {
      const exists = current.some((item) => habitNormalizedKey(item) === habitNormalizedKey(result.title));
      return exists ? current : [...current, result.title];
    });
    setCustomDraft('');
    setCustomOpen(false);
  };

  const handleStep2Submit = async () => {
    if (busyRef.current) return;
    setHabitsError('');
    setGlobalError('');
    if (selectedHabits.length === 0) {
      setStep(3);
      return;
    }
    busyRef.current = true;
    setSavingHabits(true);
    try {
      const result = await createPendingOnboardingItems(
        selectedHabits,
        createdHabitsRef.current,
        async (title) => {
          const payload = buildOnboardingHabitPayload(title);
          if (!payload) return;
          await praxisApi.habits.create(payload);
        },
        (title) => habitNormalizedKey(title),
      );
      createdHabitsRef.current = result.createdKeys;
      if (!result.ok) {
        if (mountedRef.current) {
          setHabitsError('Não deu para criar os hábitos agora. Tente de novo ou pule este passo.');
        }
        return;
      }
      invalidateTodayQueries();
      if (mountedRef.current) setStep(3);
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setSavingHabits(false);
    }
  };

  const handleOrganizeTasks = async () => {
    if (busyRef.current || !tasksText.trim()) return;
    busyRef.current = true;
    const seq = ++parseSeqRef.current;
    setOrganizing(true);
    setTasksError('');
    setGlobalError('');
    try {
      const { items, usedFallback: fellBack } = await parseTasksWithTimeout(
        tasksText,
        (text) => praxisApi.parseVoice(text),
        { timeoutMs: PARSE_VOICE_TIMEOUT_MS },
      );
      if (!mountedRef.current || seq !== parseSeqRef.current) return;
      createdTasksRef.current = new Set();
      if (items.length === 0) {
        setUsedFallback(false);
        setDraftTasks(null);
        setTasksError('Escreva pelo menos uma ação para organizar.');
        return;
      }
      setUsedFallback(fellBack);
      setDraftTasks(
        items.map((item, idx) => ({
          uid: `task-${seq}-${idx}`,
          selected: true,
          title: item.title,
          date: item.date,
          time: item.time,
          priority: item.priority,
        })),
      );
      window.requestAnimationFrame(() => {
        listHeadingRef.current?.focus?.({ preventScroll: true });
      });
    } finally {
      busyRef.current = false;
      if (mountedRef.current && seq === parseSeqRef.current) setOrganizing(false);
    }
  };

  const handleToggleDraftTask = (uid, checked) => {
    setDraftTasks((current) =>
      (current || []).map((item) => (item.uid === uid ? { ...item, selected: Boolean(checked) } : item)),
    );
  };

  const handleEditDraftTaskTitle = (uid, title) => {
    setDraftTasks((current) =>
      (current || []).map((item) => (item.uid === uid ? { ...item, title } : item)),
    );
  };

  const selectedDraftTasks = useMemo(
    () => (draftTasks || []).filter((item) => item.selected && item.title.trim().length > 0),
    [draftTasks],
  );

  const handleSaveTasks = async () => {
    if (busyRef.current || selectedDraftTasks.length === 0) return;
    busyRef.current = true;
    setSavingTasks(true);
    setTasksError('');
    setGlobalError('');
    try {
      const result = await createPendingOnboardingItems(
        selectedDraftTasks,
        createdTasksRef.current,
        async (item) => {
          const payload = buildOnboardingTaskPayload(item, { today });
          if (!payload) return;
          await praxisApi.tasks.create(payload);
        },
        (item) => item.uid,
      );
      createdTasksRef.current = result.createdKeys;
      if (!result.ok) {
        if (mountedRef.current) {
          setTasksError('Não deu para salvar as tarefas agora. Tente de novo ou pule este passo.');
        }
        return;
      }
      invalidateTodayQueries();
      if (mountedRef.current) setStep('done');
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setSavingTasks(false);
    }
  };

  const handleComplete = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setCompleting(true);
    setGlobalError('');
    try {
      if (latestRelease?.id) markReleaseSeen(latestRelease.id);
      await updateOnboarding('complete');
      invalidateTodayQueries();
      navigate('/', { replace: true });
    } catch {
      if (mountedRef.current) {
        setGlobalError('Não deu para abrir o Hoje agora. Tente de novo.');
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setCompleting(false);
    }
  };

  const habitChips = useMemo(() => {
    const seen = new Set(SUGGESTED_HABITS.map(habitNormalizedKey));
    const extras = customHabits.filter((item) => !seen.has(habitNormalizedKey(item)));
    return [...SUGGESTED_HABITS, ...extras];
  }, [customHabits]);

  const atHabitLimit = selectedHabits.length >= MAX_ONBOARDING_HABITS;
  const praxiaState = organizing ? 'pensando' : usedFallback ? 'atencao' : draftTasks ? 'concluido' : 'disponivel';
  const stepMotion = motionTransition('feedback', Boolean(prefersReducedMotion));

  return (
    <div
      className="fixed inset-0 z-50 flex items-stretch justify-center overflow-hidden overscroll-contain bg-background/85 backdrop-blur-md sm:items-center sm:p-6"
      data-testid="onboarding-backdrop"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="onboarding-gate"
        onKeyDown={handleDialogKeyDown}
        className="flex h-[100dvh] w-full min-w-0 flex-col overflow-x-hidden bg-card text-card-foreground sm:h-auto sm:max-h-[calc(100dvh-3rem)] sm:max-w-2xl sm:rounded-2xl sm:border sm:border-border sm:shadow-elev-3"
      >
        {/* Topo fixo: progresso e saídas de pular */}
        <header className="shrink-0 border-b border-border/80 bg-card/95 px-4 pb-3 pt-3 sm:px-6 sm:pt-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium tabular-nums text-muted-foreground">
              {step === 'done' ? 'Passo 3 de 3' : `Passo ${numericStep} de 3`}
            </p>
            {step !== 'done' ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handleSkipCurrentStep}
                  disabled={busy}
                  className="inline-flex min-h-11 items-center rounded-full px-3 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-white/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none"
                >
                  Pular
                </button>
                <button
                  type="button"
                  onClick={handleSkipAll}
                  disabled={busy}
                  className="inline-flex min-h-11 items-center rounded-full px-3 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-white/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none"
                >
                  {skippingAll ? 'Pulando…' : 'Pular tudo'}
                </button>
              </div>
            ) : null}
          </div>
          <div
            role="progressbar"
            aria-label="Progresso da configuração inicial"
            aria-valuemin={1}
            aria-valuemax={3}
            aria-valuenow={numericStep}
            className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-secondary"
          >
            <div
              className={cn(
                'h-full w-full origin-left rounded-full transition-transform duration-200 ease-out motion-reduce:transition-none',
                step === 'done' ? 'bg-success' : 'bg-primary',
              )}
              style={{ transform: `scaleX(${numericStep / 3})` }}
            />
          </div>
        </header>

        {/* Miolo rolável */}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-5 sm:px-6 sm:py-6">
          {globalError ? (
            <div
              role="alert"
              className="mb-4 rounded-xl border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-sm text-foreground"
            >
              {globalError}
            </div>
          ) : null}

          {step === 1 ? (
              <motion.div
                key="step-1"
                initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={stepMotion}
                className="space-y-5"
              >
                <p className="text-sm leading-relaxed text-primary/95">
                  {firstName
                    ? `Oi, ${firstName}. Vamos deixar o Praxis com a sua cara. Leva menos de um minuto.`
                    : 'Oi. Vamos deixar o Praxis com a sua cara. Leva menos de um minuto.'}
                </p>

                <div className="space-y-1.5">
                  <h2 id={titleId} className="praxis-title text-2xl font-bold leading-tight text-foreground text-balance">
                    O que você quer organizar?
                  </h2>
                  <p className="text-sm leading-relaxed text-muted-foreground text-pretty">
                    Escolha o que aparece no seu menu. Dá para mudar depois em Configurações.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {ONBOARDING_MODULE_CARDS.map((card) => {
                    const Icon = MODULE_ICONS[card.id] || ListTodo;
                    if (card.alwaysOn) {
                      return (
                        <div
                          key={card.id}
                          className="flex min-w-0 items-start gap-3 rounded-xl border border-border/80 bg-background/45 p-3.5"
                        >
                          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-primary">
                            <Icon className="h-4 w-4" aria-hidden="true" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-semibold text-foreground">{card.title}</span>
                              <Badge variant="secondary" className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                                Sempre
                              </Badge>
                            </div>
                            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                              {card.description}
                            </p>
                          </div>
                        </div>
                      );
                    }

                    const selected = selectedModules.includes(card.moduleId);
                    const isFocus = card.moduleId === 'foco';
                    const isFirstSelectable = card.moduleId === 'foco';

                    return (
                      <button
                        key={card.id}
                        ref={isFirstSelectable ? stepFocusRef : undefined}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => toggleModule(card.moduleId)}
                        disabled={busy}
                        className={cn(
                          'flex min-h-[68px] w-full min-w-0 items-start gap-3 rounded-xl border p-3.5 text-left transition-[border-color,background-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card motion-reduce:transition-none',
                          selected
                            ? isFocus
                              ? 'border-ai/55 bg-ai/12'
                              : 'border-primary/55 bg-primary/10'
                            : 'border-border bg-background/35 hover:border-white/20 hover:bg-white/[0.04]',
                        )}
                      >
                        <span
                          className={cn(
                            'mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border',
                            selected
                              ? isFocus
                                ? 'border-ai/40 bg-ai/20 text-ai-foreground'
                                : 'border-primary/40 bg-primary/15 text-primary'
                              : 'border-border bg-card text-muted-foreground',
                          )}
                        >
                          <Icon className="h-4 w-4" aria-hidden="true" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-foreground">{card.title}</span>
                            <span
                              aria-hidden="true"
                              className={cn(
                                'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors duration-150 motion-reduce:transition-none',
                                selected
                                  ? isFocus
                                    ? 'border-ai bg-ai text-background'
                                    : 'border-primary bg-primary text-primary-foreground'
                                  : 'border-border bg-transparent',
                              )}
                            >
                              {selected ? <Check className="h-3 w-3 stroke-[2.5]" /> : null}
                            </span>
                          </span>
                          <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                            {card.description}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </motion.div>
            ) : null}

            {step === 2 ? (
              <motion.div
                key="step-2"
                initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={stepMotion}
                className="space-y-5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1.5">
                    <h2 id={titleId} className="praxis-title text-2xl font-bold leading-tight text-foreground text-balance">
                      Escolha até 3 hábitos para começar
                    </h2>
                    <p className="text-sm leading-relaxed text-muted-foreground text-pretty">
                      Comece pequeno. Dá para mudar tudo depois.
                    </p>
                  </div>
                  <span
                    aria-live="polite"
                    data-testid="onboarding-habits-counter"
                    className="shrink-0 rounded-full border border-border bg-background/60 px-3 py-1 text-xs font-semibold tabular-nums text-foreground"
                  >
                    {selectedHabits.length} de {MAX_ONBOARDING_HABITS}
                  </span>
                </div>

                <div className="flex flex-wrap gap-2">
                  {habitChips.map((title, index) => {
                    const selected = selectedHabits.some(
                      (item) => habitNormalizedKey(item) === habitNormalizedKey(title),
                    );
                    const disabled = busy || (!selected && atHabitLimit);
                    return (
                      <button
                        key={title}
                        ref={index === 0 ? stepFocusRef : undefined}
                        type="button"
                        aria-pressed={selected}
                        disabled={disabled}
                        onClick={() => handleToggleHabit(title)}
                        className={cn(
                          'inline-flex min-h-11 max-w-full items-center gap-2 rounded-full border px-4 py-2 text-left text-sm font-medium transition-[border-color,background-color,color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:pointer-events-none disabled:opacity-45 motion-reduce:transition-none',
                          selected
                            ? 'border-primary/60 bg-primary/15 text-foreground'
                            : 'border-border bg-background/45 text-foreground/90 hover:border-white/25 hover:bg-white/[0.06]',
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                            selected
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-muted-foreground/50',
                          )}
                        >
                          {selected ? <Check className="h-3 w-3 stroke-[2.5]" /> : null}
                        </span>
                        <span className="break-words">{title}</span>
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    aria-expanded={customOpen}
                    disabled={busy || (!customOpen && atHabitLimit)}
                    onClick={() => {
                      setCustomHint('');
                      setCustomOpen((open) => !open);
                    }}
                    className={cn(
                      'inline-flex min-h-11 items-center gap-1.5 rounded-full border border-dashed px-4 py-2 text-sm font-medium transition-[border-color,background-color,color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:pointer-events-none disabled:opacity-45 motion-reduce:transition-none',
                      customOpen
                        ? 'border-primary/60 bg-primary/10 text-foreground'
                        : 'border-border bg-transparent text-muted-foreground hover:border-white/25 hover:text-foreground',
                    )}
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>Outro…</span>
                  </button>
                </div>

                {customOpen ? (
                  <form
                    onSubmit={handleAddCustomHabit}
                    className="space-y-2 rounded-xl border border-border bg-background/50 p-3.5"
                  >
                    <label htmlFor={customHabitInputId} className="block text-xs font-medium text-muted-foreground">
                      Nome do hábito
                    </label>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <Input
                        ref={customInputRef}
                        id={customHabitInputId}
                        value={customDraft}
                        onChange={(event) => {
                          setCustomDraft(event.target.value);
                          if (customHint) setCustomHint('');
                        }}
                        maxLength={MAX_HABIT_TITLE_LENGTH}
                        placeholder="Ex.: Meditar 5 minutos"
                        className="h-11 min-w-0 flex-1 bg-card text-base sm:text-sm"
                        disabled={busy}
                      />
                      <Button
                        type="submit"
                        variant="secondary"
                        shape="pill"
                        disabled={busy || !customDraft.trim() || atHabitLimit}
                        className="shrink-0"
                      >
                        Adicionar hábito
                      </Button>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className={customHint ? 'text-destructive' : 'text-muted-foreground'}>
                        {customHint || 'Até 60 caracteres.'}
                      </span>
                      <span className="tabular-nums text-muted-foreground">
                        {customDraft.length}/{MAX_HABIT_TITLE_LENGTH}
                      </span>
                    </div>
                  </form>
                ) : null}

                {habitsError ? (
                  <div
                    role="alert"
                    className="rounded-xl border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-sm text-foreground"
                  >
                    {habitsError}
                  </div>
                ) : null}
              </motion.div>
            ) : null}

            {step === 3 ? (
              <motion.div
                key="step-3"
                initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={stepMotion}
                className="space-y-4"
              >
                <div className="flex items-start gap-3.5">
                  <PraxiaAvatar state={praxiaState} size="md" className="mt-0.5" />
                  <div className="min-w-0 space-y-1">
                    <h2 id={titleId} className="praxis-title text-2xl font-bold leading-tight text-foreground text-balance">
                      O que precisa sair hoje?
                    </h2>
                    <p className="text-sm leading-relaxed text-muted-foreground text-pretty">
                      Escreva do seu jeito, um por linha ou tudo junto. A praxIA separa para você.
                    </p>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <label htmlFor={tasksTextareaId} className="sr-only">
                    O que precisa sair hoje
                  </label>
                  <Textarea
                    ref={stepFocusRef}
                    id={tasksTextareaId}
                    value={tasksText}
                    onChange={(event) => setTasksText(event.target.value)}
                    rows={3}
                    disabled={busy}
                    placeholder="Ex.: responder o orçamento, pagar a luz, ligar para o dentista às 15h"
                    className="min-h-[100px] w-full resize-none rounded-xl border-border bg-background/60 p-3.5 text-base leading-relaxed text-foreground placeholder:text-muted-foreground focus-visible:ring-ai sm:text-sm"
                  />

                  {draftTasks !== null ? (
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        variant="ai"
                        shape="pill"
                        size="sm"
                        disabled={busy || !tasksText.trim()}
                        onClick={handleOrganizeTasks}
                      >
                        {organizing ? 'Organizando…' : 'Organizar de novo'}
                      </Button>
                    </div>
                  ) : null}
                </div>

                {usedFallback ? (
                  <p
                    role="status"
                    className="rounded-xl border border-warning/35 bg-warning/10 px-3.5 py-2.5 text-sm text-foreground"
                  >
                    Não consegui separar agora. Cada linha virou uma tarefa, confira.
                  </p>
                ) : null}

                {draftTasks !== null ? (
                  <div className="space-y-2.5 rounded-xl border border-border bg-background/40 p-3.5">
                    <p
                      ref={listHeadingRef}
                      tabIndex={-1}
                      className="text-sm font-medium text-foreground focus:outline-none"
                    >
                      Ficou assim. Desmarque o que não for para hoje.
                    </p>
                    <ul className="space-y-2">
                      {draftTasks.map((item, index) => (
                        <li
                          key={item.uid}
                          className="flex min-w-0 items-center gap-2 rounded-lg border border-border/70 bg-card/80 p-1.5"
                        >
                          <label className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-lg hover:bg-white/[0.04]">
                            <Checkbox
                              checked={item.selected}
                              disabled={busy}
                              onCheckedChange={(checked) => handleToggleDraftTask(item.uid, checked)}
                              aria-label={`Incluir tarefa: ${item.title || `item ${index + 1}`}`}
                            />
                          </label>
                          <Input
                            value={item.title}
                            disabled={busy}
                            maxLength={180}
                            aria-label={`Título da tarefa ${index + 1}`}
                            onChange={(event) => handleEditDraftTaskTitle(item.uid, event.target.value)}
                            className={cn(
                              'h-11 min-w-0 flex-1 border-transparent bg-transparent px-2 text-base shadow-none focus-visible:border-input focus-visible:bg-background/70 sm:text-sm',
                              !item.selected && 'text-muted-foreground line-through',
                            )}
                          />
                          {item.time ? (
                            <span className="mr-1.5 shrink-0 rounded-full border border-ai/30 bg-ai/12 px-2.5 py-1 font-mono text-xs tabular-nums text-ai-foreground">
                              {item.time}
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {tasksError ? (
                  <div
                    role="alert"
                    className="rounded-xl border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-sm text-foreground"
                  >
                    {tasksError}
                  </div>
                ) : null}
              </motion.div>
            ) : null}

            {step === 'done' ? (
              <motion.div
                key="step-done"
                initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={stepMotion}
                className="my-auto flex flex-col items-start gap-4 py-6 sm:py-10"
              >
                <div className="praxis-empty-medal" data-tone="gold" aria-hidden="true">
                  <Check className="h-6 w-6 text-primary" />
                </div>
                <div className="space-y-2">
                  <h2 id={titleId} className="praxis-title text-2xl font-bold leading-tight text-foreground sm:text-3xl">
                    Pronto. Seu dia começa aqui.
                  </h2>
                  <p className="text-base leading-relaxed text-muted-foreground">
                    O que você criou já está no Hoje.
                  </p>
                </div>
              </motion.div>
            ) : null}
        </div>

        {/* Rodapé fixo: botão principal sempre visível no celular */}
        <footer className="shrink-0 border-t border-border/80 bg-card/95 px-4 py-3.5 praxis-safe-bottom sm:px-6 sm:py-4">
          {step === 1 ? (
            <div className="flex justify-end">
              <Button
                type="button"
                variant="default"
                shape="pill"
                disabled={busy}
                onClick={handleContinueStep1}
                className="w-full sm:w-auto sm:min-w-40"
              >
                Continuar
              </Button>
            </div>
          ) : null}

          {step === 2 ? (
            <div className="flex justify-end">
              <Button
                type="button"
                variant="default"
                shape="pill"
                disabled={busy}
                onClick={handleStep2Submit}
                className="w-full sm:w-auto sm:min-w-44"
              >
                {savingHabits
                  ? 'Criando hábitos…'
                  : selectedHabits.length > 0
                    ? 'Criar hábitos'
                    : 'Continuar sem hábitos'}
              </Button>
            </div>
          ) : null}

          {step === 3 ? (
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
              <button
                type="button"
                disabled={busy}
                onClick={handleSkipCurrentStep}
                className="inline-flex min-h-11 items-center justify-center rounded-full px-3 text-sm font-medium text-muted-foreground transition-colors duration-150 hover:bg-white/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none"
              >
                Pular este passo
              </button>

              {draftTasks === null ? (
                <Button
                  type="button"
                  variant="ai"
                  shape="pill"
                  disabled={busy || !tasksText.trim()}
                  onClick={handleOrganizeTasks}
                  className="w-full sm:w-auto sm:min-w-40"
                >
                  {organizing ? 'Organizando…' : 'Organizar'}
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="default"
                  shape="pill"
                  disabled={busy || selectedDraftTasks.length === 0}
                  onClick={handleSaveTasks}
                  className="w-full sm:w-auto sm:min-w-48"
                >
                  {savingTasks ? 'Salvando…' : 'Salvar no meu dia'}
                </Button>
              )}
            </div>
          ) : null}

          {step === 'done' ? (
            <div className="flex justify-end">
              <Button
                ref={stepFocusRef}
                type="button"
                variant="default"
                shape="pill"
                disabled={busy}
                onClick={handleComplete}
                className="w-full sm:w-auto sm:min-w-44"
              >
                {completing ? 'Abrindo…' : 'Abrir o Hoje'}
              </Button>
            </div>
          ) : null}
        </footer>
      </div>
    </div>
  );
}
