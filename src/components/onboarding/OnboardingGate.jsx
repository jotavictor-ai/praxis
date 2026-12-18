import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { useAuth } from '@/lib/AuthContext';
import { useFortalezaToday } from '@/hooks/useFortalezaToday';
import { useTaskStatus } from '@/hooks/useTaskStatus';
import { latestRelease } from '@/data/changelog';
import { markReleaseSeen } from '@/lib/whatsNew';
import { writeEnabledModules } from '@/lib/modules';
import { motionTransition } from '@/lib/motion';
import { sparkFromElement } from '@/lib/celebration';
import { failureMessage } from '@/lib/apiFailure';
import {
  buildOnboardingHabitPayload,
  buildOnboardingTaskPayload,
  createPendingOnboardingItems,
  firstNameOf,
  splitFallbackTasks,
} from '@/lib/onboarding';
import {
  defaultSkipModulesMap,
  effectiveGoalIds,
  goalIdsToModulesMap,
} from '@/lib/onboardingGoals';
import {
  clearOnboardingDraft,
  readOnboardingDraft,
  writeOnboardingDraft,
} from '@/components/onboarding/onboardingDraft';
import {
  StepAiMode,
  StepFirstConquest,
  StepGoals,
  StepReady,
  StepWelcome,
} from '@/components/onboarding/OnboardingSteps';
import { WEEK_QUERY_KEY } from '@/components/dashboard/WeekPanel';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const TOTAL_STEPS = 5;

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

export default function OnboardingGate() {
  const { user, updateOnboarding } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const today = useFortalezaToday();
  const prefersReducedMotion = Boolean(useReducedMotion());
  const { setStatus: setTaskStatus } = useTaskStatus();

  const titleId = useId();
  const tasksTextareaId = useId();

  const dialogRef = useRef(null);
  const stepFocusRef = useRef(null);
  const primaryActionRef = useRef(null);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const createdKeysRef = useRef(new Set());
  const preferencesSavedRef = useRef(false);

  const initialDraft = useMemo(() => readOnboardingDraft(user), [user]);

  const [step, setStep] = useState(() => initialDraft?.step || 1);
  const [selectedGoals, setSelectedGoals] = useState(() => initialDraft?.selectedGoals || []);
  const [aiMode, setAiMode] = useState(() => initialDraft?.aiMode || 'praxia');
  const [tasksText, setTasksText] = useState(() => initialDraft?.tasksText || '');
  const [asHabit, setAsHabit] = useState(() => Boolean(initialDraft?.asHabit));
  const [createdItems, setCreatedItems] = useState(() => initialDraft?.createdItems || []);
  const [conqueredIds, setConqueredIds] = useState(() => initialDraft?.conqueredIds || []);
  const [awardedXp, setAwardedXp] = useState(() => initialDraft?.awardedXp || 0);

  const [savingItems, setSavingItems] = useState(false);
  const [completingItemId, setCompletingItemId] = useState(null);
  const [step4Error, setStep4Error] = useState('');
  const [skippingAll, setSkippingAll] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [globalError, setGlobalError] = useState('');

  const busy = savingItems || Boolean(completingItemId) || skippingAll || completing;
  const firstName = useMemo(() => firstNameOf(user), [user]);
  const finalGoals = useMemo(() => effectiveGoalIds(selectedGoals), [selectedGoals]);
  const modulesMap = useMemo(() => goalIdsToModulesMap(finalGoals), [finalGoals]);

  // Persiste o rascunho na sessionStorage da conta para voltar à etapa certa ao recarregar.
  useEffect(() => {
    writeOnboardingDraft(user, {
      step,
      selectedGoals,
      aiMode,
      tasksText,
      asHabit,
      createdItems,
      conqueredIds,
      awardedXp,
    });
  }, [user, step, selectedGoals, aiMode, tasksText, asHabit, createdItems, conqueredIds, awardedXp]);

  useEffect(() => {
    mountedRef.current = true;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      mountedRef.current = false;
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  // Esc nunca fecha o onboarding; Tab permanece preso dentro do diálogo.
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
      (stepFocusRef.current || primaryActionRef.current || focusables[0])?.focus?.({ preventScroll: true });
    };
    window.addEventListener('keydown', onWindowKeyDown, true);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      window.removeEventListener('keydown', onWindowKeyDown, true);
      document.removeEventListener('focusin', onFocusIn);
    };
  }, []);

  // Move o foco para o controle principal ao trocar de etapa ou listar itens criados.
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const target = stepFocusRef.current || primaryActionRef.current || getFocusableElements(dialogRef.current)[0];
      target?.focus?.({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [step, createdItems.length]);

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

  const handleToggleGoal = (goalId) => {
    if (busy) return;
    preferencesSavedRef.current = false;
    setSelectedGoals((current) =>
      current.includes(goalId)
        ? current.filter((id) => id !== goalId)
        : [...current, goalId],
    );
  };

  const handleSelectAiMode = (mode) => {
    if (busy) return;
    preferencesSavedRef.current = false;
    setAiMode(mode);
  };

  const handleBack = () => {
    if (busy || step <= 1) return;
    setGlobalError('');
    setStep4Error('');
    setStep((current) => Math.max(1, current - 1));
  };

  const handleSkipStep = () => {
    if (busy || step >= TOTAL_STEPS) return;
    setGlobalError('');
    setStep4Error('');
    setStep((current) => Math.min(TOTAL_STEPS, current + 1));
  };

  const handleSkipAll = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setSkippingAll(true);
    setGlobalError('');
    try {
      const defaultMap = defaultSkipModulesMap(user);
      writeEnabledModules(defaultMap);
      if (latestRelease?.id) markReleaseSeen(latestRelease.id);
      await updateOnboarding({ action: 'skip' });
      clearOnboardingDraft(user);
      invalidateTodayQueries();
      navigate('/', { replace: true });
    } catch (err) {
      if (mountedRef.current) {
        setGlobalError(failureMessage(err, 'Não deu para pular agora. Tente de novo.'));
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setSkippingAll(false);
    }
  };

  const handleCreateFirstItems = async () => {
    if (busyRef.current) return;
    const parsed = splitFallbackTasks(tasksText, 3);
    if (parsed.length === 0) {
      setStep4Error('Escreva pelo menos uma ação para hoje.');
      return;
    }

    busyRef.current = true;
    setSavingItems(true);
    setStep4Error('');
    setGlobalError('');

    const created = [...createdItems];
    try {
      const result = await createPendingOnboardingItems(
        parsed,
        createdKeysRef.current,
        async (item, index) => {
          if (asHabit) {
            const payload = buildOnboardingHabitPayload(item.title);
            if (!payload) return;
            const res = await praxisApi.habits.create(payload);
            const id = res?.id ?? res?.habit?.id ?? `habit-${Date.now()}-${index}`;
            created.push({
              id,
              kind: 'habit',
              title: res?.title || payload.title,
              time: null,
            });
          } else {
            const payload = buildOnboardingTaskPayload(item, { today });
            if (!payload) return;
            const res = await praxisApi.tasks.create(payload);
            const taskObj = res?.task || res || {};
            const id = taskObj.id ?? `task-${Date.now()}-${index}`;
            created.push({
              ...payload,
              ...taskObj,
              id,
              kind: 'task',
              title: taskObj.title || payload.title,
              time: taskObj.time ?? payload.time ?? null,
              status: taskObj.status || 'pending',
            });
          }
        },
        (item, idx) => `${asHabit ? 'habit' : 'task'}:${idx}:${item.title.toLocaleLowerCase('pt-BR')}`,
      );
      createdKeysRef.current = result.createdKeys;

      if (!result.ok) {
        if (mountedRef.current) {
          setCreatedItems(created);
          setStep4Error('Não deu para salvar agora. Tente de novo ou pule esta etapa.');
        }
        return;
      }

      if (mountedRef.current) {
        setCreatedItems(created);
        invalidateTodayQueries();
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setSavingItems(false);
    }
  };

  const handleConquerItem = async (item, buttonEl) => {
    if (busyRef.current || conqueredIds.includes(String(item.id))) return;
    busyRef.current = true;
    setCompletingItemId(String(item.id));
    setStep4Error('');

    try {
      let gained = 0;
      if (item.kind === 'habit') {
        const res = await praxisApi.habitLogs.create({
          habit_id: item.id,
          date: today,
          completed: 1,
          outcome: 'done',
        });
        gained = Number(res?.xp_sync?.awarded) > 0 ? Number(res.xp_sync.awarded) : 15;
      } else {
        const outcome = await setTaskStatus(item, 'completed');
        if (!outcome?.ok) {
          if (mountedRef.current) {
            setStep4Error('Não deu para marcar agora. Toque de novo ou continue.');
          }
          return;
        }
        gained = Number(outcome?.task?.xp_sync?.awarded) > 0 ? Number(outcome.task.xp_sync.awarded) : 15;
      }

      if (mountedRef.current) {
        setConqueredIds((prev) => (prev.includes(String(item.id)) ? prev : [...prev, String(item.id)]));
        setAwardedXp((prev) => prev + gained);
        invalidateTodayQueries();
        sparkFromElement(buttonEl, 'gold');
      }
    } catch (err) {
      if (mountedRef.current) {
        setStep4Error(failureMessage(err, 'Não deu para concluir agora. Tente de novo.'));
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setCompletingItemId(null);
    }
  };

  const handleFinish = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setCompleting(true);
    setGlobalError('');
    try {
      if (!preferencesSavedRef.current) {
        await updateOnboarding({
          action: 'save_preferences',
          modules: modulesMap,
          ai_mode: aiMode,
          goals: finalGoals,
        });
        preferencesSavedRef.current = true;
      }
      await updateOnboarding({ action: 'complete' });
      writeEnabledModules(modulesMap);
      if (latestRelease?.id) markReleaseSeen(latestRelease.id);
      clearOnboardingDraft(user);
      invalidateTodayQueries();
      navigate('/', { replace: true });
    } catch (err) {
      if (mountedRef.current) {
        setGlobalError(failureMessage(err, 'Não deu para abrir sua Praxis agora. Tente de novo.'));
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setCompleting(false);
    }
  };

  const stepMotion = motionTransition('feedback', prefersReducedMotion);

  return (
    <div
      className="fixed inset-0 z-50 flex items-stretch justify-center overflow-hidden overscroll-contain bg-background/88 backdrop-blur-md sm:items-center sm:p-6"
      data-testid="onboarding-backdrop"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="onboarding-gate"
        data-step={step}
        onKeyDown={handleDialogKeyDown}
        className="flex h-[100dvh] w-full min-w-0 flex-col overflow-x-hidden bg-card text-card-foreground sm:h-auto sm:max-h-[calc(100dvh-3rem)] sm:max-w-2xl sm:rounded-2xl sm:border sm:border-border sm:shadow-elev-3"
      >
        {/* Topo fixo: progresso de 1 a 5 e saída discreta */}
        <header className="shrink-0 border-b border-border/80 bg-card/95 px-4 pb-3 pt-3 sm:px-6 sm:pt-4">
          <div className="flex items-center justify-between gap-2">
            <p
              data-testid="onboarding-step-label"
              className="text-xs font-medium tabular-nums text-muted-foreground"
            >
              Etapa {step} de {TOTAL_STEPS}
            </p>
            <div className="flex items-center gap-1">
              {step > 1 && step < TOTAL_STEPS ? (
                <button
                  type="button"
                  onClick={handleSkipStep}
                  disabled={busy}
                  className="inline-flex min-h-11 items-center rounded-full px-3 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-white/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none"
                >
                  Pular
                </button>
              ) : null}
              {step < TOTAL_STEPS ? (
                <button
                  type="button"
                  onClick={handleSkipAll}
                  disabled={busy}
                  className="inline-flex min-h-11 items-center rounded-full px-3 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-white/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none"
                >
                  {skippingAll ? 'Pulando…' : 'Pular tudo'}
                </button>
              ) : null}
            </div>
          </div>

          <div
            role="progressbar"
            aria-label="Progresso da configuração inicial"
            aria-valuemin={1}
            aria-valuemax={TOTAL_STEPS}
            aria-valuenow={step}
            className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-secondary"
          >
            <div
              className={cn(
                'h-full w-full origin-left rounded-full transition-transform duration-200 ease-out motion-reduce:transition-none',
                step === TOTAL_STEPS ? 'bg-success' : 'bg-primary',
              )}
              style={{ transform: `scaleX(${step / TOTAL_STEPS})` }}
            />
          </div>
        </header>

        {/* Miolo rolável */}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden px-4 py-5 sm:px-6 sm:py-6">
          {globalError ? (
            <div
              role="alert"
              className="mb-4 rounded-xl border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-sm text-foreground"
            >
              {globalError}
            </div>
          ) : null}

          <motion.div
            key={`step-${step}`}
            initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={stepMotion}
            className="flex min-w-0 flex-1 flex-col"
          >
            {step === 1 ? (
              <StepWelcome
                firstName={firstName}
                titleId={titleId}
                reduced={prefersReducedMotion}
              />
            ) : null}

            {step === 2 ? (
              <StepGoals
                titleId={titleId}
                selectedGoals={selectedGoals}
                onToggleGoal={handleToggleGoal}
                user={user}
                busy={busy}
                firstFocusRef={stepFocusRef}
                reduced={prefersReducedMotion}
              />
            ) : null}

            {step === 3 ? (
              <StepAiMode
                titleId={titleId}
                aiMode={aiMode}
                onSelectAiMode={handleSelectAiMode}
                busy={busy}
                firstFocusRef={stepFocusRef}
                reduced={prefersReducedMotion}
              />
            ) : null}

            {step === 4 ? (
              <StepFirstConquest
                titleId={titleId}
                tasksTextareaId={tasksTextareaId}
                tasksText={tasksText}
                onChangeText={(value) => {
                  setTasksText(value);
                  if (step4Error) setStep4Error('');
                }}
                asHabit={asHabit}
                onToggleAsHabit={setAsHabit}
                createdItems={createdItems}
                conqueredIds={conqueredIds}
                awardedXp={awardedXp}
                completingItemId={completingItemId}
                onConquerItem={handleConquerItem}
                error={step4Error}
                busy={busy}
                firstFocusRef={stepFocusRef}
                reduced={prefersReducedMotion}
              />
            ) : null}

            {step === 5 ? (
              <StepReady
                titleId={titleId}
                modulesMap={modulesMap}
                aiMode={aiMode}
                createdItems={createdItems}
                conqueredIds={conqueredIds}
                awardedXp={awardedXp}
                user={user}
                reduced={prefersReducedMotion}
              />
            ) : null}
          </motion.div>
        </div>

        {/* Rodapé fixo: uma ação dominante por etapa + Voltar */}
        <footer className="shrink-0 border-t border-border/80 bg-card/95 px-4 py-3.5 praxis-safe-bottom sm:px-6 sm:py-4">
          {step === 1 ? (
            <div className="flex justify-center sm:justify-end">
              <Button
                ref={primaryActionRef}
                type="button"
                variant="default"
                shape="pill"
                disabled={busy}
                onClick={() => setStep(2)}
                className="w-full px-6 font-semibold sm:w-auto sm:min-w-44"
              >
                <span>Começar</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          ) : null}

          {step === 2 ? (
            <div className="flex items-center justify-between gap-2">
              <Button
                type="button"
                variant="ghost"
                shape="pill"
                disabled={busy}
                onClick={handleBack}
                className="px-4 text-muted-foreground hover:text-foreground"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>Voltar</span>
              </Button>
              <Button
                ref={primaryActionRef}
                type="button"
                variant="default"
                shape="pill"
                disabled={busy}
                onClick={() => setStep(3)}
                className="min-w-36 px-6 font-semibold sm:min-w-44"
              >
                <span>Continuar</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          ) : null}

          {step === 3 ? (
            <div className="flex items-center justify-between gap-2">
              <Button
                type="button"
                variant="ghost"
                shape="pill"
                disabled={busy}
                onClick={handleBack}
                className="px-4 text-muted-foreground hover:text-foreground"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>Voltar</span>
              </Button>
              <Button
                ref={primaryActionRef}
                type="button"
                variant="default"
                shape="pill"
                disabled={busy}
                onClick={() => setStep(4)}
                className="min-w-36 px-6 font-semibold sm:min-w-44"
              >
                <span>Continuar</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          ) : null}

          {step === 4 ? (
            <div className="flex items-center justify-between gap-2">
              <Button
                type="button"
                variant="ghost"
                shape="pill"
                disabled={busy}
                onClick={handleBack}
                className="px-4 text-muted-foreground hover:text-foreground"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>Voltar</span>
              </Button>

              {createdItems.length === 0 ? (
                <Button
                  ref={primaryActionRef}
                  type="button"
                  variant="default"
                  shape="pill"
                  disabled={busy || !tasksText.trim()}
                  onClick={handleCreateFirstItems}
                  className="min-w-40 px-6 font-semibold sm:min-w-48"
                >
                  {savingItems
                    ? 'Criando…'
                    : asHabit
                      ? 'Criar hábitos'
                      : 'Criar para hoje'}
                </Button>
              ) : (
                <Button
                  ref={primaryActionRef}
                  type="button"
                  variant="default"
                  shape="pill"
                  disabled={busy}
                  onClick={() => setStep(5)}
                  className="min-w-36 px-6 font-semibold sm:min-w-44"
                >
                  <span>Continuar</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              )}
            </div>
          ) : null}

          {step === 5 ? (
            <div className="flex items-center justify-between gap-2">
              <Button
                type="button"
                variant="ghost"
                shape="pill"
                disabled={busy}
                onClick={handleBack}
                className="px-4 text-muted-foreground hover:text-foreground"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>Voltar</span>
              </Button>
              <Button
                ref={primaryActionRef}
                type="button"
                variant="default"
                shape="pill"
                disabled={busy}
                onClick={handleFinish}
                className="min-w-44 px-6 font-semibold sm:min-w-52"
              >
                {completing ? 'Abrindo…' : 'Abrir minha Praxis'}
              </Button>
            </div>
          ) : null}
        </footer>
      </div>
    </div>
  );
}
