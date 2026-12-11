import { buildSectionRead, isReadable } from '@/lib/readState';
import { SectionRead } from '@/components/shared/SectionRead';
import PillTabs from '@/components/layout/PillTabs';
import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { praxisApi } from '@/api/praxisClient';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Progress } from '@/components/ui/progress';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Slider } from '@/components/ui/slider';
import { Plus, Target, Trash2, CheckCircle2, Pencil, Wand2, Pin } from 'lucide-react';
import { format } from 'date-fns';
import GoalWizard from '@/components/goals/GoalWizard';
import GoalQuickForm from '@/components/goals/GoalQuickForm';
import { computeGoalProgress, goalProgressDetail } from '@/lib/goalProgress';
import { fortalezaDateKey } from '@/lib/dates';
import {
  GOAL_STARTER_TEMPLATES,
  goalPayloadFromStarter,
} from '@/lib/goalStarterTemplates';
import { PageHero, StatGrid, StatTile, PraxisListSkeleton, PraxisEmptyState } from '@/components/layout/PraxisPage';

const timeframeLabels = { short: 'Curto prazo', medium: 'Médio prazo', long: 'Longo prazo' };
const statusLabels = { active: 'Ativa', paused: 'Pausada', completed: 'Concluída', abandoned: 'Abandonada' };

const boundedPercent = value => Math.max(0, Math.min(100, Number(value) || 0));

function projectedProgress(goal, progress, today) {
  const created = String(goal.created_date || '').slice(0, 10);
  const deadline = String(goal.deadline || '').slice(0, 10);
  const dayNumber = date => /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T12:00:00Z`) : NaN;
  const start = dayNumber(created);
  const current = dayNumber(today);
  const end = dayNumber(deadline);
  if (![start, current, end].every(Number.isFinite) || start >= current || current >= end) return null;
  const elapsed = (current - start) / 86_400_000;
  const duration = (end - start) / 86_400_000;
  return boundedPercent(Math.round(boundedPercent(progress) * duration / elapsed));
}

export default function Goals() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [showQuick, setShowQuick] = useState(false);
  const [showWizard, setShowWizard] = useState(false);
  const [wizardPreset, setWizardPreset] = useState(null);
  const [editingGoal, setEditingGoal] = useState(null);
  const [filter, setFilter] = useState('all');
  const [selectedGoalId, setSelectedGoalId] = useState(null);
  const queryClient = useQueryClient();
  const today = fortalezaDateKey();

  const goalsQuery = useQuery({ queryKey: ['allGoals'], queryFn: () => praxisApi.goals.list() });
  const { data: goals = [] } = goalsQuery;
  const tasksQuery = useQuery({ queryKey: ['goalTasks'], queryFn: () => praxisApi.tasks.list() });
  const { data: tasks = [] } = tasksQuery;
  const habitsQuery = useQuery({ queryKey: ['goalHabits'], queryFn: () => praxisApi.habits.list() });
  const { data: habits = [] } = habitsQuery;
  const habitLogsQuery = useQuery({
    queryKey: ['goalHabitLogs', today],
    queryFn: () => praxisApi.habitLogs.list({ from: addDays(today, -6), to: today }),
  });
  const { data: habitLogs = [] } = habitLogsQuery;

  const read = buildSectionRead(goals.length ? [goalsQuery, tasksQuery, habitsQuery, habitLogsQuery] : [goalsQuery]);

  const invalidateGoals = () => {
    queryClient.invalidateQueries({ queryKey: ['allGoals'] });
    queryClient.invalidateQueries({ queryKey: ['goalTasks'] });
    queryClient.invalidateQueries({ queryKey: ['goalHabits'] });
  };

  const createGoal = useMutation({
    mutationFn: (data) => praxisApi.goals.create(data),
    onSuccess: (_data, variables) => {
      invalidateGoals();
      setShowWizard(false);
      setShowQuick(false);
      setWizardPreset(null);
      toast.success(variables?.initial_link ? 'Meta e vínculo criados' : 'Meta salva');
    },
    onError: (err) => {
      toast.error('Não deu pra salvar a meta', {
        description: err?.message || 'Tente de novo.',
      });
    },
  });

  const updateGoal = useMutation({
    mutationFn: ({ id, data }) => praxisApi.goals.update(id, data),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['allGoals'] });
      if (variables?.data?.title != null || variables?.data?.timeframe != null) {
        setEditingGoal(null);
        toast.success('Meta atualizada');
      }
    },
    onError: (err) => {
      toast.error('Não deu pra atualizar a meta', {
        description: err?.message || 'Tente de novo.',
      });
    },
  });

  const deleteGoal = useMutation({
    mutationFn: (id) => praxisApi.goals.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['allGoals'] });
      toast.success('Meta excluída');
    },
    onError: (err) => {
      toast.error('Não deu pra excluir', {
        description: err?.message || 'Tente de novo.',
      });
    },
  });

  const filtered = goals.filter((g) => filter === 'all' || g.timeframe === filter);
  const activeGoals = goals.filter((g) => g.status === 'active');
  const featuredGoal = filtered.find(goal => goal.id === selectedGoalId)
    || filtered.find(goal => goal.status === 'active') || filtered[0];
  const featuredProgress = featuredGoal
    ? boundedPercent(computeGoalProgress(featuredGoal, tasks, habits, habitLogs)) : null;
  const projection = featuredGoal ? projectedProgress(featuredGoal, featuredProgress, today) : null;

  useEffect(() => {
    const starter = searchParams.get('starter');
    const payload = starter ? goalPayloadFromStarter(starter) : null;
    if (!payload) return;
    setWizardPreset(payload);
    setShowWizard(true);
    const next = new URLSearchParams(searchParams);
    next.delete('starter');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const openQuick = () => {
    setEditingGoal(null);
    setShowQuick(true);
  };

  const openEdit = (goal) => {
    setEditingGoal(goal);
    setShowQuick(false);
  };

  return (
    <div className="praxis-page">
      <PageHero
        kicker="Planejamento"
        kickerIcon={Target}
        title="Metas pessoais"
        action={(
          <>
            <Button
              shape="pill"
              onClick={openQuick}
              className="px-4"
            >
              <Plus className="h-4 w-4" aria-hidden />
              <span>Escrever meta</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              shape="pill"
              onClick={() => { setWizardPreset(null); setShowWizard(true); }}
              className="px-4"
            >
              <Wand2 className="h-4 w-4" aria-hidden />
              <span>Criar meta guiada</span>
            </Button>
          </>
        )}
      >
        {isReadable(read) && featuredGoal && <StatGrid className="grid-cols-1 sm:grid-cols-4">
          <StatTile emphasis="hero" tone="gold" label={featuredGoal.title} value={`${featuredProgress}%`}
            period={featuredGoal.deadline ? `Até ${format(new Date(`${featuredGoal.deadline}T12:00:00`), 'dd/MM/yyyy')}` : 'Sem prazo definido'} />
          <div data-testid="goal-projection" className="praxis-stat-tile">
            <p className="praxis-stat-label">Projeção no prazo</p>
            <p className="praxis-stat-value text-info-foreground tabular-nums">{projection == null ? 'Sem projeção' : `${projection}%`}</p>
            <p className="text-xs text-muted-foreground">Ritmo desde a criação</p>
          </div>
          <StatTile label="Metas ativas" value={String(activeGoals.length)} tone="success" valueClassName="tabular-nums" className="hidden sm:block" />
        </StatGrid>}
      </PageHero>

      <PillTabs label="Prazo das metas" className="w-fit" value={filter} onChange={setFilter}
        items={['all', 'short', 'medium', 'long'].map(id => ({ id, label: id === 'all' ? 'Todas' : timeframeLabels[id] }))} />

      <SectionRead read={read} what="as metas" loading={<PraxisListSkeleton rows={3} />}>
        {filtered.length === 0 ? (
          <div className="mx-auto w-full max-w-xl">
            <PraxisEmptyState
              icon={Target}
              title={goals.length === 0 ? 'Nenhuma meta ainda' : 'Nenhuma meta neste prazo'}
              description={
                goals.length === 0
                  ? 'Comece com um título e um prazo. Depois você pode ligar tarefas e hábitos.'
                  : 'Você pode consultar as metas dos outros prazos.'
              }
              actionLabel="Ver todas as metas"
              onAction={() => setFilter('all')}
              action={!goals.length && (
                <>
                  <Button onClick={openQuick} className="min-h-11 rounded-full">
                    <Plus className="mr-1.5 h-4 w-4" /> Escrever meta
                  </Button>
                  {GOAL_STARTER_TEMPLATES.map((t) => (
                    <Button
                      key={t.id}
                      variant="outline"
                      className="min-h-11 rounded-full"
                      onClick={() => {
                        setWizardPreset(goalPayloadFromStarter(t.id));
                        setShowWizard(true);
                      }}
                    >
                      {t.emoji} {t.label}
                    </Button>
                  ))}
                  <Button
                    variant="outline"
                    onClick={() => { setWizardPreset(null); setShowWizard(true); }}
                    className="min-h-11 rounded-full"
                  >
                    <Wand2 className="mr-1.5 h-4 w-4" /> Meta guiada
                  </Button>
                </>
              )}
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {filtered.map((goal) => {
              const detail = goalProgressDetail(goal, tasks, habits, habitLogs);
              const progress = boundedPercent(detail.percent);
              const selected = goal.id === featuredGoal?.id;
              return (
                <Card key={goal.id} className={selected ? 'praxis-panel border-primary/40' : 'praxis-panel'}>
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <CardTitle className="text-base leading-snug">{goal.title}</CardTitle>
                        {goal.description ? (
                          <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{goal.description}</p>
                        ) : null}
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          <StatusBadge tone="info" className="text-[10px]">{timeframeLabels[goal.timeframe]}</StatusBadge>
                          <StatusBadge
                            tone={goal.status === 'completed' ? 'success' : goal.status === 'paused' ? 'warning' : goal.status === 'active' ? 'gold' : 'neutral'}
                            className="text-[10px]"
                          >
                            {statusLabels[goal.status]}
                          </StatusBadge>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          className="flex h-10 w-10 items-center justify-center rounded-full text-muted-foreground hover:bg-white/[0.05] hover:text-foreground"
                          aria-label="Editar meta"
                          onClick={() => openEdit(goal)}
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        {goal.status === 'active' && (
                          <button
                            type="button"
                            className="flex h-10 w-10 items-center justify-center rounded-full text-muted-foreground hover:bg-success/12 hover:text-success-foreground"
                            aria-label="Concluir meta"
                            onClick={() => updateGoal.mutate({ id: goal.id, data: { status: 'completed' } })}
                          >
                            <CheckCircle2 className="h-4 w-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          className="flex h-10 w-10 items-center justify-center rounded-full text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                          aria-label="Excluir meta"
                          onClick={() => deleteGoal.mutate(goal.id)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {goal.deadline && (
                      <p className="text-xs text-muted-foreground">
                        Prazo: {format(new Date(`${goal.deadline}T12:00:00`), 'dd/MM/yyyy')}
                      </p>
                    )}
                    <div>
                      <div className="mb-2 flex flex-col items-start gap-1">
                        <span className="praxis-stat-label">
                          {detail.tasksLabel || detail.habitsLabel ? 'Progresso (vínculos)' : 'Progresso manual'}
                        </span>
                        <span className="praxis-stat-value text-primary">{progress}%</span>
                      </div>
                      <Progress value={progress} className="h-2" />
                      {(detail.tasksLabel || detail.habitsLabel) && (
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          {[detail.tasksLabel, detail.habitsLabel].filter(Boolean).join(' · ')}
                        </p>
                      )}
                    </div>
                    <div>
                      <p className="mb-2 text-xs text-muted-foreground">Ajuste manual (opcional)</p>
                      <Slider
                        value={[boundedPercent(goal.manual_progress)]}
                        min={0}
                        max={100}
                        step={5}
                        onValueChange={([v]) => updateGoal.mutate({ id: goal.id, data: { manual_progress: v } })}
                      />
                    </div>
                    <Button type="button" variant={selected ? 'secondary' : 'outline'}
                      aria-label={`Destacar ${goal.title}`} aria-pressed={selected}
                      onClick={() => setSelectedGoalId(goal.id)}
                      className="min-h-11 w-full rounded-full transition-transform active:scale-[0.97] motion-reduce:transition-none">
                      <Pin className="mr-1.5 h-4 w-4" aria-hidden /> {selected ? 'Meta em foco' : 'Destacar meta'}
                    </Button>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </SectionRead>
      {/* Cadastro rápido */}
      <Dialog open={showQuick} onOpenChange={(v) => { setShowQuick(v); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto border-border bg-card sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Escrever meta</DialogTitle>
          </DialogHeader>
          <GoalQuickForm
            busy={createGoal.isPending}
            submitLabel="Salvar meta"
            onCancel={() => setShowQuick(false)}
            onSubmit={(payload) => createGoal.mutate(payload)}
          />
        </DialogContent>
      </Dialog>

      {/* Editar meta existente */}
      <Dialog open={Boolean(editingGoal)} onOpenChange={(v) => { if (!v) setEditingGoal(null); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto border-border bg-card sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Editar meta</DialogTitle>
          </DialogHeader>
          {editingGoal ? (
            <GoalQuickForm
              key={editingGoal.id}
              initial={editingGoal}
              busy={updateGoal.isPending}
              submitLabel="Salvar alterações"
              onCancel={() => setEditingGoal(null)}
              onSubmit={(payload) => updateGoal.mutate({ id: editingGoal.id, data: payload })}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Wizard guiado (preservado) */}
      <Dialog open={showWizard} onOpenChange={(v) => { setShowWizard(v); if (!v) setWizardPreset(null); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto border-border bg-card sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Nova meta guiada</DialogTitle>
          </DialogHeader>
          <GoalWizard
            busy={createGoal.isPending}
            preset={wizardPreset}
            onCancel={() => { setShowWizard(false); setWizardPreset(null); }}
            onSubmit={(payload) => createGoal.mutate(payload)}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}

function addDays(ymd, n) {
  const d = new Date(`${ymd}T12:00:00`);
  d.setDate(d.getDate() + n);
  return d.toISOString().split('T')[0];
}
