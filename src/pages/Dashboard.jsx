import { useDuplicateChoice } from '@/components/shared/DuplicateChoice';
import React, { Suspense, lazy, useEffect, useState } from "react";
import { Link, useNavigate, useOutletContext, useSearchParams } from "react-router-dom";
import { praxisApi } from "@/api/praxisClient";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import DayStrip from "@/components/dashboard/DayStrip";
import NowBlock from "@/components/dashboard/NowBlock";
import { useAuth } from "@/lib/AuthContext";

const FirstStepsCard = lazy(() => import("@/components/dashboard/FirstStepsCard"));
import DayTrack from "@/components/dashboard/DayTrack";
import HabitsGlance from "@/components/dashboard/HabitsGlance";
import ToolsPanel from "@/components/dashboard/ToolsPanel";
import TodayPulseGrid from "@/components/dashboard/TodayPulseGrid";
import WeekPanel, { WEEK_QUERY_KEY } from "@/components/dashboard/WeekPanel";
import YearHeatmap from "@/components/dashboard/YearHeatmap";
import XpProgressStrip from "@/components/dashboard/XpProgressStrip";
import WeeklyReviewPrompt from "@/components/dashboard/WeeklyReviewPrompt";
import AvoidanceWidget from "@/components/dashboard/AvoidanceWidget";
import PwaInstallBanner from "@/components/shared/PwaInstallBanner";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ChevronDown, LayoutGrid } from "lucide-react";
import { DashboardSkeleton } from "@/components/layout/PageSkeletons";
import { markDashboardRevealed, shouldRevealDashboard } from "@/lib/dashboardReveal";
import TaskForm from "@/components/habits-tasks/TaskForm";
import HabitForm from "@/components/habits-tasks/HabitForm";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { buildSnooze15Update, buildSnoozeTomorrowUpdate } from "@/lib/dates";
import { planNowTasks } from "@/lib/nowTask";
import { useTimeOfDay } from "@/hooks/useTimeOfDay";
import { useMinWidth } from "@/hooks/useMinWidth";
import { buildSectionRead, isReadable } from "@/lib/readState";
import { isHabitDueOnDate } from "@/lib/habits";
import { isTaskCompletedForToday, isTaskOpen, cleanPriorityPrefix } from "@/lib/tasks";
import { addDaysToDateKey, sortTasksForList } from "@/lib/taskListFilters";
import { weekRange } from "@/lib/taskLenses";
import { readEnabledModules, subscribeEnabledModules } from "@/lib/modules";
import { resolvePreferredModules } from "@/lib/planAccess";
import SuggestedGoalCard from "@/components/dashboard/SuggestedGoalCard";
import { toast } from "sonner";
import { useTaskStatus } from "@/hooks/useTaskStatus";
import { useHabitDay } from "@/hooks/useHabitDay";
import { useBusyTasks } from "@/lib/taskBusy";
import { reportTaskWriteFailure } from "@/lib/taskStatus";

export default function Dashboard() {
  const { user: authUser } = useAuth();
  // Entrada animada só na primeira visita da sessão; nas seguintes o Hoje aparece direto.
  const [revealOnce] = useState(shouldRevealDashboard);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const saveWithChoice = useDuplicateChoice();
  const { today, streakQuery, openPraxia } = useOutletContext();
  const { greeting, clock } = useTimeOfDay();
  // Duas colunas a partir de 1280: tarefas à esquerda, hábitos e ferramentas à direita.
  const twoColumns = useMinWidth(1280);
  const [localModules, setLocalModules] = useState(readEnabledModules);
  useEffect(() => subscribeEnabledModules(setLocalModules), []);
  const enabledModules = React.useMemo(
    () => resolvePreferredModules({ user: authUser, localModules }),
    [authUser, localModules],
  );
  const weekStart = React.useMemo(() => weekRange(today).start, [today]);

  useEffect(() => {
    if (searchParams.get("from") === "capture") {
      navigate("/captura", { replace: true });
    }
  }, [searchParams, navigate]);

  const tasksQuery = useQuery({
    queryKey: ["tasks", today],
    queryFn: () => praxisApi.tasks.list({ limit: 50, include_overdue: "1", today }),
    staleTime: 60_000,
  });
  const { data: allTasks = [], isLoading: isLoadingTasks } = tasksQuery;

  const tasks = React.useMemo(() => {
    return allTasks
      .filter((task) => {
        if (task.status === "cancelled") return false;
        if (isTaskOpen(task)) {
          const d = (task.date || "").slice(0, 10);
          if (!d) return false;
          return d <= today;
        }
        return isTaskCompletedForToday(task, today);
      })
      .sort((a, b) => sortTasksForList(a, b, today));
  }, [allTasks, today]);

  const habitsQuery = useQuery({
    queryKey: ["habits", "active", today],
    queryFn: () => praxisApi.habits.list({ status: "active", date: today }),
    staleTime: 60_000,
  });
  const { data: habits = [], isLoading: isLoadingHabits } = habitsQuery;

  const habitLogsQuery = useQuery({
    queryKey: ["habitLogs", today],
    queryFn: () => praxisApi.habitLogs.list({ date: today }),
  });
  const { data: habitLogs = [], isLoading: isLoadingLogs } = habitLogsQuery;

  const weekHabitLogsQuery = useQuery({
    queryKey: ["habitLogs", "week", weekStart, today],
    queryFn: () => praxisApi.habitLogs.list({ from: weekStart, to: today }),
    staleTime: 60_000,
  });
  const weekHabitLogs = weekHabitLogsQuery.data;

  const todaySummaryQuery = useQuery({
    queryKey: ["todaySummary", today],
    queryFn: () => praxisApi.today.summary(),
    staleTime: 30_000,
    retry: 1,
  });

  const wellnessQuery = useQuery({
    queryKey: ["wellness", today],
    queryFn: () => praxisApi.wellness.list({ date: today }),
  });
  const { data: wellnessChecks = [], isLoading: isLoadingWellness } = wellnessQuery;

  const { data: settings, isLoading: isLoadingSettings } = useQuery({
    queryKey: ["userSettings"],
    queryFn: () => praxisApi.user.getSettings(),
    staleTime: 5 * 60 * 1000,
  });

  const todayCheck = wellnessChecks[0] || null;
  const [editingTask, setEditingTask] = React.useState(null);
  const [showNewTaskForm, setShowNewTaskForm] = React.useState(false);
  const [taskPendingDelete, setTaskPendingDelete] = React.useState(null);
  const [editingHabit, setEditingHabit] = React.useState(null);

  // A semana em barras e o painel do dia mudam junto com tarefas, hábitos e foco.
  const invalidateWeek = React.useCallback(() => {
    queryClient.invalidateQueries({ queryKey: [WEEK_QUERY_KEY] });
    queryClient.invalidateQueries({ queryKey: ["todaySummary"] });
    queryClient.invalidateQueries({ queryKey: ["habitLogs", "week"] });
  }, [queryClient]);

  const invalidateTaskQueries = React.useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["dashboardTasks"] });
    queryClient.invalidateQueries({ queryKey: ["tasks"] });
    queryClient.invalidateQueries({ queryKey: ["allTasks"] });
    queryClient.invalidateQueries({ queryKey: ["pendingTasks"] });
    queryClient.invalidateQueries({ queryKey: ["gamification"] });
    invalidateWeek();
  }, [queryClient, invalidateWeek]);

  // Marcar/reabrir: caminho único (sessão, rede, item ocupado) em src/lib/taskStatus.js.
  const { toggle: toggleTaskStatus } = useTaskStatus({ onSettled: invalidateWeek });
  const busyTasks = useBusyTasks();

  const updateTaskMutation = useMutation({
    mutationFn: ({ id, data }) => praxisApi.tasks.update(id, data),
    onMutate: async ({ id, data }) => {
      await queryClient.cancelQueries({ queryKey: ["dashboardTasks"] });
      await queryClient.cancelQueries({ queryKey: ["tasks"] });
      await queryClient.cancelQueries({ queryKey: ["allTasks"] });

      const prevDashboard = queryClient.getQueriesData({ queryKey: ["dashboardTasks"] });
      const prevTasks = queryClient.getQueriesData({ queryKey: ["tasks"] });
      const prevAllTasks = queryClient.getQueriesData({ queryKey: ["allTasks"] });

      const updateList = (old) => {
        if (!Array.isArray(old)) return old;
        return old.map((t) => (t.id === id ? { ...t, ...data } : t));
      };

      queryClient.setQueriesData({ queryKey: ["dashboardTasks"] }, updateList);
      queryClient.setQueriesData({ queryKey: ["tasks"] }, updateList);
      queryClient.setQueriesData({ queryKey: ["allTasks"] }, updateList);

      return { prevDashboard, prevTasks, prevAllTasks };
    },
    onError: (err, _vars, context) => {
      context?.prevDashboard?.forEach(([key, val]) => queryClient.setQueryData(key, val));
      context?.prevTasks?.forEach(([key, val]) => queryClient.setQueryData(key, val));
      context?.prevAllTasks?.forEach(([key, val]) => queryClient.setQueryData(key, val));
      reportTaskWriteFailure(err, { fallback: "Não deu para atualizar a tarefa. Tente de novo." });
    },
    onSuccess: () => {
      setEditingTask(null);
    },
    onSettled: () => {
      invalidateTaskQueries();
    },
  });

  const deleteTaskMutation = useMutation({
    mutationFn: (id) => praxisApi.tasks.delete(id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: ["dashboardTasks"] });
      await queryClient.cancelQueries({ queryKey: ["tasks"] });
      await queryClient.cancelQueries({ queryKey: ["allTasks"] });

      const prevDashboard = queryClient.getQueriesData({ queryKey: ["dashboardTasks"] });
      const prevTasks = queryClient.getQueriesData({ queryKey: ["tasks"] });
      const prevAllTasks = queryClient.getQueriesData({ queryKey: ["allTasks"] });

      const filterList = (old) => {
        if (!Array.isArray(old)) return old;
        return old.filter((t) => t.id !== id);
      };

      queryClient.setQueriesData({ queryKey: ["dashboardTasks"] }, filterList);
      queryClient.setQueriesData({ queryKey: ["tasks"] }, filterList);
      queryClient.setQueriesData({ queryKey: ["allTasks"] }, filterList);

      return { prevDashboard, prevTasks, prevAllTasks };
    },
    onError: (err, _id, context) => {
      context?.prevDashboard?.forEach(([key, val]) => queryClient.setQueryData(key, val));
      context?.prevTasks?.forEach(([key, val]) => queryClient.setQueryData(key, val));
      context?.prevAllTasks?.forEach(([key, val]) => queryClient.setQueryData(key, val));
      reportTaskWriteFailure(err, { fallback: "Não deu para excluir a tarefa. Tente de novo." });
    },
    onSuccess: () => {
      toast.success("Tarefa excluída");
    },
    onSettled: () => {
      invalidateTaskQueries();
    },
  });

  const createTaskMutation = useMutation({
    mutationFn: (data) => saveWithChoice(praxisApi.tasks.create, { ...data, date: data.date || today }),
    onSuccess: row => {
      invalidateTaskQueries();
      setShowNewTaskForm(false);
      if (row.reused) navigate('/tarefas?task=' + encodeURIComponent(row.id));
    },
  });

  const {
    toggleHabit: toggleHabitMutation,
    quickIncrementHabit: quickIncrementMutation,
    skipHabit: skipHabitMutation,
  } = useHabitDay({
    today,
    habitLogs,
    onSettled: invalidateWeek,
    onSkipSuccess: () => toast("Registrado como “não rolou”."),
  });

  const updateHabitMutation = useMutation({
    mutationFn: ({ id, data }) => saveWithChoice(body => praxisApi.habits.update(id, body), data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["habits"] });
      queryClient.invalidateQueries({ queryKey: ["allHabits"] });
      queryClient.invalidateQueries({ queryKey: ["goalHabits"] });
      invalidateWeek();
      setEditingHabit(null);
    },
    onError: () => toast.error("Não deu pra salvar o hábito."),
  });

  const notTodayTaskMutation = useMutation({
    mutationFn: (taskId) => praxisApi.tasks.notToday(taskId, {}),
    onMutate: async (taskId) => {
      await queryClient.cancelQueries({ queryKey: ["dashboardTasks"] });
      await queryClient.cancelQueries({ queryKey: ["tasks"] });
      await queryClient.cancelQueries({ queryKey: ["allTasks"] });

      const prevDashboard = queryClient.getQueriesData({ queryKey: ["dashboardTasks"] });
      const prevTasks = queryClient.getQueriesData({ queryKey: ["tasks"] });
      const prevAllTasks = queryClient.getQueriesData({ queryKey: ["allTasks"] });

      const updateList = (old) => {
        if (!Array.isArray(old)) return old;
        return old.map((t) =>
          t.id === taskId
            ? {
                ...t,
                status: "pending",
                date: addDaysToDateKey(today, 1),
                day_outcome: "not_today",
                day_outcome_date: today,
              }
            : t
        );
      };

      queryClient.setQueriesData({ queryKey: ["dashboardTasks"] }, updateList);
      queryClient.setQueriesData({ queryKey: ["tasks"] }, updateList);
      queryClient.setQueriesData({ queryKey: ["allTasks"] }, updateList);

      return { prevDashboard, prevTasks, prevAllTasks };
    },
    onError: (_err, _taskId, context) => {
      context?.prevDashboard?.forEach(([key, val]) => queryClient.setQueryData(key, val));
      context?.prevTasks?.forEach(([key, val]) => queryClient.setQueryData(key, val));
      context?.prevAllTasks?.forEach(([key, val]) => queryClient.setQueryData(key, val));
      toast.error("Erro ao adiar tarefa");
    },
    onSuccess: () => {
      toast("Ficou para amanhã.");
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["tasks"] });
      queryClient.invalidateQueries({ queryKey: ["allTasks"] });
      queryClient.invalidateQueries({ queryKey: ["dashboardTasks"] });
      invalidateWeek();
    },
  });

  const saveWellnessMutation = useMutation({
    mutationFn: async (data) => praxisApi.wellness.create({ ...data, date: today }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["wellness"] });
      queryClient.invalidateQueries({ queryKey: ["todaySummary"] });
      queryClient.invalidateQueries({ queryKey: ["yearMap"] });
    },
  });

  // O relógio da faixa também move o Agora (atualiza a cada 30 s).
  const nowPlan = React.useMemo(() => planNowTasks(allTasks, today, clock), [allTasks, today, clock]);

  const compoundHabits = React.useMemo(
    () => habits.filter((habit) => habit.kind === "compound"),
    [habits],
  );

  const sinceHabits = React.useMemo(
    () => habits.filter((habit) => habit.tracking_mode === "since" && habit.status === "active"),
    [habits],
  );

  const standaloneHabits = React.useMemo(
    () => habits.filter((habit) => habit.kind !== "compound" && habit.tracking_mode !== "since"),
    [habits],
  );

  const bestHabitStreak = React.useMemo(() => {
    if (!habitsQuery.data) return undefined;
    const flat = habitsQuery.data.flatMap((h) => [h, ...(h.children || [])]);
    return flat.reduce((best, habit) => Math.max(best, Number(habit.current_streak) || 0), 0);
  }, [habitsQuery.data]);

  // O resumo conta apenas folhas: simples avulsos + passos das rotinas.
  const standaloneHabitsDueToday = React.useMemo(
    () => standaloneHabits
      .filter((h) => isHabitDueOnDate(h, today))
      .sort((a, b) => (a.sort_order ?? 999) - (b.sort_order ?? 999)),
    [standaloneHabits, today],
  );

  // Lista vazia só quer dizer "nada para hoje" quando a leitura deu certo.
  const tasksRead = buildSectionRead([tasksQuery]);
  // Sem os registros do dia não dá para dizer o que está feito: a seção inteira espera.
  const habitsRead = buildSectionRead([habitsQuery, habitLogsQuery]);
  const dayCountKnown = streakQuery.data?.date === today && isReadable(tasksRead) && isReadable(habitsRead);

  const handleSnooze15 = (task) => {
    const data = buildSnooze15Update(task, today);
    updateTaskMutation.mutate({ id: task.id, data });
  };

  const handleSnoozeTomorrow = (task) => {
    const data = buildSnoozeTomorrowUpdate(task, today);
    updateTaskMutation.mutate({ id: task.id, data });
  };

  const isInitialLoading =
    (isLoadingTasks && allTasks.length === 0) ||
    (isLoadingHabits && habits.length === 0) ||
    (isLoadingLogs && habitLogs.length === 0 && habits.length === 0) ||
    (isLoadingWellness && wellnessChecks.length === 0 && allTasks.length === 0) ||
    (isLoadingSettings && !settings && allTasks.length === 0);

  const showSkeleton = isInitialLoading && allTasks.length === 0 && habits.length === 0;

  useEffect(() => {
    if (!showSkeleton && revealOnce) markDashboardRevealed();
  }, [showSkeleton, revealOnce]);

  if (showSkeleton) {
    // Mesma silhueta do Hoje (e do fallback da rota): faixa, agora, trilha, hábitos; ferramentas e semana.
    return <DashboardSkeleton />;
  }

  const habitsGlance = (
    <div className="praxis-dashboard-reveal praxis-rise" style={{ "--rise-delay": "60ms" }}>
      <HabitsGlance
        today={today}
        clock={clock}
        compounds={compoundHabits}
        habits={standaloneHabitsDueToday}
        sinceHabits={sinceHabits}
        habitLogs={habitLogs}
        weekHabitLogs={weekHabitLogs}
        read={habitsRead}
        onToggleHabit={(habitId, isDone, value) => toggleHabitMutation.mutate({ habitId, isDone, value })}
        onQuickIncrement={(habit, inc) => quickIncrementMutation.mutateAsync({ habit, increment: inc })}
        onSkipHabit={(habitId, skipReason, skipNote) =>
          skipHabitMutation.mutate({ habitId, skipReason, skipNote })
        }
        onEditHabit={setEditingHabit}
      />
    </div>
  );

  // PC: esquerda = Agora + Semana; direita = Hábitos + Ferramentas + Consistência; a trilha do dia ocupa a
  // largura toda logo abaixo. Assim as duas colunas terminam perto da mesma altura (QA da A.N.A.: sobravam
  // ~300 px vazios à direita) e semana e mapa continuam antes da trilha.
  const weekBlock = (
    <div className="praxis-rise grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-1" data-testid="dashboard-week-block" style={{ "--rise-delay": "80ms" }}>
      <WeekPanel today={today} />
      {twoColumns ? null : <YearHeatmap today={today} compact />}
    </div>
  );

  const dayTrail = (
  <div id="trilha-do-dia" className="praxis-dashboard-reveal praxis-rise scroll-mt-20" style={{ "--rise-delay": "90ms" }}>
      <DayTrack
        tasks={tasks}
        today={today}
        clock={clock}
        read={tasksRead}
        behind={nowPlan.behind}
        onToggleComplete={toggleTaskStatus}
        onEditTask={setEditingTask}
        onDeleteTask={setTaskPendingDelete}
        onNotToday={(t) => notTodayTaskMutation.mutate(t.id)}
        notTodayBusy={notTodayTaskMutation.isPending}
        onSnooze15={handleSnooze15}
      />
    </div>
  );

  return (
    <div
      className="praxis-page praxis-dashboard flex flex-col gap-4 space-y-0 sm:gap-5"
      data-reveal={revealOnce ? "once" : undefined}
    >
      {/* OfflineBanner vive no AppLayout — vale para todas as abas, não só o Hoje. */}
      <PwaInstallBanner />

      <div className="praxis-dashboard-reveal praxis-rise" style={{ "--rise-delay": "0ms" }}>
        <DayStrip
          greeting={greeting}
          clock={clock}
          userName={settings?.full_name}
          left={streakQuery.data?.today_left}
          total={streakQuery.data?.today_total}
          unknown={!dayCountKnown}
          onOpenPraxia={openPraxia}
        />
      </div>

      {authUser?.onboarding?.first_steps === "show" ? (
        <Suspense fallback={null}>
          <FirstStepsCard />
        </Suspense>
      ) : null}

      <div className="grid grid-cols-1 items-start gap-4 sm:gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(380px,0.6fr)] xl:gap-6">
        <div className="min-w-0 space-y-4 sm:space-y-5" data-testid="dashboard-col-left">
          <div className="praxis-dashboard-reveal praxis-rise" data-tour="hoje-agora" style={{ "--rise-delay": "30ms" }}>
            <NowBlock
              task={nowPlan.now}
              next={nowPlan.next}
              today={today}
              clock={clock}
              read={tasksRead}
              busy={Boolean(nowPlan.now && busyTasks.has(nowPlan.now.id))}
              onComplete={toggleTaskStatus}
              onSnooze15={handleSnooze15}
              onSnoozeTomorrow={handleSnoozeTomorrow}
              onAddTask={() => setShowNewTaskForm(true)}
            />
          </div>

          {/* Celular: o primeiro hábito fica marcável sem rolar, logo abaixo do Agora. */}
          {twoColumns ? null : habitsGlance}

          {weekBlock}
          {twoColumns ? null : dayTrail}
        </div>

        {/* Segunda coluna: hábitos com bolinhas da semana e atalhos extras. */}
        <div className="min-w-0 space-y-4 sm:space-y-5" data-testid="dashboard-col-right">
          {twoColumns ? habitsGlance : null}
        <Collapsible defaultOpen={false} asChild>
        <aside
          className="praxis-dashboard-reveal praxis-rise min-w-0 space-y-3"
          style={{ "--rise-delay": "120ms" }}
          aria-labelledby="tools-title"
          data-testid="day-tools"
        >
          <div className="flex min-w-0 items-center gap-2">
            <CollapsibleTrigger asChild>
              <Button variant="ghost" className="min-h-12 min-w-0 flex-1 justify-between rounded-2xl border border-border bg-card/60 px-4 text-base font-semibold hover:bg-secondary" aria-labelledby="tools-title">
                <span id="tools-title" className="inline-flex items-center gap-2"><LayoutGrid className="size-4 text-primary" aria-hidden />Ferramentas</span>
                <ChevronDown className="size-4" aria-hidden />
              </Button>
            </CollapsibleTrigger>
            <Button shape="pill" asChild variant="ai" className="min-h-11 shrink-0 rounded-full"><Link to="/praxis-ia">PraxIA</Link></Button>
          </div>
          <CollapsibleContent className="space-y-3" data-testid="tools-grid">
            <ToolsPanel
              today={today}
              clock={clock}
              todayCheck={todayCheck}
              wellnessQuery={wellnessQuery}
              onSaveWellness={(d) => saveWellnessMutation.mutateAsync(d)}
              focusGoalMinutes={settings?.focus_weekly_goal_minutes}
            />
          </CollapsibleContent>
        </aside>
        </Collapsible>
          {twoColumns ? (
            <div className="praxis-rise" style={{ "--rise-delay": "140ms" }}>
              <YearHeatmap today={today} compact />
            </div>
          ) : null}
        </div>
      </div>

      {twoColumns ? dayTrail : null}

      <TodayPulseGrid
        today={today}
        clock={clock}
        financeEnabled={Boolean(enabledModules.financas)}
        summaryQuery={todaySummaryQuery}
        todayCheck={todayCheck}
        wellnessQuery={wellnessQuery}
        onSaveWellness={(d) => saveWellnessMutation.mutateAsync(d)}
      />

      <div className="praxis-rise" data-testid="dashboard-year-map" style={{ "--rise-delay": "220ms" }}>
        <YearHeatmap today={today} bestHabitStreak={bestHabitStreak} />
      </div>

      <Collapsible
        defaultOpen={false}
        className="praxis-dashboard-reveal praxis-rise rounded-2xl border border-white/[0.055] bg-white/[0.018]"
        style={{ "--rise-delay": "240ms" }}
      >
        <CollapsibleTrigger asChild>
          <Button shape="pill" variant="ghost" className="h-auto min-h-12 w-full justify-between rounded-2xl px-4 py-3 hover:bg-white/[0.025] sm:px-5">
            <span className="text-left text-sm font-medium">Sugestões e reflexão</span>
            <ChevronDown className="h-4 w-4 shrink-0 opacity-55" />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="space-y-4 px-3 pb-5 sm:px-4">
          {/* A rotina de abertura fica no card de rotinas — sem duplicar a manhã. */}
          <SuggestedGoalCard />
          <WeeklyReviewPrompt />
          <AvoidanceWidget />
        </CollapsibleContent>
      </Collapsible>

      <XpProgressStrip className="praxis-dashboard-reveal" />

      <Dialog
        open={Boolean(editingHabit)}
        onOpenChange={(open) => {
          if (!open) setEditingHabit(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Editar hábito</DialogTitle>
          </DialogHeader>
          {editingHabit && (
            <HabitForm
              key={editingHabit.id}
              initial={editingHabit}
              onSubmit={(data) => updateHabitMutation.mutate({ id: editingHabit.id, data })}
              onCancel={() => setEditingHabit(null)}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(editingTask)}
        onOpenChange={(open) => {
          if (!open) setEditingTask(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Editar tarefa</DialogTitle>
          </DialogHeader>
          {editingTask && (
            <TaskForm
              initial={editingTask}
              onCancel={() => setEditingTask(null)}
              onSubmit={(data) => updateTaskMutation.mutate({ id: editingTask.id, data })}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={showNewTaskForm} onOpenChange={setShowNewTaskForm}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Nova tarefa</DialogTitle>
          </DialogHeader>
          <TaskForm
            initial={{ date: today }}
            onCancel={() => setShowNewTaskForm(false)}
            onSubmit={(data) => createTaskMutation.mutate(data)}
          />
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(taskPendingDelete)}
        onOpenChange={(open) => {
          if (!open) setTaskPendingDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir tarefa?</AlertDialogTitle>
            <AlertDialogDescription>
              {taskPendingDelete && (
                <>
                  "{cleanPriorityPrefix(taskPendingDelete.title)}"
                  {taskPendingDelete.status === "pending" || taskPendingDelete.status === "in_progress"
                    ? " está aberta e será excluída."
                    : " será excluída."}{" "}
                  Isso não pode ser desfeito.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: "destructive", shape: "pill" })}
              onClick={() => {
                if (taskPendingDelete) deleteTaskMutation.mutate(taskPendingDelete.id);
                setTaskPendingDelete(null);
              }}
            >
              Excluir
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

    </div>
  );
}
