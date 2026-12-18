import { SectionRead } from '@/components/shared/SectionRead';
import { buildSectionRead } from '@/lib/readState';
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { praxisApi } from '@/api/praxisClient';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { tweenFast } from '@/lib/motion';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Brain,
  CheckCircle2,
  Coffee,
  Play,
  Pause,
  Square,
  Timer,
  Zap,
  Hourglass,
} from 'lucide-react';
import { PageHero, StatGrid, StatTile } from '@/components/layout/PraxisPage';
import FocusWeeklyGoal from '@/components/focus/FocusWeeklyGoal';
import YearHeatmap from '@/components/dashboard/YearHeatmap';
import { weekRange } from '@/lib/taskLenses';
import { cn } from '@/lib/utils';
import { buildSnoozeTomorrowUpdate, fortalezaDateKey } from '@/lib/dates';
import { toast } from 'sonner';
import { useTaskStatus } from '@/hooks/useTaskStatus';
import { useTaskBusy } from '@/lib/taskBusy';
import { reportTaskWriteFailure } from '@/lib/taskStatus';
import { dispatchPraxisLevelUpFromResponse } from '@/lib/praxisLevelUp';

const PRESETS = [
  { label: 'Pomodoro clássico', shortLabel: 'Clássico', focus: 25, brk: 5, Icon: Timer },
  { label: 'Foco profundo', shortLabel: 'Profundo', focus: 50, brk: 10, Icon: Brain },
  { label: 'Sprint rápido', shortLabel: 'Rápido', focus: 15, brk: 3, Icon: Zap },
  { label: 'Maratona', shortLabel: 'Maratona', focus: 90, brk: 20, Icon: Hourglass },
];

const PRESS = 'transition-[transform,background-color,border-color,color] duration-150 ease-out active:scale-[0.97] motion-reduce:transform-none';

const STORAGE_KEY = 'praxis:focus-active-session-v1';
const LEGACY_STORAGE_KEY = 'praxis:focus:active-v1';
const MAX_SESSION_AGE_MS = 12 * 60 * 60 * 1000;

function readStoredSession() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data) return null;
    const startedAt = Number(data.startedAt || data.sessionStart || 0);
    if (!startedAt) return null;
    if (Date.now() - startedAt > MAX_SESSION_AGE_MS) {
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(LEGACY_STORAGE_KEY);
      return null;
    }
    const mode = data.mode === 'break' || data.isBreak ? 'break' : 'focus';
    const focusDuration = Number(data.focusDuration) || Math.max(1, Math.round((Number(data.durationSec) || 25 * 60) / 60));
    const breakDuration = Number(data.breakDuration) || 5;
    const durationSec = Number(data.durationSec) || (mode === 'break' ? breakDuration * 60 : focusDuration * 60);
    const isPaused = data.isPaused !== undefined ? Boolean(data.isPaused) : !data.isRunning;
    const isRunning = !isPaused;
    const endsAt = data.endsAt
      ? Number(data.endsAt)
      : isRunning
        ? startedAt + durationSec * 1000
        : null;
    const pausedRemainingSec = data.pausedRemainingSec != null
      ? Number(data.pausedRemainingSec)
      : data.remainingSec != null
        ? Number(data.remainingSec)
        : durationSec;
    const remainingSec = isRunning && endsAt
      ? Math.min(durationSec, Math.max(0, Math.ceil((endsAt - Date.now()) / 1000)))
      : Math.min(durationSec, Math.max(0, pausedRemainingSec));
    return {
      v: 1,
      inSession: true,
      startedAt,
      sessionStart: Number(data.sessionStart || startedAt),
      durationSec,
      pausedRemainingSec: isPaused ? remainingSec : null,
      remainingSec,
      isRunning,
      isPaused,
      isBreak: mode === 'break',
      mode,
      taskId: data.taskId ?? data.selectedTaskId ?? '',
      taskTitle: data.taskTitle || '',
      selectedTaskId: data.taskId ?? data.selectedTaskId ?? '',
      focusDuration,
      breakDuration,
      selectedPreset: data.selectedPreset ?? 0,
      endsAt,
      cycles: Number(data.cycles) || 0,
      focusAccumMs: Number(data.focusAccumMs) || 0,
      focusSegmentStart: data.focusSegmentStart ?? (isRunning && mode === 'focus' ? startedAt : null),
    };
  } catch {
    return null;
  }
}

function writeStoredSession(payload) {
  try {
    if (!payload?.inSession) {
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(LEGACY_STORAGE_KEY);
      return;
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch {
    /* ignore quota */
  }
}

function clearStoredSession() {
  try {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

function remainingFromEndsAt(endsAt) {
  if (!endsAt) return 0;
  return Math.max(0, Math.ceil((Number(endsAt) - Date.now()) / 1000));
}

function projectSlugFromTaskSource(source) {
  const value = String(source || '');
  return value.startsWith('project_focus:') ? value.slice('project_focus:'.length).trim() : '';
}

function FocusHistorySkeleton() {
  return <div role="status" aria-busy="true" aria-label="Carregando histórico de foco" data-testid="focus-history-skeleton" className="space-y-6">
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      <div className="praxis-skel col-span-2 h-28 rounded-2xl sm:col-span-1" />
      <div className="praxis-skel h-24 rounded-xl" />
      <div className="praxis-skel h-24 rounded-xl" />
    </div>
    <div data-testid="focus-week-skeleton" className="rounded-2xl border border-border bg-card p-4">
      <div className="praxis-skel h-6 w-32 rounded-md" />
      <div className="mt-4 grid grid-cols-7 gap-2">{Array.from({ length: 7 }, (_, i) => <div key={i} className="praxis-skel h-32 rounded-lg" />)}</div>
    </div>
    <div data-testid="focus-map-skeleton" className="rounded-2xl border border-border bg-card p-4">
      <div className="praxis-skel h-6 w-36 rounded-md" />
      <div className="mt-4 grid grid-cols-7 gap-2">{Array.from({ length: 21 }, (_, i) => <div key={i} className="praxis-skel h-8 rounded-md" />)}</div>
    </div>
  </div>;
}

export default function Focus() {
  const urlParams = new URLSearchParams(window.location.search);
  const initialTaskId = urlParams.get('taskId') || '';
  const stored = useMemo(() => readStoredSession(), []);

  const [selectedTaskId, setSelectedTaskId] = useState(
    () => (stored?.selectedTaskId != null ? stored.selectedTaskId : initialTaskId) || '',
  );
  const [storedTaskTitle, setStoredTaskTitle] = useState(() => stored?.taskTitle || '');
  const [focusDuration, setFocusDuration] = useState(() => stored?.focusDuration || 25);
  const [breakDuration, setBreakDuration] = useState(() => stored?.breakDuration || 5);
  const [selectedPreset, setSelectedPreset] = useState(() => stored?.selectedPreset ?? 0);
  const [settingsOpen, setSettingsOpen] = useState(Boolean(initialTaskId));
  const [isRunning, setIsRunning] = useState(() => Boolean(stored?.isRunning && !stored?.isPaused));
  const [isPaused, setIsPaused] = useState(() => Boolean(stored?.isPaused));
  const [isBreak, setIsBreak] = useState(() => Boolean(stored?.isBreak));
  const [timeLeft, setTimeLeft] = useState(() => {
    if (!stored?.inSession) return 25 * 60;
    if (stored.isRunning && !stored.isPaused && stored.endsAt) {
      return remainingFromEndsAt(stored.endsAt);
    }
    return stored.remainingSec ?? stored.focusDuration * 60 ?? 25 * 60;
  });
  const [cycles, setCycles] = useState(() => stored?.cycles || 0);
  const [sessionStart, setSessionStart] = useState(() => stored?.sessionStart || null);
  const [inSession, setInSession] = useState(() => Boolean(stored?.inSession));
  const [totalFocusTime, setTotalFocusTime] = useState(() =>
    Math.round((stored?.focusAccumMs || 0) / 1000),
  );
  const [postSessionOpen, setPostSessionOpen] = useState(false);
  const [postSession, setPostSession] = useState(null);
  const [hydrated] = useState(true);
  const reduceMotion = useReducedMotion();

  const endsAtRef = useRef(stored?.isRunning && !stored?.isPaused ? stored.endsAt || null : null);
  const remainingSecRef = useRef(
    stored?.inSession
      ? (stored.isRunning && !stored.isPaused && stored.endsAt
        ? remainingFromEndsAt(stored.endsAt)
        : stored.remainingSec) ?? 0
      : 25 * 60,
  );
  const focusAccumMsRef = useRef(stored?.focusAccumMs || 0);
  const focusSegmentStartRef = useRef(
    stored?.isRunning && !stored?.isPaused && !stored?.isBreak
      ? stored.focusSegmentStart || Date.now()
      : null,
  );
  const isBreakRef = useRef(Boolean(stored?.isBreak));
  const focusDurationRef = useRef(stored?.focusDuration || 25);
  const breakDurationRef = useRef(stored?.breakDuration || 5);
  const queryClient = useQueryClient();
  const today = fortalezaDateKey();

  useEffect(() => {
    isBreakRef.current = isBreak;
  }, [isBreak]);
  useEffect(() => {
    focusDurationRef.current = focusDuration;
  }, [focusDuration]);
  useEffect(() => {
    breakDurationRef.current = breakDuration;
  }, [breakDuration]);

  const tasksQuery = useQuery({
    queryKey: ['pendingTasks'],
    queryFn: () => praxisApi.tasks.list({ status: 'pending' }),
  });
  const { data: tasks = [] } = tasksQuery;

  const focusDaysQuery = useQuery({
    queryKey: ['focusDaily', 'all'],
    queryFn: () => praxisApi.focus.daily(),
  });
  const { data: focusDays = [] } = focusDaysQuery;

  const focusStatsQuery = useQuery({
    queryKey: ['focusStats', 30],
    queryFn: () => praxisApi.focus.stats(30),
    staleTime: 60_000,
  });
  const { data: focusStats = [] } = focusStatsQuery;

  const daysRead = buildSectionRead([focusDaysQuery]);
  const statsRead = buildSectionRead([focusStatsQuery]);
  const tasksRead = buildSectionRead([tasksQuery]);
  // Meta semanal opcional: sem meta, nem a semana é buscada.
  const { data: me } = useQuery({ queryKey: ['me'], queryFn: () => praxisApi.user.getSettings() });
  const focusGoalMinutes = me?.focus_weekly_goal_minutes ?? null;
  const weekStart = weekRange(today).start;
  const weekInsightsQuery = useQuery({
    queryKey: ['weeklyInsights', weekStart],
    queryFn: () => praxisApi.insights.weekly(weekStart),
    staleTime: 60_000,
  });
  const { data: weekInsights } = weekInsightsQuery;

  const selectedTask = tasks.find((t) => t.id === selectedTaskId);
  const activeTaskTitle = selectedTask?.title || (selectedTaskId ? storedTaskTitle : '');
  const activePreset = PRESETS[selectedPreset] || PRESETS[0];

  useEffect(() => {
    if (selectedTask?.title) setStoredTaskTitle(selectedTask.title);
    else if (!selectedTaskId || selectedTaskId === 'none') setStoredTaskTitle('');
  }, [selectedTask?.title, selectedTaskId]);

  const persist = useCallback(() => {
    if (!inSession || !sessionStart) {
      clearStoredSession();
      return;
    }
    const running = isRunning && !isPaused;
    const durationSec = (isBreak ? breakDuration : focusDuration) * 60;
    const remainingSec = running && endsAtRef.current
      ? remainingFromEndsAt(endsAtRef.current)
      : remainingSecRef.current;
    writeStoredSession({
      v: 1,
      inSession: true,
      startedAt: sessionStart,
      durationSec,
      pausedRemainingSec: running ? null : remainingSec,
      isRunning: running,
      taskId: selectedTaskId && selectedTaskId !== 'none' ? selectedTaskId : '',
      taskTitle: activeTaskTitle || '',
      mode: isBreak ? 'break' : 'focus',
      selectedTaskId: selectedTaskId || '',
      focusDuration,
      breakDuration,
      selectedPreset,
      isPaused: Boolean(isPaused),
      isBreak: Boolean(isBreak),
      remainingSec,
      endsAt: running ? endsAtRef.current : null,
      cycles,
      sessionStart,
      focusAccumMs: focusAccumMsRef.current,
      focusSegmentStart: running && !isBreak ? focusSegmentStartRef.current : null,
    });
  }, [
    inSession,
    sessionStart,
    selectedTaskId,
    activeTaskTitle,
    focusDuration,
    breakDuration,
    selectedPreset,
    isRunning,
    isPaused,
    isBreak,
    cycles,
  ]);

  useEffect(() => {
    if (!hydrated) return;
    persist();
  }, [persist, hydrated, timeLeft, totalFocusTime]);

  const saveSessionMutation = useMutation({
    mutationFn: (data) => praxisApi.focus.create(data),
    onSuccess: (data) => {
      dispatchPraxisLevelUpFromResponse(data);
      queryClient.invalidateQueries({ queryKey: ['focusStats'] });
      queryClient.invalidateQueries({ queryKey: ['weeklyInsights'] });
      queryClient.invalidateQueries({ queryKey: ['gamification'] });
    },
  });

  // Concluir a tarefa do foco: mesmo caminho de status das outras telas (sessão, rede, ocupado).
  const { setStatus: setTaskStatus } = useTaskStatus();
  const completingTask = Boolean(useTaskBusy(postSession?.task?.id));

  const completeLinkedTask = async (taskId) => {
    const originalTask = tasks.find((item) => item.id === taskId) || postSession?.task || null;
    if (!originalTask) return;
    const outcome = await setTaskStatus(originalTask, 'completed');
    if (!outcome.ok) return;

    const projectSlug = projectSlugFromTaskSource(originalTask.source);
    let projectSync = null;
    let projectSyncError = null;
    if (projectSlug && originalTask.title) {
      try {
        projectSync = await praxisApi.projects.completeNextStep(projectSlug, {
          expected_step: originalTask.title,
          summary: originalTask.title,
          source: 'conclusao',
          created_by: 'joao',
        });
      } catch (err) {
        projectSyncError = err;
      }
    }

    queryClient.invalidateQueries({ queryKey: ['projects'] });
    if (projectSlug) queryClient.invalidateQueries({ queryKey: ['project-updates'] });
    setPostSessionOpen(false);

    if (projectSync) {
      toast.success('Tarefa e avanço concluídos', {
        description: 'A Continuidade já registrou esse passo. O Sêneca recalcula o próximo no ciclo seguinte.',
      });
    } else if (projectSlug && projectSyncError) {
      toast.success('Tarefa concluída', {
        description: 'O passo mudou na Continuidade enquanto você focava. O Sêneca reconcilia sem apagar o estado novo.',
      });
    } else {
      toast.success('Tarefa concluída', { description: originalTask.title || 'Marcada como feita no Praxis.' });
    }
  };

  const snoozeTaskMutation = useMutation({
    mutationFn: ({ id, data }) => praxisApi.tasks.update(id, data),
    onSuccess: (task) => {
      queryClient.invalidateQueries({ queryKey: ['pendingTasks'] });
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['dashboardTasks'] });
      setPostSessionOpen(false);
      toast.success('Adiada para amanhã', { description: task?.title ? `"${task.title}" volta amanhã.` : 'Tarefa reagendada.' });
    },
    onError: (err) => reportTaskWriteFailure(err, { fallback: 'Não deu para adiar a tarefa. Tente de novo.' }),
  });

  const applyPreset = (index) => {
    if (inSession) return;
    setSelectedPreset(index);
    setFocusDuration(PRESETS[index].focus);
    setBreakDuration(PRESETS[index].brk);
    setTimeLeft(PRESETS[index].focus * 60);
    remainingSecRef.current = PRESETS[index].focus * 60;
  };

  const startSession = () => {
    const secs = focusDuration * 60;
    focusAccumMsRef.current = 0;
    focusSegmentStartRef.current = Date.now();
    endsAtRef.current = Date.now() + secs * 1000;
    remainingSecRef.current = secs;
    isBreakRef.current = false;
    setInSession(true);
    setSessionStart(Date.now());
    setTotalFocusTime(0);
    setCycles(0);
    setIsRunning(true);
    setIsPaused(false);
    setIsBreak(false);
    setTimeLeft(secs);
    setPostSessionOpen(false);
    setPostSession(null);
  };

  const endSession = useCallback(() => {
    let finalFocusMs = focusAccumMsRef.current;
    if (!isBreakRef.current && isRunning && !isPaused && focusSegmentStartRef.current) {
      finalFocusMs += Date.now() - focusSegmentStartRef.current;
    }
    const totalSeconds = Math.max(0, Math.round(finalFocusMs / 1000));
    const taskToFinish = selectedTaskId && selectedTaskId !== 'none'
      ? tasks.find((t) => t.id === selectedTaskId) || selectedTask
      : null;

    setIsRunning(false);
    setIsPaused(false);
    setInSession(false);
    setIsBreak(false);
    focusAccumMsRef.current = 0;
    focusSegmentStartRef.current = null;
    endsAtRef.current = null;
    remainingSecRef.current = focusDuration * 60;
    clearStoredSession();

    if (sessionStart && totalSeconds > 0) {
      saveSessionMutation.mutate({
        task_id: taskToFinish?.id || null,
        task_title: taskToFinish?.title || 'Sessão livre',
        date: fortalezaDateKey(),
        duration_seconds: totalSeconds,
      }, {
        onSuccess: () => {
          setPostSession({ task: taskToFinish, focusSeconds: totalSeconds, cycles });
          setPostSessionOpen(true);
        },
        onError: error => toast.error('A sessão não foi salva', { description: error.message }),
      });
    } else if (sessionStart && totalSeconds === 0) {
      toast('Sessão descartada', { description: 'O foco durou menos de um segundo.' });
    }
    setSessionStart(null);
    setTimeLeft(focusDuration * 60);
  }, [
    isRunning,
    isPaused,
    selectedTaskId,
    selectedTask,
    tasks,
    sessionStart,
    cycles,
    focusDuration,
    saveSessionMutation,
  ]);

  const togglePause = () => {
      if (!inSession) return;
      if (!isPaused) {
        // going to pause: freeze remaining from wall clock
        if (endsAtRef.current) {
          remainingSecRef.current = remainingFromEndsAt(endsAtRef.current);
          setTimeLeft(remainingSecRef.current);
        }
        if (!isBreakRef.current && focusSegmentStartRef.current) {
          focusAccumMsRef.current += Date.now() - focusSegmentStartRef.current;
          focusSegmentStartRef.current = null;
          setTotalFocusTime(Math.round(focusAccumMsRef.current / 1000));
        }
        endsAtRef.current = null;
        setIsPaused(true);
        setIsRunning(true);
      } else {
        // resume
        const secs = Math.max(0, remainingSecRef.current);
        endsAtRef.current = Date.now() + secs * 1000;
        if (!isBreakRef.current) {
          focusSegmentStartRef.current = Date.now();
        }
        setIsPaused(false);
        setIsRunning(true);
        setTimeLeft(secs);
      }
    };

  // Wall-clock ticker + phase transitions (survives background tabs)
  useEffect(() => {
    if (!inSession || !isRunning || isPaused) return undefined;

    if (!endsAtRef.current) {
      const secs = Math.max(0, remainingSecRef.current || timeLeft);
      endsAtRef.current = Date.now() + secs * 1000;
    }
    if (!isBreakRef.current && focusSegmentStartRef.current == null) {
      focusSegmentStartRef.current = Date.now();
    }

    const tick = () => {
      let endsAt = endsAtRef.current;
      if (!endsAt) return;

      let remainingMs = endsAt - Date.now();
      // Relógio do aparelho voltou: o restante nunca passa da fase; reancora no último restante visto.
      const phaseMs = (isBreakRef.current ? breakDurationRef.current : focusDurationRef.current) * 60_000;
      if (remainingMs > phaseMs) {
        remainingMs = Math.min(phaseMs, Math.max(0, remainingSecRef.current ?? phaseMs / 1000) * 1000);
        endsAt = Date.now() + remainingMs;
        endsAtRef.current = endsAt;
        if (focusSegmentStartRef.current > Date.now()) focusSegmentStartRef.current = Date.now();
      }

      // Catch up multiple phase flips if tab was backgrounded a long time
      let guard = 0;
      while (remainingMs <= 0 && guard < 20) {
        guard += 1;
        if (!isBreakRef.current) {
          if (focusSegmentStartRef.current) {
            focusAccumMsRef.current += Math.max(
              0,
              (endsAtRef.current || Date.now()) - focusSegmentStartRef.current,
            );
            focusSegmentStartRef.current = null;
          }
          setTotalFocusTime(Math.round(focusAccumMsRef.current / 1000));
          setCycles((c) => c + 1);
          isBreakRef.current = true;
          setIsBreak(true);
          const brkSecs = breakDurationRef.current * 60;
          remainingSecRef.current = brkSecs;
          endsAt = Date.now() + brkSecs * 1000;
          endsAtRef.current = endsAt;
          remainingMs = endsAt - Date.now();
        } else {
          isBreakRef.current = false;
          setIsBreak(false);
          const focusSecs = focusDurationRef.current * 60;
          remainingSecRef.current = focusSecs;
          endsAt = Date.now() + focusSecs * 1000;
          endsAtRef.current = endsAt;
          focusSegmentStartRef.current = Date.now();
          remainingMs = endsAt - Date.now();
        }
      }

      const secs = Math.max(0, Math.ceil(remainingMs / 1000));
      remainingSecRef.current = secs;
      setTimeLeft(secs);

      if (!isBreakRef.current) {
        const elapsedMs =
          focusAccumMsRef.current +
          (focusSegmentStartRef.current ? Date.now() - focusSegmentStartRef.current : 0);
        setTotalFocusTime(Math.round(elapsedMs / 1000));
      }
    };

    tick();
    const interval = setInterval(tick, 250);
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', tick);
    window.addEventListener('pageshow', tick);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', tick);
      window.removeEventListener('pageshow', tick);
      // freeze remaining into ref for pause/unmount persistence
      if (endsAtRef.current) {
        remainingSecRef.current = remainingFromEndsAt(endsAtRef.current);
      }
    };
  }, [inSession, isRunning, isPaused]);

  // Keep storage fresh while running (endsAt moves only on phase change; remaining ticks)
  useEffect(() => {
    if (!inSession) return undefined;
    const id = setInterval(() => persist(), 5000);
    return () => clearInterval(id);
  }, [inSession, persist]);

  const formatTime = (seconds) => {
    const m = Math.floor(Math.max(0, seconds) / 60);
    const s = Math.max(0, seconds) % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const formatMinutes = (seconds) => `${Math.max(1, Math.round(seconds / 60))} min`;

  const phaseTotal = (isBreak ? breakDuration : focusDuration) * 60;
  const progress = phaseTotal > 0
    ? Math.min(100, Math.max(0, ((phaseTotal - timeLeft) / phaseTotal) * 100))
    : 0;

  const topFocusStats = focusStats.filter((s) => s.task_id).slice(0, 5);
  const phaseKey = isBreak ? 'break' : isPaused ? 'paused' : 'focus';

  const focusByDate = new Map(focusDays.map(day => [day.date, day]));
  const todayFocus = focusByDate.get(today);
  const todayFocusMinutes = Math.round((todayFocus?.total_seconds || 0) / 60);
  const todaySessionCount = todayFocus?.sessions || 0;
  const weekDays = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(`${weekStart}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + index);
    const key = date.toISOString().slice(0, 10);
    return { date: key, seconds: focusByDate.get(key)?.total_seconds || 0 };
  });
  const weekSeconds = weekDays.reduce((sum, day) => sum + day.seconds, 0);
  const weekMinutes = Math.round(weekSeconds / 60);
  const weekSessions = weekDays.reduce((sum, day) => sum + (focusByDate.get(day.date)?.sessions || 0), 0);
  const lastSevenSeconds = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(`${today}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() - index);
    return focusByDate.get(date.toISOString().slice(0, 10))?.total_seconds || 0;
  }).reduce((sum, seconds) => sum + seconds, 0);
  const averageMinutes = Math.round(lastSevenSeconds / 60 / 7);
  const maxWeekSeconds = Math.max(...weekDays.map(day => day.seconds), 1);

  const dismissPostSession = () => {
    setPostSessionOpen(false);
    toast.success('Tempo registrado', { description: 'A sessão ficou salva no histórico de foco.' });
  };

  const timerGradId = React.useId();

  return (
    <div className="praxis-page max-w-5xl">
      <PageHero
        kicker="Sessão"
        kickerIcon={Timer}
        title="Modo Foco"
        accent="ai"
        description="Um bloco de atenção por vez. O cronômetro continua contando mesmo se você trocar de aba."
      />

      {!inSession && <Card data-testid="focus-timer-hero" className="praxis-ai-panel relative overflow-hidden">
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-44 bg-[radial-gradient(ellipse_60%_70%_at_50%_0%,hsl(var(--ai)/0.16),transparent_72%)]"
          aria-hidden
        />
        <CardContent className="relative flex flex-col items-center px-4 py-6 text-center sm:py-8">
          <p className="praxis-kicker-row text-ai-foreground">Pronto para focar</p>
          <div id="cronometro" className="relative mt-4 grid size-56 place-items-center sm:size-64">
            <div
              className="pointer-events-none absolute inset-4 rounded-full bg-[radial-gradient(circle,hsl(var(--ai)/0.14)_0%,hsl(var(--primary)/0.06)_52%,transparent_75%)]"
              aria-hidden
            />
            <svg viewBox="0 0 192 192" className="absolute inset-0 size-full -rotate-90" aria-hidden>
              <defs>
                <linearGradient id={`${timerGradId}-ready`} x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="hsl(var(--ai))" />
                  <stop offset="100%" stopColor="hsl(var(--primary))" />
                </linearGradient>
              </defs>
              <circle cx="96" cy="96" r="88" fill="none" stroke="currentColor" className="text-white/[0.07]" strokeWidth="5" />
              <circle
                cx="96"
                cy="96"
                r="88"
                fill="none"
                stroke={`url(#${timerGradId}-ready)`}
                strokeWidth="5"
                strokeDasharray={`${2 * Math.PI * 88}`}
                strokeDashoffset={2 * Math.PI * 88 * 0.25}
                strokeLinecap="round"
              />
            </svg>
            <motion.span key={focusDuration} role="timer" data-testid="focus-ready-timer" aria-label={`Sessão preparada para ${focusDuration} minutos`}
              initial={reduceMotion ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={reduceMotion ? { duration: 0 } : tweenFast}
              className="font-mono text-6xl font-semibold leading-none tabular-nums text-foreground sm:text-7xl">{formatTime(focusDuration * 60)}</motion.span>
          </div>
          <p className="mt-3 text-sm text-muted-foreground">{activePreset.label} · {breakDuration} min de pausa{activeTaskTitle ? ` · ${activeTaskTitle}` : ''}</p>
          <Button onClick={startSession} size="lg" className={cn('mt-5 h-12 w-full max-w-xs gap-2 rounded-full bg-primary font-semibold text-primary-foreground hover:bg-primary/90', PRESS)}>
            <Play className="size-5" aria-hidden /> Iniciar {focusDuration} min
          </Button>
        </CardContent>
      </Card>}

      <Dialog open={postSessionOpen} onOpenChange={(open) => !open && dismissPostSession()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-primary" />
              Sessão registrada
            </DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-2 pt-1 text-left text-sm text-muted-foreground">
                <p>
                  Você registrou <strong className="text-foreground">{formatMinutes(postSession?.focusSeconds || 0)}</strong> de foco
                  {postSession?.cycles > 0
                    ? ` e completou ${postSession.cycles} ciclo${postSession.cycles === 1 ? '' : 's'}.`
                    : '.'}
                </p>
                {postSession?.task && (
                  <p>
                    Tarefa vinculada:{' '}
                    <span className="font-medium text-foreground">{postSession.task.title}</span>
                  </p>
                )}
              </div>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex flex-col gap-2 sm:flex-col">
            {postSession?.task ? (
              <>
                <Button
                  type="button"
                  className="w-full"
                  onClick={() => completeLinkedTask(postSession.task.id)}
                  disabled={completingTask}
                >
                  <CheckCircle2 className="w-4 h-4 mr-2" />
                  {completingTask ? 'Concluindo…' : 'Concluir tarefa'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  disabled={snoozeTaskMutation.isPending}
                  onClick={() =>
                    snoozeTaskMutation.mutate({
                      id: postSession.task.id,
                      data: buildSnoozeTomorrowUpdate(postSession.task, today),
                    })
                  }
                >
                  Adiar para amanhã
                </Button>
              </>
            ) : null}
            <Button type="button" variant="outline" className="w-full" onClick={dismissPostSession}>
              Só registrar tempo
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {!inSession ? (
        <div className="space-y-6">
          <Collapsible open={settingsOpen} onOpenChange={setSettingsOpen} asChild>
          <section id="nova-sessao" data-testid="focus-settings" className="scroll-mt-20 space-y-3">
            <CollapsibleTrigger asChild>
              <Button variant="outline" className="min-h-11 w-full justify-between rounded-full px-5 text-sm font-medium sm:w-auto">Ajustar sessão <Timer className="size-4" aria-hidden /></Button>
            </CollapsibleTrigger>
            <CollapsibleContent>
            <Card>
              <CardContent className="space-y-5 p-4 sm:p-5">
                <div className="space-y-2">
                  <p className="text-xs font-medium text-muted-foreground" id="focus-duration-label">Duração</p>
                  <div role="group" aria-labelledby="focus-duration-label" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {PRESETS.map((preset, i) => {
                      const PresetIcon = preset.Icon;
                      const selected = selectedPreset === i;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          aria-pressed={selected}
                          aria-label={`${preset.label}: ${preset.focus} min de foco, ${preset.brk} de pausa`}
                          onClick={() => applyPreset(i)}
                          className={cn(
                            'relative rounded-xl p-3.5 text-left outline-none praxis-touch-target',
                            'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                            PRESS,
                            selected
                              ? 'text-foreground'
                              : 'bg-white/[0.02] text-muted-foreground shadow-[inset_0_0_0_1px_hsl(0_0%_100%/0.07)] hover:bg-white/[0.045] hover:text-foreground',
                          )}
                        >
                          {selected ? (
                            <motion.span
                              layoutId="praxis-focus-preset"
                              aria-hidden
                              className="absolute inset-0 rounded-xl bg-ai/12 shadow-[inset_0_0_0_1px_hsl(var(--ai)/0.55)]"
                              transition={reduceMotion ? { duration: 0 } : tweenFast}
                            />
                          ) : null}
                          <span className="relative flex items-center justify-between gap-2">
                            <span className="text-sm font-medium text-foreground">{preset.shortLabel}</span>
                            <PresetIcon className={cn('h-4 w-4', selected ? 'text-ai-foreground' : 'opacity-70')} aria-hidden />
                          </span>
                          <span className="relative mt-3 block font-display text-2xl font-semibold leading-none tabular-nums text-foreground">
                            {preset.focus}
                            <span className="ml-1 font-sans text-xs font-medium text-muted-foreground">min</span>
                          </span>
                          <span className="relative mt-1.5 block text-xs tabular-nums">pausa de {preset.brk} min</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="focus-task" className="text-xs font-medium text-muted-foreground">
                    Tarefa (opcional)
                  </Label>
                  <SectionRead read={tasksRead} what="as tarefas">
                  <Select value={selectedTaskId || 'none'} onValueChange={setSelectedTaskId}>
                    <SelectTrigger id="focus-task" className="h-11 w-full">
                      <SelectValue placeholder="Selecione uma tarefa" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Nenhuma (foco livre)</SelectItem>
                      {tasks.map((t) => (
                        <SelectItem key={t.id} value={t.id}>
                          {t.title}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  </SectionRead>
                </div>

              </CardContent>
            </Card>
            </CollapsibleContent>
          </section>
          </Collapsible>

          <SectionRead read={daysRead} what="o histórico de foco" loading={<FocusHistorySkeleton />}>
            <>
              <div data-testid="focus-metrics">
                <StatGrid className="grid-cols-2 sm:grid-cols-3">
                  <StatTile emphasis="hero" className="sm:col-span-1" label="Foco na semana"
                    value={weekSessions ? (weekMinutes ? `${weekMinutes} min` : 'Menos de 1 min') : 'Sem sessão'}
                    period={`Semana de ${weekStart.slice(8, 10)}/${weekStart.slice(5, 7)} até hoje`} tone="ai" />
                  <StatTile label="Média/dia" value={lastSevenSeconds ? (averageMinutes ? `${averageMinutes} min` : 'Menos de 1 min') : 'Sem sessão'}
                    period="Últimos 7 dias" valueClassName="tabular-nums" />
                  <StatTile label="Hoje" value={todaySessionCount ? (todayFocusMinutes ? `${todayFocusMinutes} min` : 'Menos de 1 min') : 'Sem sessão'}
                    period={today.split('-').reverse().join('/')} tone="gold" valueClassName="tabular-nums" />
                </StatGrid>
              </div>

              {weekInsights && <FocusWeeklyGoal goalMinutes={focusGoalMinutes} doneMinutes={weekInsights.victories?.focus_minutes}
                weekStart={weekStart} today={today} />}

              <Card data-testid="focus-week-bars">
                <CardContent className="p-4 sm:p-5">
                  <div className="flex items-baseline justify-between gap-2">
                    <h2 className="praxis-title text-lg font-semibold">Esta semana</h2>
                    <span className="text-xs tabular-nums text-muted-foreground">{weekSessions ? `${weekSessions} ${weekSessions === 1 ? 'sessão' : 'sessões'}` : 'Sem sessão'}</span>
                  </div>
                  <ol className="mt-4 grid grid-cols-7 gap-1.5 sm:gap-3">
                    {weekDays.map((day, index) => {
                      const minutes = Math.round(day.seconds / 60);
                      const label = day.date > today ? 'Dia futuro' : day.seconds ? (minutes ? `${minutes} min` : 'Menos de 1 min') : 'Sem sessão';
                      return <li key={day.date} data-focus-day={day.date} aria-label={`${['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'][index]}: ${label}`}
                        className={cn('flex min-w-0 flex-col items-center gap-1.5 rounded-xl py-2', day.date === today && 'bg-ai/[0.1] ring-1 ring-ai/30')}>
                        <div className="relative h-24 w-4 overflow-hidden rounded-full bg-white/[0.07]" aria-hidden>
                          <span className="absolute inset-0 origin-bottom rounded-full bg-gradient-to-t from-ai to-primary transition-transform duration-300 ease-out motion-reduce:transition-none"
                            style={{ transform: `scaleY(${day.seconds ? Math.max(0.06, day.seconds / maxWeekSeconds) : 0})` }} />
                        </div>
                        <span className="text-xs font-medium text-muted-foreground">{['S', 'T', 'Q', 'Q', 'S', 'S', 'D'][index]}</span>
                        <span className="text-[10px] tabular-nums text-muted-foreground">{day.date > today ? '·' : day.seconds ? (minutes ? `${minutes}m` : '<1m') : '·'}</span>
                      </li>;
                    })}
                  </ol>
                </CardContent>
              </Card>

              {focusDays.length ? <YearHeatmap today={today} initialMode="focus" /> :
                <Card data-testid="focus-empty" className="border-dashed border-ai/25">
                  <CardContent className="flex flex-col items-center px-5 py-8 text-center">
                    <div className="relative grid size-24 place-items-center rounded-full border border-ai/30 bg-ai/[0.08]" aria-hidden>
                      <div className="absolute inset-3 rounded-full border border-dashed border-primary/40" />
                      <Timer className="size-10 text-ai-foreground" />
                    </div>
                    <h2 className="praxis-title mt-4 text-lg font-semibold">Seu histórico de foco começa aqui</h2>
                    <p className="mt-1 max-w-sm text-sm text-muted-foreground">Uma sessão curta já conta como prática.</p>
                    <Button variant="ai" className="mt-5 min-h-11 rounded-full" onClick={() => setSettingsOpen(true)}>Preparar sessão</Button>
                  </CardContent>
                </Card>}
            </>
          </SectionRead>

          <SectionRead read={statsRead} what="o foco por tarefa">
          {topFocusStats.length ? (
            <Card>
              <CardContent className="space-y-3 p-4 sm:p-5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold">Foco por tarefa · últimos 30 dias</h2>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {focusStats.filter((s) => s.task_id).length} tarefa
                    {focusStats.filter((s) => s.task_id).length === 1 ? '' : 's'}
                  </span>
                </div>
                <div className="space-y-2.5">
                  {topFocusStats.map((s) => {
                    const max = topFocusStats[0].total_minutes || 1;
                    const pct = Math.max(4, Math.round((s.total_minutes / max) * 100));
                    const hrs = Math.floor(s.total_minutes / 60);
                    const mins = s.total_minutes % 60;
                    return (
                      <div key={s.task_id} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="truncate pr-2">{s.task_title || '(sem tarefa)'}</span>
                          <span className="shrink-0 font-mono font-medium text-muted-foreground tabular-nums">
                            {hrs > 0 ? `${hrs}h${mins ? ` ${mins}m` : ''}` : `${mins}m`} · {s.sessions}x
                          </span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-secondary">
                          <div className="praxis-progress-fill rounded-full bg-primary/80" style={{ '--p': Math.min(100, pct) / 100 }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          ) : null}
          </SectionRead>
        </div>
      ) : (
        <div className="space-y-6">
          <Card data-testid="focus-timer-hero" className="praxis-ai-panel relative overflow-hidden">
            <div
              className="pointer-events-none absolute inset-x-0 top-0 h-48 bg-[radial-gradient(ellipse_65%_75%_at_50%_0%,hsl(var(--ai)/0.18),transparent_72%)]"
              aria-hidden
            />
            <CardContent className="relative flex flex-col items-center gap-6 px-5 py-8 sm:py-10">
              <div className="flex h-8 items-center" aria-live="polite">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={phaseKey}
                    initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={reduceMotion ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: -4, transition: { duration: 0.12 } }}
                    transition={reduceMotion ? { duration: 0 } : { duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1 text-sm font-medium',
                      isBreak
                        ? 'border-success/30 bg-success/12 text-success-foreground'
                        : isPaused
                          ? 'border-white/[0.1] bg-white/[0.06] text-muted-foreground'
                          : 'border-ai/35 bg-ai/14 text-ai-foreground',
                    )}
                  >
                    {isBreak ? (
                      <>
                        <Coffee className="h-4 w-4" aria-hidden /> Pausa
                      </>
                    ) : isPaused ? (
                      <>
                        <Pause className="h-4 w-4" aria-hidden /> Pausado
                      </>
                    ) : (
                      <>
                        <Brain className="h-4 w-4" aria-hidden /> Foco
                      </>
                    )}
                  </motion.span>
                </AnimatePresence>
              </div>

              <div id="cronometro" className="relative mx-auto scroll-mt-20 aspect-square w-56 shrink-0 sm:w-64">
                <div
                  className={cn(
                    'pointer-events-none absolute inset-3 rounded-full transition-opacity duration-500 motion-reduce:transition-none',
                    isBreak
                      ? 'bg-[radial-gradient(circle,hsl(var(--success)/0.14)_0%,transparent_72%)]'
                      : isPaused
                        ? 'opacity-40 bg-[radial-gradient(circle,hsl(var(--ai)/0.10)_0%,transparent_72%)]'
                        : 'bg-[radial-gradient(circle,hsl(var(--ai)/0.18)_0%,hsl(var(--primary)/0.08)_52%,transparent_75%)]',
                  )}
                  aria-hidden
                />
                <svg
                  viewBox="0 0 192 192"
                  className="absolute inset-0 h-full w-full -rotate-90"
                  aria-hidden
                >
                  <defs>
                    <linearGradient id={`${timerGradId}-active`} x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stopColor="hsl(var(--ai))" />
                      <stop offset="100%" stopColor="hsl(var(--primary))" />
                    </linearGradient>
                  </defs>
                  <circle
                    cx="96"
                    cy="96"
                    r="88"
                    fill="none"
                    stroke="currentColor"
                    className="text-white/[0.07]"
                    strokeWidth="5"
                  />
                  <circle
                    cx="96"
                    cy="96"
                    r="88"
                    fill="none"
                    stroke={isBreak ? 'hsl(var(--success))' : isPaused ? 'hsl(var(--muted-foreground) / 0.55)' : `url(#${timerGradId}-active)`}
                    className="transition-[stroke-dashoffset] duration-300 ease-linear motion-reduce:transition-none"
                    strokeWidth="5"
                    strokeDasharray={`${2 * Math.PI * 88}`}
                    style={{ strokeDashoffset: 2 * Math.PI * 88 * (1 - progress / 100) }}
                    strokeLinecap="round"
                  />
                </svg>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2">
                  <span
                    className={cn(
                      'font-mono text-6xl font-semibold leading-none tabular-nums sm:text-7xl',
                      isPaused && 'text-muted-foreground',
                    )}
                    role="timer"
                    aria-label={`Faltam ${formatTime(timeLeft)}`}
                  >
                    {formatTime(timeLeft)}
                  </span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {isBreak ? `pausa de ${breakDuration} min` : `de ${focusDuration} min de foco`}
                  </span>
                </div>
              </div>

              {activeTaskTitle && (
                <p className="max-w-sm px-4 text-center text-sm text-muted-foreground [text-wrap:balance]">
                  Trabalhando em: <span className="font-medium text-foreground">{activeTaskTitle}</span>
                </p>
              )}

              <div className="flex w-full max-w-sm gap-3">
                <Button onClick={togglePause} size="lg" className={cn('h-12 flex-1 rounded-full bg-primary font-semibold text-primary-foreground hover:bg-primary/90', PRESS)}>
                  {isPaused ? <Play className="mr-2 h-5 w-5" /> : <Pause className="mr-2 h-5 w-5" />}
                  {isPaused ? 'Continuar' : 'Pausar'}
                </Button>
                <Button
                  onClick={endSession}
                  variant="subtle"
                  size="lg"
                  className={cn('h-12 flex-1 rounded-full', PRESS)}
                >
                  <Square className="mr-2 h-4 w-4" />
                  Encerrar
                </Button>
              </div>
            </CardContent>
          </Card>

          <StatGrid className="grid-cols-3">
            <StatTile label="Ciclos" value={String(cycles)} tone="ai" valueClassName="tabular-nums" />
            <StatTile
              label="Foco total"
              value={`${Math.floor(totalFocusTime / 60)} min`}
              tone="gold"
              valueClassName="tabular-nums"
            />
            <div className={daysRead.status === 'ready' ? 'min-w-0' : 'col-span-full'}>
              <SectionRead read={daysRead} what="as sessões de hoje">
                <StatTile label="Sessões hoje" value={String(todaySessionCount)} valueClassName="tabular-nums" />
              </SectionRead>
            </div>
          </StatGrid>
        </div>
      )}
    </div>
  );
}
