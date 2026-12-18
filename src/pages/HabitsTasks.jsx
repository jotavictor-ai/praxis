import { useDuplicateChoice } from '@/components/shared/DuplicateChoice';
import React, { useRef, useState, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { praxisApi } from '@/api/praxisClient';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import PillTabs from '@/components/layout/PillTabs';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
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
import { buttonVariants } from '@/components/ui/button';
import { Plus, CheckCircle2, Circle, Flame, Eraser, Archive, ListTodo, GripVertical, SlidersHorizontal, BarChart3 } from 'lucide-react';
import { PageHero, StatGrid, StatTile, PraxisEmptyState, SectionHeader } from '@/components/layout/PraxisPage';
import { SectionLoadError, SectionLoading } from '@/components/shared/SectionRead';
import { buildSectionRead, isReadable } from '@/lib/readState';
import { cn } from '@/lib/utils';
import TaskForm from '@/components/habits-tasks/TaskForm';
import QuickTaskInput from '@/components/habits-tasks/QuickTaskInput';
import TaskRecurrenceBadge from '@/components/habits-tasks/TaskRecurrenceBadge';
import { notifyPraxisRecurrenceSpawned } from '@/lib/praxisRecurrenceToast';
import { dispatchPraxisLevelUpFromResponse } from '@/lib/praxisLevelUp';
import HabitForm from '@/components/habits-tasks/HabitForm';
import CompoundHabitsWidget from '@/components/dashboard/CompoundHabitsWidget';
import SinceHabitCard from '@/components/dashboard/SinceHabitCard';
import { TaskRowMenu, HabitRowMenu } from '@/components/habits-tasks/ListRowMenus';
import NoiseCleanupDialog from '@/components/habits-tasks/NoiseCleanupDialog';
import TaskBulkArchiveDialog from '@/components/habits-tasks/TaskBulkArchiveDialog';
import { Checkbox } from '@/components/ui/checkbox';
import { getCategoriesForUser } from '@/lib/categories';
import { useAuth } from '@/lib/AuthContext';
import { sparkAt } from '@/lib/celebration';
import { fortalezaDateKey } from '@/lib/dates';
import { buildMovedOrder, buildDragOrder } from '@/lib/taskReorder';
import { isTaskOpen, isTaskDone, isTaskMissed, isInboxTask, cleanPriorityPrefix } from '@/lib/tasks';
import { toast } from 'sonner';
import { useTaskStatus } from '@/hooks/useTaskStatus';
import { useHabitDay } from '@/hooks/useHabitDay';
import { clearTaskBusy, getTaskBusy, setTaskBusy, useBusyTasks } from '@/lib/taskBusy';
import { reportTaskWriteFailure } from '@/lib/taskStatus';
import {
  countHabitDayOutcomes,
  getHabitDayOutcome,
  isHabitDueOnDate,
  isQuantitativeHabit,
  isQuickIncrementHabit,
  todayLogForHabit,
} from '@/lib/habits';
import SkipHabitSheet from '@/components/habits-tasks/SkipHabitSheet';
import QuantLogSheet from '@/components/habits-tasks/QuantLogSheet';
import { partitionCompoundHabitsForDay } from '@/lib/compoundHabitOrder';
import {
  TASK_SCOPE_CHIPS,
  filterTasksByScope,
  filterTasksForListPresentation,
  sortTasksForList,
  countOpenOverdue,
  countOpenInbox,
  isTaskOverdue,
  addDaysToDateKey,
} from '@/lib/taskListFilters';
import {
  habitTasksTabFromSearchParams,
  setHabitTasksTabInSearchParams,
  taskScopeFromSearchParams,
  setTaskScopeInSearchParams,
  preferredTaskLens,
  rememberTaskLens,
  setTaskLensInSearchParams,
  taskIdFromSearchParams,
  setTaskIdInSearchParams,
  taskDayFromSearchParams,
  setTaskDayInSearchParams,
  itemHref,
} from '@/lib/urlDeepLinks';
import {
  boardColumnForTask,
  weekRange,
  applyBoardMove,
  moveTaskToColumn,
  reorderColumnIds,
  sortedBoardColumn,
} from '@/lib/taskLenses';
import { tasksForDay, shiftWeek, toggleSelectedDay, formatDayLabel, weekStripHint } from '@/lib/taskWeekStrip';
import { useIsMobile } from '@/hooks/use-mobile';
import { useMinWidth } from '@/hooks/useMinWidth';
import TaskBoard from '@/components/habits-tasks/TaskBoard';
import TaskWeek from '@/components/habits-tasks/TaskWeek';
import TaskWeekStrip from '@/components/habits-tasks/TaskWeekStrip';
import TaskLensSwitch from '@/components/habits-tasks/TaskLensSwitch';
import TaskDetailPanel from '@/components/habits-tasks/TaskDetailPanel';
import HabitRowCard from '@/components/habits-tasks/HabitRowCard';
import HabitMonthGrid from '@/components/habits-tasks/HabitMonthGrid';
import {
  TaskCardMeta,
  TaskPriorityRuler,
  PRIORITY_CONFIG,
  taskPriorityKey,
} from '@/components/habits-tasks/TaskCardParts';
import { DragDropContext, Droppable, Draggable } from '@hello-pangea/dnd';

function DestinationHeader({ title, icon: Icon, count, summary, children }) {
  return (
    <div>
      <SectionHeader title={title} icon={Icon} count={count} action={children} />
      {summary}
    </div>
  );
}

/**
 * destination: null = tela conjunta (/habitos-tarefas, links antigos);
 * 'habits' | 'tasks' = destino curto, a lista começa logo abaixo do topo.
 */
export default function HabitsTasks({ destination = null }) {
  const { user } = useAuth();
  const categories = React.useMemo(() => getCategoriesForUser(user), [user]);
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [viewState, setView] = useState(() => habitTasksTabFromSearchParams(searchParams));
  const [habitMonthMode, setHabitMonthMode] = useState(() => searchParams.get('modo') === 'mes' || searchParams.get('tab') === 'month');
  const view = destination || viewState;
  // Filtro por área, modos de planejamento e ações em lote: fechados até pedir.
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [createTaskInitial, setCreateTaskInitial] = useState(null);
  const [showHabitForm, setShowHabitForm] = useState(false);
  const [editingHabit, setEditingHabit] = useState(null);
  const [savingHabitId, setSavingHabitId] = useState(null);
  const [noiseDialogOpen, setNoiseDialogOpen] = useState(false);
  const [bulkArchiveOpen, setBulkArchiveOpen] = useState(false);
  const [taskSelectionMode, setTaskSelectionMode] = useState(false);
  const [selectedTaskIds, setSelectedTaskIds] = useState(() => new Set());
  const [taskScope, setTaskScope] = useState(() => taskScopeFromSearchParams(searchParams));
  const [lensState, setLens] = useState(() => preferredTaskLens(searchParams));
  const [groupByDeadline, setGroupByDeadline] = useState(false);
  const lens = destination === 'habits' ? 'list' : lensState;
  const [skipSheetHabit, setSkipSheetHabit] = useState(null);
  const [quantSheetHabit, setQuantSheetHabit] = useState(null);
  const [taskPendingDelete, setTaskPendingDelete] = useState(null);
  const [habitPendingDelete, setHabitPendingDelete] = useState(null);
  const queryClient = useQueryClient();
  const saveWithChoice = useDuplicateChoice();
  const habitRowRefs = useRef(new Map());
  const today = fortalezaDateKey();
  const isMobile = useIsMobile();
  const isWide = useMinWidth(1280);
  // Faixa da semana: semana mostrada e dia escolhido (Lista filtra; Linha do tempo foca no celular).
  const [weekBase, setWeekBase] = useState(() => taskDayFromSearchParams(searchParams) || today);
  const [selectedDay, setSelectedDay] = useState(() => taskDayFromSearchParams(searchParams));
  const openTaskId = taskIdFromSearchParams(searchParams);

  useEffect(() => {
    setView(habitTasksTabFromSearchParams(searchParams));
    setHabitMonthMode(searchParams.get('modo') === 'mes' || searchParams.get('tab') === 'month');
    setTaskScope(taskScopeFromSearchParams(searchParams));
    setLens(preferredTaskLens(searchParams));
    // ?day= (vindo da semana do Hoje) escolhe o dia uma vez e sai da URL.
    const linkedDay = taskDayFromSearchParams(searchParams);
    if (searchParams.has('day')) {
      if (linkedDay) {
        setWeekBase(linkedDay);
        setSelectedDay(linkedDay);
      }
      setSearchParams(setTaskDayInSearchParams(searchParams, null), { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const handleOpenCreateTask = (initialData = null) => {
    setCreateTaskInitial(initialData);
    setShowTaskForm(true);
  };

  const handleLensChange = (nextLens) => {
    rememberTaskLens(nextLens);
    setLens(nextLens);
    setSearchParams(setTaskLensInSearchParams(searchParams, nextLens), { replace: true });
  };

  const handleTaskScopeChange = (scope) => {
    setTaskScope(scope);
    setSearchParams(setTaskScopeInSearchParams(searchParams, scope), { replace: true });
    setSelectedTaskIds(new Set());
    setSelectedDay(null);
  };

  const handleSelectDay = (day) => {
    setSelectedDay((current) => toggleSelectedDay(current, day));
    setSelectedTaskIds(new Set());
  };

  const handleWeekChange = (delta) => {
    setWeekBase((base) => shiftWeek(base, delta));
    setSelectedDay(null);
  };

  const handleWeekToday = () => {
    setWeekBase(today);
    setSelectedDay(null);
  };

  // Painel de detalhe: ?task=<id> é a fonte da verdade (compartilhável).
  const openTask = (task) => {
    if (!task?.id) return;
    setSearchParams((prev) => setTaskIdInSearchParams(prev, task.id), { replace: true });
  };

  const closeTask = () => {
    setSearchParams((prev) => setTaskIdInSearchParams(prev, null), { replace: true });
  };

  const handleHabitMonthMode = (isMonth) => {
    setHabitMonthMode(isMonth);
    const next = new URLSearchParams(searchParams);
    if (destination === 'habits') {
      if (isMonth) next.set('modo', 'mes');
      else next.delete('modo');
    } else if (isMonth) {
      next.set('tab', 'month');
      next.delete('modo');
    } else {
      next.delete('modo');
      if (next.get('tab') === 'month') next.delete('tab');
    }
    setSearchParams(next, { replace: true });
  };

  const handleViewChange = (next) => {
    if (next === 'month') {
      setLens('list');
      handleHabitMonthMode(true);
      return;
    }
    setHabitMonthMode(false);
    setView(next);
    if (next === 'habits') setLens('list');
    const updated = setHabitTasksTabInSearchParams(searchParams, next);
    updated.delete('modo');
    setSearchParams(updated, { replace: true });
  };

  const tasksQuery = useQuery({
    queryKey: ['tasks', today],
    queryFn: () => praxisApi.tasks.list({ limit: 50, include_overdue: '1', today }),
    staleTime: 60_000,
  });
  const { data: tasks = [] } = tasksQuery;
  const habitsQuery = useQuery({
    queryKey: ['habits', 'active', today],
    queryFn: () => praxisApi.habits.list({ status: 'active', date: today }),
    staleTime: 60_000,
  });
  const { data: habits = [] } = habitsQuery;
  const linkedHabitId = searchParams.get('habit');
  const linkedHabits = useQuery({
    queryKey: ['allHabits', 'all', today],
    queryFn: () => praxisApi.habits.list({ status: 'all', date: today }),
    enabled: Boolean(linkedHabitId),
  });
  useEffect(() => {
    if (!linkedHabitId || !linkedHabits.data) return;
    const habit = linkedHabits.data.flatMap(h => [h, ...(h.children || [])]).find(h => h.id === linkedHabitId);
    if (habit) setEditingHabit(habit);
    else toast.error('Não encontrei esse hábito.');
    setSearchParams(prev => { const next = new URLSearchParams(prev); next.delete('habit'); return next; }, { replace: true });
  }, [linkedHabitId, linkedHabits.data, setSearchParams]);
  const habitLogsQuery = useQuery({ queryKey: ['habitLogs', today], queryFn: () => praxisApi.habitLogs.list({ date: today }) });
  const { data: habitLogs = [] } = habitLogsQuery;
  // Lista vazia só vale depois de ler: antes disso é "carregando" ou "não consegui ler", nunca "nenhum hábito".
  const tasksRead = buildSectionRead([tasksQuery]);
  const habitsRead = buildSectionRead([habitsQuery, habitLogsQuery]);
  const activeHabitsList = habits;

  const createTask = useMutation({
    mutationFn: (data) => saveWithChoice(praxisApi.tasks.create, data),
    onSuccess: row => {
      if (row.reused) navigate(itemHref({ type: 'task', id: row.id }));
      queryClient.invalidateQueries({ queryKey: ['allTasks'] });
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['dashboardTasks'] });
      queryClient.invalidateQueries({ queryKey: ['pendingTasks'] });
      setShowTaskForm(false);
    },
  });

  const handleQuickAddTask = (title) => {
    createTask.mutate(
      { title, date: null, status: 'pending', source: 'manual' },
      {
        onSuccess: row => {
          if (row.reused) return;
          if (lens === 'list' && taskScope === 'today') {
            handleTaskScopeChange('inbox');
          }
          toast.success('Foi pra Caixa');
        },
        onError: (err) => {
          if (!err.dismissed) reportTaskWriteFailure(err, { fallback: 'Não deu para criar a tarefa. Tente de novo.' });
        },
      }
    );
  };

  // Edição de tarefa: TaskDetailPanel grava sozinho (otimista, com rollback).

  const createHabit = useMutation({
    mutationFn: (data) => saveWithChoice(praxisApi.habits.create, data),
    onSuccess: row => {
      queryClient.invalidateQueries({ queryKey: ['allHabits'] });
      queryClient.invalidateQueries({ queryKey: ['habits'] });
      setShowHabitForm(false);
      if (row.reused) navigate(itemHref({ type: 'habit', id: row.id }));
    },
    onError: error => { if (!error.dismissed) toast.error(error.message); },
  });

  const updateHabit = useMutation({
    mutationFn: ({ id, data }) => saveWithChoice(body => praxisApi.habits.update(id, body), data),
    onSuccess: row => {
      queryClient.invalidateQueries({ queryKey: ['allHabits'] });
      queryClient.invalidateQueries({ queryKey: ['habits'] });
      queryClient.invalidateQueries({ queryKey: ['goalHabits'] });
      setEditingHabit(null);
      if (row?.reused) navigate(itemHref({ type: 'habit', id: row.id }));
    },
  });

  const deleteTask = useMutation({
    mutationFn: (id) => praxisApi.tasks.delete(id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: ['tasks'] });
      await queryClient.cancelQueries({ queryKey: ['allTasks'] });
      await queryClient.cancelQueries({ queryKey: ['dashboardTasks'] });

      const prevTasks = queryClient.getQueriesData({ queryKey: ['tasks'] });
      const prevAllTasks = queryClient.getQueriesData({ queryKey: ['allTasks'] });
      const prevDashboard = queryClient.getQueriesData({ queryKey: ['dashboardTasks'] });

      const filterList = (old) => {
        if (!Array.isArray(old)) return old;
        return old.filter((t) => t.id !== id);
      };

      queryClient.setQueriesData({ queryKey: ['tasks'] }, filterList);
      queryClient.setQueriesData({ queryKey: ['allTasks'] }, filterList);
      queryClient.setQueriesData({ queryKey: ['dashboardTasks'] }, filterList);

      return { prevTasks, prevAllTasks, prevDashboard };
    },
    onError: (_err, _id, context) => {
      context?.prevTasks?.forEach(([key, val]) => queryClient.setQueryData(key, val));
      context?.prevAllTasks?.forEach(([key, val]) => queryClient.setQueryData(key, val));
      context?.prevDashboard?.forEach(([key, val]) => queryClient.setQueryData(key, val));
      toast.error('Erro ao excluir tarefa');
    },
    onSuccess: () => {
      toast.success('Tarefa excluída');
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['allTasks'] });
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['dashboardTasks'] });
      queryClient.invalidateQueries({ queryKey: ['pendingTasks'] });
      queryClient.invalidateQueries({ queryKey: ['gamification'] });
    },
  });

  const deleteHabit = useMutation({
    mutationFn: (id) => praxisApi.habits.delete(id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: ['allHabits'] });
      await queryClient.cancelQueries({ queryKey: ['habits'] });
      await queryClient.cancelQueries({ queryKey: ['habitLogs'] });

      const prevAllHabits = queryClient.getQueriesData({ queryKey: ['allHabits'] });
      const prevHabits = queryClient.getQueriesData({ queryKey: ['habits'] });
      const prevLogs = queryClient.getQueriesData({ queryKey: ['habitLogs'] });

      const filterHabitList = (old) => {
        if (!Array.isArray(old)) return old;
        return old
          .filter((h) => h.id !== id)
          .map((h) => ({
            ...h,
            children: Array.isArray(h.children)
              ? h.children.filter((c) => c.id !== id)
              : h.children,
          }));
      };

      queryClient.setQueriesData({ queryKey: ['allHabits'] }, filterHabitList);
      queryClient.setQueriesData({ queryKey: ['habits'] }, filterHabitList);
      queryClient.setQueriesData({ queryKey: ['habitLogs'] }, (old) =>
        Array.isArray(old) ? old.filter((l) => l.habit_id !== id) : old
      );

      return { prevAllHabits, prevHabits, prevLogs };
    },
    onError: (_err, _id, context) => {
      context?.prevAllHabits?.forEach(([key, val]) => queryClient.setQueryData(key, val));
      context?.prevHabits?.forEach(([key, val]) => queryClient.setQueryData(key, val));
      context?.prevLogs?.forEach(([key, val]) => queryClient.setQueryData(key, val));
      toast.error('Erro ao excluir hábito');
    },
    onSuccess: () => {
      toast.success('Hábito excluído');
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['allHabits'] });
      queryClient.invalidateQueries({ queryKey: ['habits'] });
      queryClient.invalidateQueries({ queryKey: ['habitLogs'] });
    },
  });

  const reorderTasks = useMutation({
    mutationFn: (orderedIds) => praxisApi.tasks.reorder(orderedIds),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['allTasks'] });
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
  });

  // Quadro: muda de coluna (se mudou) e grava a nova ordem da coluna. Otimista, com rollback.
  const moveBoardTask = useMutation({
    mutationFn: async ({ task, patch, orderedIds }) => {
      // PUT usa COALESCE: null não limpa. '' limpa (mesma convenção do TaskForm) — ex.: mover pra Caixa.
      const body = Object.fromEntries(
        Object.entries(patch).map(([key, value]) => [key, (key === 'date' || key === 'time') && value === null ? '' : value])
      );
      const updated = Object.keys(body).length > 0 ? await praxisApi.tasks.update(task.id, body) : null;
      await praxisApi.tasks.reorder(orderedIds);
      return updated;
    },
    onMutate: async ({ task, patch, orderedIds }) => {
      setTaskBusy(task.id, 'saving');
      await queryClient.cancelQueries({ queryKey: ['tasks'] });
      await queryClient.cancelQueries({ queryKey: ['allTasks'] });
      await queryClient.cancelQueries({ queryKey: ['dashboardTasks'] });

      const prevTasks = queryClient.getQueriesData({ queryKey: ['tasks'] });
      const prevAllTasks = queryClient.getQueriesData({ queryKey: ['allTasks'] });
      const prevDashboard = queryClient.getQueriesData({ queryKey: ['dashboardTasks'] });

      const move = { taskId: task.id, patch, orderedIds };
      const updateList = (old) => (Array.isArray(old) ? applyBoardMove(old, move, today) : old);
      queryClient.setQueriesData({ queryKey: ['tasks'] }, updateList);
      queryClient.setQueriesData({ queryKey: ['allTasks'] }, updateList);
      queryClient.setQueriesData({ queryKey: ['dashboardTasks'] }, updateList);

      return { prevTasks, prevAllTasks, prevDashboard };
    },
    onError: (err, { task, patch }, context) => {
      context?.prevTasks?.forEach(([key, val]) => queryClient.setQueryData(key, val));
      context?.prevAllTasks?.forEach(([key, val]) => queryClient.setQueryData(key, val));
      context?.prevDashboard?.forEach(([key, val]) => queryClient.setQueryData(key, val));
      // Só concluir/reabrir vira pergunta depois do login; mudança de coluna o usuário refaz.
      const reopens = patch?.status === 'pending' && isTaskDone(task);
      reportTaskWriteFailure(err, {
        task,
        nextStatus: reopens ? patch.status : null,
        fallback: 'Não deu pra mover a tarefa. Tente de novo.',
      });
    },
    onSuccess: (data) => {
      if (!data) return;
      dispatchPraxisLevelUpFromResponse(data);
      notifyPraxisRecurrenceSpawned(data);
    },
    onSettled: (_data, _err, { task }) => {
      clearTaskBusy(task.id);
      queryClient.invalidateQueries({ queryKey: ['allTasks'] });
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['dashboardTasks'] });
      queryClient.invalidateQueries({ queryKey: ['pendingTasks'] });
      queryClient.invalidateQueries({ queryKey: ['gamification'] });
    },
  });

  // Um item com gravação em andamento não aceita outro movimento até a resposta chegar.
  const moveTaskOnBoard = async move => {
    if (!move?.task || getTaskBusy(move.task.id)) return;
    if (move.patch.status === 'completed' && !isTaskDone(move.task)) {
      const result = await setTaskStatus(move.task, 'completed');
      if (result.ok) {
        try { await reorderTasks.mutateAsync(move.orderedIds); }
        catch { toast.error('Tarefa concluída. Não consegui salvar a ordem da coluna.'); }
      }
      return;
    }
    await moveBoardTask.mutateAsync(move).catch(() => {}); // onError já restaurou a lista e avisou.
  };

  const BOARD_CREATE_FIELDS = {
    inbox: { date: null, status: 'pending' },
    todo: { date: today, status: 'pending' },
    doing: { date: today, status: 'in_progress' },
    done: { date: today, status: 'completed' },
  };

  const handleCreateInColumn = (columnId, title) =>
    createTask
      .mutateAsync({ title, source: 'manual', ...(BOARD_CREATE_FIELDS[columnId] || BOARD_CREATE_FIELDS.inbox) })
      .catch((err) => {
        reportTaskWriteFailure(err, { fallback: 'Não deu para criar a tarefa. Tente de novo.' });
        throw err;
      });

  // "Mover para…" do painel: mesma regra do quadro (fim da coluna de destino).
  const handleMoveTaskToColumn = (task, columnId) => {
    const orderedIds = reorderColumnIds(sortedBoardColumn(tasks, columnId, today), task.id, Infinity);
    const patch = moveTaskToColumn(task, columnId, today);
    moveTaskOnBoard({ task, patch, orderedIds });
  };

  const listOpenTask = openTaskId ? tasks.find((t) => String(t.id) === openTaskId) : null;
  const { data: fetchedOpenTask, isError: openTaskMissing } = useQuery({
    queryKey: ['task', openTaskId],
    queryFn: () => praxisApi.tasks.get(openTaskId),
    enabled: Boolean(openTaskId) && !listOpenTask,
    retry: false,
  });
  const panelTask = listOpenTask || (fetchedOpenTask && String(fetchedOpenTask.id) === openTaskId ? fetchedOpenTask : null);

  useEffect(() => {
    if (!openTaskId || !openTaskMissing) return;
    toast.error('Não achei essa tarefa.');
    setSearchParams((prev) => setTaskIdInSearchParams(prev, null), { replace: true });
  }, [openTaskId, openTaskMissing, setSearchParams]);

  const reorderHabits = useMutation({
    mutationFn: (orderedIds) => praxisApi.habits.reorder(orderedIds),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['allHabits'] });
      queryClient.invalidateQueries({ queryKey: ['habits'] });
    },
  });

  // Marcar/reabrir: caminho único (sessão, rede, item ocupado) em src/lib/taskStatus.js.
  const { toggle: toggleTaskStatus, setStatus: setTaskStatus } = useTaskStatus();
  const busyTasks = useBusyTasks();

  const { toggleHabit, quickIncrementHabit, skipHabit } = useHabitDay({
    today,
    habitLogs,
    onSkipSuccess: () => {
      toast('Registrado. O importante é não quebrar a corrente dois dias seguidos.');
      setSkipSheetHabit(null);
    },
  });

  const notTodayTask = useMutation({
    mutationFn: (taskId) => praxisApi.tasks.notToday(taskId, {}),
    onMutate: async (taskId) => {
      await queryClient.cancelQueries({ queryKey: ['allTasks'] });
      await queryClient.cancelQueries({ queryKey: ['tasks'] });
      await queryClient.cancelQueries({ queryKey: ['dashboardTasks'] });

      const prevAllTasks = queryClient.getQueriesData({ queryKey: ['allTasks'] });
      const prevTasks = queryClient.getQueriesData({ queryKey: ['tasks'] });
      const prevDashboard = queryClient.getQueriesData({ queryKey: ['dashboardTasks'] });

      const updateList = (old) => {
        if (!Array.isArray(old)) return old;
        return old.map((t) =>
          t.id === taskId
            ? {
                ...t,
                status: 'pending',
                date: addDaysToDateKey(today, 1),
                day_outcome: 'not_today',
                day_outcome_date: today,
              }
            : t
        );
      };

      queryClient.setQueriesData({ queryKey: ['allTasks'] }, updateList);
      queryClient.setQueriesData({ queryKey: ['tasks'] }, updateList);
      queryClient.setQueriesData({ queryKey: ['dashboardTasks'] }, updateList);

      return { prevAllTasks, prevTasks, prevDashboard };
    },
    onError: (_err, _taskId, context) => {
      context?.prevAllTasks?.forEach(([key, val]) => queryClient.setQueryData(key, val));
      context?.prevTasks?.forEach(([key, val]) => queryClient.setQueryData(key, val));
      context?.prevDashboard?.forEach(([key, val]) => queryClient.setQueryData(key, val));
      toast.error('Erro ao adiar tarefa');
    },
    onSuccess: () => {
      toast('Adiado. Empurrado pra amanhã sem culpa, mas com compromisso.');
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['allTasks'] });
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['dashboardTasks'] });
    },
  });

  const habitDayOutcome = (habitId) => {
    const log = todayLogForHabit(habitLogs, habitId, today);
    return getHabitDayOutcome(log);
  };


  const bulkArchiveTasks = useMutation({
    mutationFn: async (ids) => {
      for (const id of ids) {
        await praxisApi.tasks.update(id, { status: 'cancelled' });
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['allTasks'] });
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['dashboardTasks'] });
      setBulkArchiveOpen(false);
      setTaskSelectionMode(false);
      setSelectedTaskIds(new Set());
    },
  });

  const bulkCancelTasks = useMutation({
    mutationFn: async (ids) => {
      for (const id of ids) {
        await praxisApi.tasks.update(id, { status: 'cancelled' });
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['allTasks'] });
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['dashboardTasks'] });
      setNoiseDialogOpen(false);
    },
  });

  const handleQuickIncrement = async (habit, evt) => {
    if (savingHabitId === habit.id) return;
    setSavingHabitId(habit.id);

    const target = habitRowRefs.current.get(habit.id);
    const rect = (evt?.currentTarget || target)?.getBoundingClientRect?.();
    if (rect) sparkAt(rect.left + 28, rect.top + rect.height / 2);

    try {
      await quickIncrementHabit.mutateAsync({
        habit,
        increment: habit.quick_increment ?? 0.5,
      });
    } finally {
      setSavingHabitId(null);
    }
  };

  const handleToggleHabit = (habit, isDone, evt) => {
    if (isQuickIncrementHabit(habit) && !isDone) {
      handleQuickIncrement(habit, evt);
      return;
    }
    if (isQuantitativeHabit(habit) && !isDone) {
      setQuantSheetHabit(habit);
      return;
    }
    if (!isDone) {
      const target = habitRowRefs.current.get(habit.id);
      const rect = (evt?.currentTarget || target)?.getBoundingClientRect?.();
      if (rect) sparkAt(rect.left + 28, rect.top + rect.height / 2);
    }
    toggleHabit.mutate({ habitId: habit.id, isDone });
  };

  const boardTasksCount = tasks.filter((t) => {
    if (categoryFilter !== 'all' && t.category !== categoryFilter) return false;
    return boardColumnForTask(t, today) !== null;
  }).length;

  const categoryTasks = categoryFilter === 'all' ? tasks : tasks.filter((t) => t.category === categoryFilter);

  const weekRangeShown = weekRange(weekBase);
  const weekTasksCount = categoryTasks.filter((t) => {
    if (t.category === 'ideias' || t.status === 'cancelled') return false;
    if (!t.date) return false;
    const d = String(t.date).slice(0, 10);
    return d >= weekRangeShown.start && d <= weekRangeShown.end;
  }).length;

  const scopedTasks = filterTasksByScope(tasks, taskScope, today);
  const overdueInScope = countOpenOverdue(scopedTasks, today);
  const overdueOpenTotal = countOpenOverdue(tasks, today);

  // Dia escolhido na faixa vira o escopo da Lista; sem dia, vale o chip de escopo.
  const listDay = lens === 'list' ? selectedDay : null;
  const filteredTasks = (
    listDay
      ? tasksForDay(categoryTasks, listDay, { includeMissed: true })
      : filterTasksForListPresentation(scopedTasks, categoryFilter, today)
  ).sort((a, b) => sortTasksForList(a, b, today));

  const archivableTasks = filteredTasks.filter((t) => isTaskOpen(t));

  const toggleTaskSelected = (id) => {
    setSelectedTaskIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const openBulkArchive = () => {
    const pool =
      selectedTaskIds.size > 0
        ? archivableTasks.filter((t) => selectedTaskIds.has(t.id))
        : archivableTasks;
    if (pool.length === 0) return;
    setBulkArchiveOpen(true);
  };

  const filteredHabits = habits.filter(h => {
    if (categoryFilter !== 'all' && h.category !== categoryFilter) return false;
    return true;
  });
  const compoundHabits = filteredHabits.filter((habit) => habit.kind === 'compound');
  const flatHabits = filteredHabits.filter((habit) => habit.kind !== 'compound');
  const { beforeChecks: openingCompounds, afterChecks: closingCompounds } =
    partitionCompoundHabitsForDay(compoundHabits);
  const checkHabits = flatHabits.filter((habit) => habit.tracking_mode !== 'since');
  const sinceHabits = flatHabits.filter((habit) => habit.tracking_mode === 'since');
  const orderedFlatHabits = [
    ...checkHabits,
    ...sinceHabits,
  ];
  const activeLeafHabits = activeHabitsList.flatMap((habit) =>
    habit.kind === 'compound' ? (habit.children || []) : [habit]
  );
  const activeHabitsDueToday = activeLeafHabits.filter(
    (h) => isHabitDueOnDate(h, today)
  );
  const habitDayCounts = countHabitDayOutcomes(activeHabitsDueToday, habitLogs, today);
  const completedHabits = habitDayCounts.done;
  const skippedHabitsToday = habitDayCounts.skipped;
  const habitsDayPct = activeHabitsDueToday.length
    ? Math.round((completedHabits / activeHabitsDueToday.length) * 100)
    : 0;

  const noiseTasks = tasks.filter(
    (t) => (t.status === 'pending' || t.status === 'in_progress') && t.date && t.date < today,
  );

  const moveTask = (taskId, direction) => {
    const orderedIds = buildMovedOrder(tasks, filteredTasks, taskId, direction);
    if (orderedIds) reorderTasks.mutate(orderedIds);
  };

  const handleTaskDragEnd = (result) => {
    if (!result.destination || reorderTasks.isPending) return;
    const orderedIds = buildDragOrder(
      tasks,
      filteredTasks,
      result.source.index,
      result.destination.index,
    );
    if (orderedIds) reorderTasks.mutate(orderedIds);
  };

  const moveHabit = (habitId, direction) => {
    const orderedIds = buildMovedOrder(habits, flatHabits, habitId, direction);
    if (orderedIds) reorderHabits.mutate(orderedIds);
  };

  const confirmDeleteTask = (task) => {
    setTaskPendingDelete(task);
  };

  const confirmDeleteHabit = (habit) => {
    setHabitPendingDelete(habit);
  };

  const dayTasks = filterTasksByScope(tasks, 'today', today);
  const dayTotal = activeHabitsDueToday.length + dayTasks.length;
  const dayDone = completedHabits + dayTasks.filter(isTaskDone).length;
  const deadlineGroup = (task) => {
    const date = String(task.date || '').slice(0, 10);
    if (!date) return 'Sem data';
    if (date === today) return 'Hoje';
    if (date === addDaysToDateKey(today, 1)) return 'Amanhã';
    return formatDayLabel(date);
  };
  const bulkArchivePool =
    selectedTaskIds.size > 0
      ? archivableTasks.filter((t) => selectedTaskIds.has(t.id))
      : archivableTasks;

  // Em Todos + Lista no desktop largo, a semana fica acima das duas colunas; no resto, dentro de Tarefas.
  const weekStripOnTop = isWide && view === 'all' && lens === 'list';
  const weekStrip = (
    <TaskWeekStrip
      weekBase={weekBase}
      today={today}
      tasks={categoryTasks}
      selectedDay={selectedDay}
      onSelectDay={handleSelectDay}
      onWeekChange={handleWeekChange}
      onToday={handleWeekToday}
      hint={weekStripHint({ lens, view, selectedDay: listDay })}
    />
  );

  const areaChips = (
    <PillTabs label="Filtrar por área" value={categoryFilter} onChange={setCategoryFilter}
      items={[{ id: 'all', label: 'Todos' }, ...Object.entries(categories).map(([id, area]) => ({
        id, label: `${area.emoji} ${area.label}`,
      }))]} />
  );

  const taskListActions = (
    <>
      <Button shape="pill"
        type="button"
        variant={taskSelectionMode ? 'secondary' : 'outline'}
        size="sm"
        className="h-10 rounded-full px-3.5 transition-transform active:scale-[0.96] motion-reduce:transition-none"
        onClick={() => {
          setTaskSelectionMode((v) => !v);
          setSelectedTaskIds(new Set());
        }}
      >
        {taskSelectionMode ? 'Pronto' : 'Selecionar'}
      </Button>
      <Button shape="pill"
        type="button"
        variant="outline"
        size="sm"
        className="h-10 gap-1 rounded-full px-3 transition-transform active:scale-[0.96] motion-reduce:transition-none sm:px-3.5"
        disabled={archivableTasks.length === 0 || bulkArchiveTasks.isPending}
        onClick={openBulkArchive}
        aria-label="Arquivar"
      >
        <Archive className="h-4 w-4" aria-hidden />
        <span className="hidden sm:inline">Arquivar</span>
      </Button>
    </>
  );

  // No destino curto, planejamento e filtros abrem sozinhos quando já estão em uso.
  const areaFiltered = categoryFilter !== 'all';
  const taskOptionsVisible = optionsOpen || lens !== 'list' || Boolean(selectedDay) || taskSelectionMode || areaFiltered;
  const habitOptionsVisible = optionsOpen || areaFiltered;
  const optionsToggle = (label, visible) => (
    <Button shape="pill"
      type="button"
      variant={visible ? 'secondary' : 'outline'}
      size="sm"
      className="h-10 gap-1.5 rounded-full px-3.5"
      aria-expanded={visible}
      onClick={() => setOptionsOpen((v) => !v)}
    >
      <SlidersHorizontal className="h-4 w-4" aria-hidden />
      {/* Abaixo de 380px fica só o ícone (o nome segue para leitor de tela): as ações cabem ao lado do título. */}
      <span className="max-[379px]:sr-only">{label}</span>
    </Button>
  );

  return (
    <div className={cn('praxis-page', destination && 'praxis-page--tight')}>
      {(
        <PageHero
        kicker="Rotina"
        kickerIcon={ListTodo}
        title={destination === 'habits' ? 'Hábitos' : destination === 'tasks' ? 'Tarefas' : 'Hábitos e tarefas'}
        action={(
          <div className="flex flex-wrap gap-2">
            {destination === 'habits' && optionsToggle('Área', habitOptionsVisible)}
            {destination === 'tasks' && optionsToggle('Planejar', taskOptionsVisible)}
            {destination !== 'habits' && <Button shape="pill" onClick={() => handleOpenCreateTask(null)} className="praxis-touch-target h-11 rounded-full px-4">
              <Plus className="mr-1.5 h-4 w-4" /> Tarefa
            </Button>}
            {destination !== 'tasks' && <Button shape="pill"
              onClick={() => { setEditingHabit(null); setShowHabitForm(true); }}
              className="praxis-touch-target h-11 rounded-full px-4"
              variant="outline"
              aria-label="Novo hábito"
            >
              <Plus className="mr-1.5 h-4 w-4" aria-hidden /> Hábito
            </Button>}
          </div>
        )}
      >
        {/* Na tela conjunta do celular o painel do dia já mostra esse progresso: o hero some abaixo de sm para o primeiro check subir. */}
        {isReadable(tasksRead) && isReadable(habitsRead) && <StatGrid className={cn('grid-cols-1 sm:grid-cols-4', !destination && 'hidden sm:grid')}>
          <StatTile emphasis="hero" label="Progresso de hoje" value={dayTotal ? `${dayDone} de ${dayTotal}` : 'Sem previsão'} period={`${today.slice(8, 10)}/${today.slice(5, 7)} · hábitos e tarefas`} />
          <StatTile label="Hábitos" value={activeHabitsDueToday.length ? `${completedHabits}/${activeHabitsDueToday.length}` : 'Sem previsão'} className="hidden sm:block" />
          <StatTile label="Tarefas" value={dayTasks.length ? `${dayTasks.filter(isTaskDone).length}/${dayTasks.length}` : 'Sem previsão'} className="hidden sm:block" />
        </StatGrid>}
      </PageHero>
      )}

      {!destination && lens !== 'board' && lens !== 'week' && (
        <section className="praxis-panel rounded-2xl p-3 sm:p-4 space-y-3">
          <div className="flex items-center gap-2">
            <PillTabs label="Tipo de item" value={habitMonthMode ? 'month' : view} onChange={handleViewChange}
              items={[
                { id: 'all', label: 'Todos' },
                { id: 'tasks', label: isReadable(tasksRead) ? `Tarefas (${filteredTasks.length})` : 'Tarefas' },
                { id: 'habits', label: isReadable(habitsRead) ? `Hábitos (${habits.length})` : 'Hábitos' },
                { id: 'month', label: 'Mês' },
              ]}
            />
            {optionsToggle('Área', habitOptionsVisible)}
          </div>

          {habitOptionsVisible ? areaChips : null}
        </section>
      )}

      {destination === 'habits' && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <PillTabs
            label="Visão de hábitos"
            className="w-fit"
            value={habitMonthMode ? 'month' : 'list'}
            onChange={(next) => handleHabitMonthMode(next === 'month')}
            items={[
              { id: 'list', label: 'Hoje' },
              { id: 'month', label: 'Mês' },
            ]}
          />
        </div>
      )}

      {habitMonthMode && (destination === 'habits' || !destination) ? (
        <HabitMonthGrid
          habits={filteredHabits}
          today={today}
          onCreateHabit={() => { setEditingHabit(null); setShowHabitForm(true); }}
        />
      ) : lens === 'board' ? (
        <section className="min-w-0 space-y-3 pt-1">
          {!destination && <DestinationHeader title="Tarefas" count={isReadable(tasksRead) ? boardTasksCount : null} icon={ListTodo}>
            <Button shape="pill" onClick={() => handleOpenCreateTask(null)} className="rounded-full">
              <Plus className="size-4" aria-hidden /> Tarefa
            </Button>
          </DestinationHeader>}
          <TaskLensSwitch value={lens} onChange={handleLensChange} className="w-fit" />

          <QuickTaskInput
            onAdd={handleQuickAddTask}
            isPending={createTask.isPending}
          />

          {tasksRead.status === 'error' ? <SectionLoadError what="as tarefas" read={tasksRead} /> : !isReadable(tasksRead) ? <SectionLoading className="h-48" label="Carregando as tarefas" /> : <TaskBoard
            tasks={tasks}
            today={today}
            onMoveTask={moveTaskOnBoard}
            onCreateInColumn={handleCreateInColumn}
            onToggleComplete={toggleTaskStatus}
            onEditTask={openTask}
            onDeleteTask={(task) => confirmDeleteTask(task)}
            onNotToday={(task) => notTodayTask.mutate(task.id)}
            onOpenCreateTask={(columnId) => {
              if (columnId === 'inbox') handleOpenCreateTask({ date: null, status: 'pending' });
              else if (columnId === 'todo') handleOpenCreateTask({ date: today, status: 'pending' });
              else if (columnId === 'doing') handleOpenCreateTask({ date: today, status: 'in_progress' });
              else if (columnId === 'done') handleOpenCreateTask({ date: today, status: 'completed' });
              else handleOpenCreateTask(null);
            }}
          />}
        </section>
      ) : (
        <div className="space-y-6">
        {weekStripOnTop ? weekStrip : null}
        <div className={cn('grid grid-cols-1 gap-6', view === 'all' && lens === 'list' && 'xl:grid-cols-2 xl:items-start xl:gap-8')}>
        {(view === 'all' || view === 'tasks') && (
          <section data-tour="tarefas-lista" className="min-w-0 space-y-3">
            {destination ? null : lens === 'week' ? (
              <DestinationHeader
                title="Tarefas"
                icon={ListTodo}
                count={isReadable(tasksRead) ? (lens === 'week' ? weekTasksCount : filteredTasks.length) : null}
              >
                {destination ? optionsToggle('Planejar', taskOptionsVisible) : <Button shape="pill" className="rounded-full" onClick={() => handleOpenCreateTask(null)}><Plus aria-hidden /> Tarefa</Button>}
              </DestinationHeader>
            ) : (
              <SectionHeader
                title="Tarefas"
                icon={ListTodo}
                count={lens === 'board' ? boardTasksCount : lens === 'week' ? weekTasksCount : filteredTasks.length}
                action={lens === 'list' ? taskListActions : null}
              />
            )}

            {destination && !taskOptionsVisible ? null : (
            <div className="flex flex-wrap items-center gap-2">
              <TaskLensSwitch value={lens} onChange={handleLensChange} />
              {destination && lens === 'list' ? taskListActions : null}
              {destination ? (
                <Button shape="pill"
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-10 rounded-full px-3.5"
                  onClick={() => handleOpenCreateTask(null)}
                >
                  <Plus className="mr-1 h-4 w-4" aria-hidden /> Com detalhes
                </Button>
              ) : null}
              {lens === 'list' && taskScope === 'overdue' && noiseTasks.length > 0 && (
                <Button shape="pill"
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 rounded-full gap-1.5 border-destructive/30 text-destructive hover:bg-destructive/10"
                  onClick={() => setNoiseDialogOpen(true)}
                >
                  <Eraser className="h-4 w-4" />
                  Limpar atrasadas ({noiseTasks.length})
                </Button>
              )}
            </div>
            )}

            {destination && taskOptionsVisible ? areaChips : null}
            {destination && taskOptionsVisible ? weekStrip : null}

            <QuickTaskInput
              onAdd={handleQuickAddTask}
              isPending={createTask.isPending}
            />

            {destination || weekStripOnTop ? null : weekStrip}

            {lens === 'list' && (
              <Button type="button" shape="pill" variant={groupByDeadline ? 'secondary' : 'outline'}
                aria-pressed={groupByDeadline} onClick={() => setGroupByDeadline(value => !value)}
                className="rounded-full transition-transform active:scale-[0.97] motion-reduce:transition-none">
                Agrupar por prazo
              </Button>
            )}

            {lens === 'list' && (
              <PillTabs label="Período das tarefas" value={listDay ? null : taskScope} onChange={handleTaskScopeChange}
                items={TASK_SCOPE_CHIPS.map(({ id, label }) => {
                  const count = id === 'overdue' ? countOpenOverdue(tasks, today) : id === 'inbox' ? countOpenInbox(tasks) : 0;
                  return { id, label: count ? `${label} (${count})` : label };
                })} />
            )}

            {lens === 'list' && !listDay && overdueInScope > 0 && taskScope !== 'overdue' && (
              <p className="text-xs text-destructive">
                {overdueInScope} atrasada{overdueInScope === 1 ? '' : 's'} neste recorte
              </p>
            )}

            {tasksRead.status === 'error' ? (
              <SectionLoadError what="as tarefas" read={tasksRead} testId="tasks-page-error" />
            ) : tasksRead.status === 'loading' ? (
              <SectionLoading className="h-[180px]" label="Carregando as tarefas" />
            ) : lens === 'week' ? (
              <TaskWeek
                tasks={categoryTasks}
                today={today}
                weekBase={weekBase}
                focusDay={isMobile ? selectedDay : null}
                highlightDay={selectedDay}
                onEditTask={openTask}
                onCreateTaskAt={(initialData) => handleOpenCreateTask(initialData)}
              />
            ) : filteredTasks.length === 0 && listDay ? (
              <PraxisEmptyState
                icon={ListTodo}
                title={'Nada em ' + formatDayLabel(listDay)}
                description="Toque no dia de novo para voltar ao filtro, ou crie algo para esse dia."
                action={
                  <Button shape="pill" onClick={() => handleOpenCreateTask({ date: listDay })} className="rounded-full praxis-touch-target">
                    <Plus className="mr-1.5 h-4 w-4" /> Tarefa nesse dia
                  </Button>
                }
              />
            ) : filteredTasks.length === 0 ? (
              <PraxisEmptyState
                icon={ListTodo}
                title={taskScope === 'inbox' ? 'Caixa vazia' : 'Nenhuma tarefa neste filtro'}
                description={
                  taskScope === 'inbox'
                    ? 'Tarefa sem dia. Entra aqui até você datar.'
                    : taskScope === 'today' && overdueOpenTotal > 0
                    ? `Nada para hoje no calendário. Você tem ${overdueOpenTotal} atrasada${
                        overdueOpenTotal === 1 ? '' : 's'
                      }.`
                    : 'Crie uma tarefa ou mude o filtro acima.'
                }
                action={
                  taskScope === 'inbox' ? (
                    <Button shape="pill" onClick={() => handleOpenCreateTask({ date: null, status: 'pending' })} className="rounded-full">
                      <Plus className="mr-1.5 size-4" aria-hidden /> Adicionar à caixa
                    </Button>
                  ) : (
                    <>
                      {taskScope === 'today' && overdueOpenTotal > 0 && (
                        <Button shape="pill"
                          type="button"
                          variant="outline"
                          className="rounded-full praxis-touch-target"
                          onClick={() => handleTaskScopeChange('overdue')}
                        >
                          Ver atrasadas ({overdueOpenTotal})
                        </Button>
                      )}
                      <Button shape="pill" onClick={() => handleOpenCreateTask(null)} className="rounded-full praxis-touch-target">
                        <Plus className="mr-1.5 h-4 w-4" /> Nova tarefa
                      </Button>
                    </>
                  )
                }
              />
            ) : (
              <DragDropContext onDragEnd={handleTaskDragEnd}>
                <Droppable droppableId="task-list">
                  {(dropProvided) => (
                    <div ref={dropProvided.innerRef} {...dropProvided.droppableProps} className="space-y-2">
                      {filteredTasks.map((task, index) => {
                        const title = cleanPriorityPrefix(task.title);
                        const done = isTaskDone(task);
                        const selected = taskSelectionMode && selectedTaskIds.has(task.id);
                        return (
                        <React.Fragment key={task.id}>
                        {groupByDeadline && (index === 0 || deadlineGroup(filteredTasks[index - 1]) !== deadlineGroup(task)) && (
                          <h3 className="pt-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{deadlineGroup(task)}</h3>
                        )}
                        <Draggable key={task.id} draggableId={String(task.id)} index={index} isDragDisabled={taskSelectionMode || reorderTasks.isPending}>
                          {(dragProvided, dragSnapshot) => (
                            <div ref={dragProvided.innerRef} {...dragProvided.draggableProps} style={dragProvided.draggableProps.style} className={cn(dragSnapshot.isDragging && 'relative z-50')}>
                              {/* Mesma linguagem do card do Quadro: régua de prioridade, área, data/hora, checklist */}
                              <div
                                data-done={done ? 'true' : 'false'}
                                data-dragging={dragSnapshot.isDragging && !dragSnapshot.isDropAnimating ? 'true' : 'false'}
                                className={cn(
                                  'praxis-board-card relative flex min-w-0 items-start gap-0.5 rounded-xl py-1.5 pl-1 pr-1.5 sm:gap-1',
                                  selected && 'bg-primary/[0.08]'
                                )}
                              >
                                <TaskPriorityRuler task={task} className="left-[3.25rem]" />
                                {!taskSelectionMode && (
                                  <button type="button" {...dragProvided.dragHandleProps} className="praxis-touch-target flex shrink-0 cursor-grab items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-white/[0.04] hover:text-foreground active:cursor-grabbing" aria-label="Arrastar tarefa" title="Arraste para mudar a ordem de execução">
                                    <GripVertical className="h-4 w-4" />
                                  </button>
                                )}
                                {taskSelectionMode && (
                                  <span className="flex h-11 w-11 shrink-0 items-center justify-center">
                                    {isTaskOpen(task) ? (
                                      <Checkbox
                                        checked={selectedTaskIds.has(task.id)}
                                        onCheckedChange={() => toggleTaskSelected(task.id)}
                                        aria-label={'Selecionar ' + title + ' para arquivar'}
                                      />
                                    ) : null}
                                  </span>
                                )}
                                <button
                                  type="button"
                                  onClick={() => toggleTaskStatus(task)}
                                  disabled={busyTasks.has(task.id)}
                                  aria-busy={busyTasks.has(task.id) || undefined}
                                  className="praxis-touch-target flex shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60"
                                  aria-label={(done ? 'Reabrir ' : 'Concluir ') + title}
                                >
                                  {done ? (
                                    <CheckCircle2 className="h-5 w-5 text-domain-wellness" />
                                  ) : (
                                    <Circle className="h-5 w-5" />
                                  )}
                                </button>

                                <div className="min-w-0 flex-1 cursor-pointer py-2 pr-1" onClick={() => openTask(task)}>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openTask(task);
                                    }}
                                    className={cn(
                                      'block w-full rounded-sm text-left text-[15px] font-medium leading-snug outline-none focus-visible:ring-2 focus-visible:ring-ring [text-wrap:pretty]',
                                      done ? 'text-muted-foreground line-through decoration-muted-foreground/50' : isTaskMissed(task) ? 'text-stone-300/80' : 'text-stone-100'
                                    )}
                                  >
                                    <span className="break-words">{title}</span>
                                    <span className="sr-only">
                                      {', prioridade ' + PRIORITY_CONFIG[taskPriorityKey(task)].label.toLowerCase() + '. Abrir detalhes'}
                                    </span>
                                  </button>
                                  <TaskCardMeta task={task} today={today} className="mt-2">
                                    {isTaskOverdue(task, today) ? (
                                      <span className="font-medium text-destructive" aria-hidden>Atrasada</span>
                                    ) : null}
                                    {task.status === 'in_progress' ? (
                                      <span className="font-medium text-primary">Andamento</span>
                                    ) : null}
                                    {isInboxTask(task) ? <span>Caixa</span> : null}
                                    {task.day_outcome === 'not_today'
                                      && task.day_outcome_date === addDaysToDateKey(today, -1) ? (
                                      <span className="text-warning-foreground">Empurrada de ontem</span>
                                    ) : null}
                                    {isTaskMissed(task) ? (
                                      <span className="text-muted-foreground">Não rolou</span>
                                    ) : null}
                                    <TaskRecurrenceBadge task={task} allTasks={tasks} className="shrink-0" />
                                  </TaskCardMeta>
                                  {!task.date && task.recurrence && task.recurrence !== 'none' && (
                                    <p className="mt-1.5 text-xs text-warning-foreground">Defina uma data para a recorrência funcionar.</p>
                                  )}
                                </div>

                                <div className="flex h-11 shrink-0 items-center">
                                  <TaskRowMenu
                                    label={title}
                                    busy={reorderTasks.isPending || notTodayTask.isPending}
                                    disableUp={index === 0}
                                    disableDown={index === filteredTasks.length - 1}
                                    onMoveUp={() => moveTask(task.id, -1)}
                                    onMoveDown={() => moveTask(task.id, 1)}
                                    onEdit={() => openTask(task)}
                                    onDelete={() => confirmDeleteTask(task)}
                                    showNotToday={
                                      isTaskOpen(task)
                                      && task.category !== 'ideias'
                                      && (!task.date || task.date <= today)
                                    }
                                    onNotToday={() => notTodayTask.mutate(task.id)}
                                  />
                                </div>
                              </div>
                            </div>
                          )}
                        </Draggable>
                        </React.Fragment>
                        );
                      })}
                      {dropProvided.placeholder}
                    </div>
                  )}
                </Droppable>
              </DragDropContext>
            )}
          </section>
        )}

        {(view === 'all' || view === 'habits') && lens === 'list' && (
          <section data-tour="habitos-lista" className="min-w-0 space-y-3">
            {destination ? (habitOptionsVisible ? areaChips : null) : (
              // Na aba Hábitos da tela conjunta, no celular, o título repete a aba, a contagem repete o painel
              // do dia e o botão repete o Hábito do topo: some abaixo de sm para o primeiro check subir.
              <div className={cn(view === 'habits' && 'hidden sm:block')}>
              <SectionHeader
                title="Hábitos"
                icon={Flame}
                count={(
                  <>
                    <span className="sr-only">Feitos hoje: </span>
                    {completedHabits}/{activeHabitsDueToday.length}
                  </>
                )}
                action={filteredHabits.length > 0 ? (
                  <Button shape="pill"
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => { setEditingHabit(null); setShowHabitForm(true); }}
                    className="h-10 rounded-full px-3.5 transition-transform active:scale-[0.96] motion-reduce:transition-none"
                  >
                    <Plus className="mr-1 h-4 w-4" aria-hidden /> Novo hábito
                  </Button>
                ) : null}
              />
              </div>
            )}

            {activeHabitsDueToday.length > 0 && (
              <div className="praxis-panel space-y-1.5 rounded-xl px-4 py-3">
                <div className="flex justify-between gap-3 text-xs text-muted-foreground">
                  <span>Hábitos de hoje</span>
                  <span className="tabular-nums">
                    {completedHabits} feitos
                    {skippedHabitsToday > 0 ? ` · ${skippedHabitsToday} não rolou` : ''}
                    {habitDayCounts.open > 0 ? ` · ${habitDayCounts.open} abertos` : ''}
                    {' · '}{habitsDayPct}%
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-secondary rail-inset">
                  <div
                    className="h-full w-full origin-left rounded-full transition-transform duration-200 ease-out motion-reduce:transition-none"
                    style={{
                      transform: `scaleX(${habitsDayPct / 100})`,
                      background: 'linear-gradient(90deg, hsl(var(--domain-wellness)), hsl(var(--domain-ember)))',
                    }}
                  />
                </div>
              </div>
            )}

            {habitsRead.status === 'error' ? (
              <SectionLoadError what="os hábitos" read={habitsRead} testId="habits-page-error" />
            ) : habitsRead.status === 'loading' ? (
              <SectionLoading className="h-[180px]" label="Carregando os hábitos" />
            ) : filteredHabits.length === 0 ? (
              <PraxisEmptyState
                icon={Flame}
                title={habits.length ? 'Nenhum hábito nesta área' : 'Nenhum hábito ainda'}
                description={habits.length ? 'Consulte os hábitos das outras áreas.' : 'Crie um hábito ou organize seus hábitos em uma rotina.'}
                actionLabel="Ver todas as áreas"
                onAction={() => setCategoryFilter('all')}
                action={!habits.length && (
                  <Button shape="pill"
                    onClick={() => { setEditingHabit(null); setShowHabitForm(true); }}
                    className="rounded-full praxis-touch-target"
                  >
                    <Plus className="mr-1.5 h-4 w-4" /> Novo hábito
                  </Button>
                )}
              />
            ) : (
              <div className="space-y-3">
                <CompoundHabitsWidget
                  collapsible
                  compounds={openingCompounds}
                  today={today}
                  status="active"
                  variant="list"
                  onEditCompound={(compound) => {
                    setShowHabitForm(false);
                    setEditingHabit(compound);
                  }}
                />
                {orderedFlatHabits.map((habit, index) => {
                  const isSince = habit.tracking_mode === 'since';
                  if (isSince) {
                    return (
                      <SinceHabitCard
                        key={habit.id}
                        habit={habit}
                        trailing={(
                          <HabitRowMenu
                            label={cleanPriorityPrefix(habit.title)}
                            busy={reorderHabits.isPending}
                            disableUp
                            disableDown
                            onMoveUp={() => moveHabit(habit.id, -1)}
                            onMoveDown={() => moveHabit(habit.id, 1)}
                            onEdit={() => {
                              setShowHabitForm(false);
                              setEditingHabit(habit);
                            }}
                            onDelete={() => confirmDeleteHabit(habit)}
                          />
                        )}
                      />
                    );
                  }
                  const outcome = habitDayOutcome(habit.id);
                  const todayLog = todayLogForHabit(habitLogs, habit.id, today);
                  const title = cleanPriorityPrefix(habit.title);
                  const canCheckIn = habit.status === 'active' && isHabitDueOnDate(habit, today);
                  return (
                    <HabitRowCard
                      key={habit.id}
                      habit={habit}
                      today={today}
                      todayLog={todayLog}
                      outcome={outcome}
                      rowRef={el => { if (el) habitRowRefs.current.set(habit.id, el); else habitRowRefs.current.delete(habit.id); }}
                      toggleBusy={toggleHabit.isPending}
                      skipBusy={skipHabit.isPending}
                      saving={savingHabitId === habit.id}
                      onToggle={(evt) => handleToggleHabit(habit, outcome === 'done', evt)}
                      onUndo={() => toggleHabit.mutate({ habitId: habit.id, isDone: true })}
                      onQuickIncrement={(evt) => handleQuickIncrement(habit, evt)}
                      onSkip={() => skipHabit.mutate({ habitId: habit.id })}
                      onNomear={() => setSkipSheetHabit(habit)}
                      onAdjustQuantity={() => setQuantSheetHabit(habit)}
                      menu={(
                        <HabitRowMenu
                          label={title}
                          busy={reorderHabits.isPending || skipHabit.isPending || savingHabitId === habit.id}
                          canCheckIn={canCheckIn}
                          dayOutcome={outcome}
                          disableUp={index === 0}
                          disableDown={index === checkHabits.length - 1}
                          onMoveUp={() => moveHabit(habit.id, -1)}
                          onMoveDown={() => moveHabit(habit.id, 1)}
                          onEdit={() => { setShowHabitForm(false); setEditingHabit(habit); }}
                          onDelete={() => confirmDeleteHabit(habit)}
                          onNaoRolou={() => skipHabit.mutate({ habitId: habit.id })}
                          onNomear={() => setSkipSheetHabit(habit)}
                          onUndoDayOutcome={() => toggleHabit.mutate({ habitId: habit.id, isDone: true })}
                          onAdjustQuantity={isQuantitativeHabit(habit) ? () => setQuantSheetHabit(habit) : undefined}
                          hasValue={todayLog?.value != null && Number(todayLog.value) > 0}
                        />
                      )}
                    />
                  );
                })}
                <CompoundHabitsWidget
                  collapsible
                  compounds={closingCompounds}
                  today={today}
                  status="active"
                  variant="list"
                  onEditCompound={(compound) => {
                    setShowHabitForm(false);
                    setEditingHabit(compound);
                  }}
                />
              </div>
            )}
            {destination === 'habits' ? (
              <Link
                to="/historico"
                className="praxis-touch-target inline-flex h-11 items-center gap-2 rounded-full px-3 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/70"
              >
                <BarChart3 className="h-4 w-4" aria-hidden /> Ver histórico de hábitos
              </Link>
            ) : null}
          </section>
        )}
      </div>
      </div>
      )}

      <Dialog
        open={showTaskForm}
        onOpenChange={(open) => {
          setShowTaskForm(open);
          if (!open) setCreateTaskInitial(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Nova Tarefa</DialogTitle></DialogHeader>
          <TaskForm
            key={createTaskInitial ? (createTaskInitial.date || '') + '_' + (createTaskInitial.time || '') : 'new-task'}
            initial={createTaskInitial || {}}
            onSubmit={(data) => createTask.mutate(data)}
            onCancel={() => {
              setShowTaskForm(false);
              setCreateTaskInitial(null);
            }}
          />
        </DialogContent>
      </Dialog>

      <TaskDetailPanel
        task={panelTask}
        open={Boolean(openTaskId && panelTask)}
        onOpenChange={(open) => {
          if (!open) closeTask();
        }}
        today={today}
        onDelete={(task) => confirmDeleteTask(task)}
        onNotToday={(task) => notTodayTask.mutate(task.id)}
        onMoveToColumn={handleMoveTaskToColumn}
      />

      <Dialog open={showHabitForm} onOpenChange={setShowHabitForm}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader><DialogTitle>Novo hábito</DialogTitle></DialogHeader>
          <HabitForm
            key="habit-create"
            onSubmit={(data) => createHabit.mutate(data)}
            onCancel={() => setShowHabitForm(false)}
          />
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(editingHabit)} onOpenChange={(open) => { if (!open) setEditingHabit(null); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editingHabit?.kind === 'compound' ? 'Editar rotina' : 'Editar hábito'}</DialogTitle>
          </DialogHeader>
          {editingHabit && (
            <HabitForm
              key={editingHabit.id}
              initial={editingHabit}
              onSubmit={(data) => updateHabit.mutate({ id: editingHabit.id, data })}
              onCancel={() => setEditingHabit(null)}
            />
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(taskPendingDelete)}
        onOpenChange={(open) => { if (!open) setTaskPendingDelete(null); }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir tarefa?</AlertDialogTitle>
            <AlertDialogDescription>
              {taskPendingDelete && (
                <>
                  "{cleanPriorityPrefix(taskPendingDelete.title)}"
                  {taskPendingDelete.status === 'pending' || taskPendingDelete.status === 'in_progress'
                    ? ' está aberta e será excluída.'
                    : ' será excluída.'}{' '}
                  Isso não pode ser desfeito.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: 'destructive', shape: 'pill' })}
              onClick={() => {
                if (taskPendingDelete) {
                  if (String(taskPendingDelete.id) === openTaskId) closeTask();
                  deleteTask.mutate(taskPendingDelete.id);
                }
                setTaskPendingDelete(null);
              }}
            >
              Excluir
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={Boolean(habitPendingDelete)}
        onOpenChange={(open) => { if (!open) setHabitPendingDelete(null); }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir hábito?</AlertDialogTitle>
            <AlertDialogDescription>
              {habitPendingDelete && (
                <>
                  "{cleanPriorityPrefix(habitPendingDelete.title)}" será excluído permanentemente, junto com todos
                  os check-ins e o histórico de streak. Isso não pode ser desfeito.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: 'destructive', shape: 'pill' })}
              onClick={() => {
                if (habitPendingDelete) deleteHabit.mutate(habitPendingDelete.id);
                setHabitPendingDelete(null);
              }}
            >
              Excluir
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <TaskBulkArchiveDialog
        open={bulkArchiveOpen}
        onOpenChange={setBulkArchiveOpen}
        tasks={bulkArchivePool}
        busy={bulkArchiveTasks.isPending}
        onConfirm={(ids) => bulkArchiveTasks.mutate(ids)}
      />

      <NoiseCleanupDialog
        open={noiseDialogOpen}
        onOpenChange={setNoiseDialogOpen}
        tasks={noiseTasks}
        busy={bulkCancelTasks.isPending}
        onConfirm={(ids) => bulkCancelTasks.mutate(ids)}
      />

      <SkipHabitSheet
        open={Boolean(skipSheetHabit)}
        onOpenChange={(open) => { if (!open) setSkipSheetHabit(null); }}
        habitTitle={skipSheetHabit ? cleanPriorityPrefix(skipSheetHabit.title) : 'Hábito'}
        outcome={skipSheetHabit ? habitDayOutcome(skipSheetHabit.id) : 'open'}
        initialNote={
          skipSheetHabit
            ? (todayLogForHabit(habitLogs, skipSheetHabit.id, today)?.note || '')
            : ''
        }
        busy={skipHabit.isPending}
        onConfirm={({ skipReason, skipNote }) =>
          skipHabit.mutate({ habitId: skipSheetHabit.id, skipReason, skipNote })
        }
        onUndo={() => {
          if (!skipSheetHabit) return;
          toggleHabit.mutate({ habitId: skipSheetHabit.id, isDone: true });
          setSkipSheetHabit(null);
        }}
        onMarkDone={() => {
          if (!skipSheetHabit) return;
          const h = skipSheetHabit;
          setSkipSheetHabit(null);
          if (isQuantitativeHabit(h)) {
            setQuantSheetHabit(h);
            return;
          }
          toggleHabit.mutate({ habitId: h.id, isDone: false });
        }}
      />

      <QuantLogSheet
        open={Boolean(quantSheetHabit)}
        onOpenChange={(open) => {
          if (!open) setQuantSheetHabit(null);
        }}
        habit={quantSheetHabit}
        currentValue={
          quantSheetHabit
            ? todayLogForHabit(habitLogs, quantSheetHabit.id, today)?.value
            : undefined
        }
        busy={toggleHabit.isPending}
        onConfirm={(value) => {
          if (!quantSheetHabit) return;
          const habitId = quantSheetHabit.id;
          setQuantSheetHabit(null);
          toggleHabit.mutate({ habitId, isDone: false, value });
        }}
      />

    </div>
  );
}
