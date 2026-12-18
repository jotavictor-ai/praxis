import { useDuplicateChoice } from '@/components/shared/DuplicateChoice';
import { SectionRead } from '@/components/shared/SectionRead';
import { buildSectionRead, isReadable } from '@/lib/readState';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { praxisApi } from '@/api/praxisClient';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ChevronLeft, ChevronRight, Save, Trash2, BarChart3, Wand2, ListChecks, History, CheckCircle2, Flame, Timer, ChevronDown, Lightbulb, Mountain, Target, ThumbsUp } from 'lucide-react';
import { format, addDays } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { toast } from 'sonner';
import { pickWeeklyTaskTitles, taskDatesForNextWeek } from '@/lib/weeklyReviewTasks';
import { PageHero, PraxisEmptyState, StatGrid, StatTile } from '@/components/layout/PraxisPage';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Skeleton } from '@/components/ui/skeleton';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { tweenFast } from '@/lib/motion';
import { cn } from '@/lib/utils';
import FocusWeeklyGoal from '@/components/focus/FocusWeeklyGoal';
import { fortalezaAddDays, fortalezaDateKey } from '@/lib/dates';
import { reviewRange } from '@/lib/apiShared/week';
import { useSearchParams } from 'react-router-dom';
import PillTabs from '@/components/layout/PillTabs';
import ReviewBlocks from '@/components/review/ReviewBlocks';
import { useAuth } from '@/lib/AuthContext';
import { categoryLabelFor } from '@/lib/categories';
import { usesNeutralLabels } from '@/lib/demoUser';
import { isPlanRequiredError } from '@/lib/planAccess';

const SCORE_OPTIONS = ['Difícil', 'Abaixo', 'Mediano', 'Bom', 'Excelente'].map((label, index) => ({ label, value: index + 1 }));
const PERIODS = [{ id: 'week', label: 'Semana' }, { id: 'month', label: 'Mês' }];
const tabId = (id) => 'revisao-' + id;
const insightText = (text) => text?.replaceAll(' — ', ', ');

const empty = {
  highlights: '',
  blockers: '',
  learnings: '',
  next_week_focus: '',
  overall_score: 3,
};

const FORM_KEYS = Object.keys(empty);
const TEXT_KEYS = ['highlights', 'blockers', 'learnings', 'next_week_focus'];

const PRESS = 'transition-[transform,background-color,border-color,color] duration-150 ease-out active:scale-[0.97] motion-reduce:transform-none';

const AREA_LABELS = {
  rca: 'RCA / trabalho',
  faculdade: 'Faculdade',
  saude: 'Saúde / treino',
  gofluxo: 'GoFluxo',
  animalia: 'Animália',
  projetos: 'Projetos',
  'vida-pratica': 'Vida prática',
};

// Área da revisão para a categoria de tarefa equivalente: em demo ou conta não legada, o rótulo neutro vem de categoryLabelFor.
const AREA_CATEGORY = {
  rca: 'farmacia',
  faculdade: 'estudo',
  saude: 'treino',
  gofluxo: 'gofluxo',
  animalia: 'gofluxo',
  'vida-pratica': 'pessoal',
};

function areaLabel(area, user) {
  if (usesNeutralLabels(user)) {
    if (AREA_CATEGORY[area]) return categoryLabelFor(AREA_CATEGORY[area], user);
  }
  return AREA_LABELS[area] || area;
}

function formatDateShort(ymd) {
  try {
    return format(new Date(`${ymd}T12:00:00`), 'dd MMM', { locale: ptBR });
  } catch {
    return ymd;
  }
}

export default function WeeklyReview() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const saveWithChoice = useDuplicateChoice();
  const today = fortalezaDateKey();
  const [params, setParams] = useSearchParams();
  const period = params.get('aba') === 'mes' ? 'month' : 'week';
  const isWeek = period === 'week';
  const [weekStart, setWeekStart] = useState(() => reviewRange('week', today).start);
  const [monthStart, setMonthStart] = useState(() => reviewRange('month', today).start);
  const weekDate = new Date(weekStart + 'T12:00:00');
  const weekEnd = fortalezaAddDays(weekStart, 6);
  const selected = reviewRange(period, isWeek ? weekStart : monthStart);
  const latest = reviewRange(period, today).start;
  const taskSummaryQuery = useQuery({
    queryKey: ['reviewSummary', period, selected.start, 'tasks'],
    queryFn: () => praxisApi.review.summary(period, selected.start, 'tasks'),
  });

  function changePeriod(value) {
    const next = new URLSearchParams(params);
    if (value === 'month') next.set('aba', 'mes');
    else next.delete('aba');
    setParams(next, { replace: true, preventScrollReset: true });
  }

  function goTo(date) {
    const start = reviewRange(period, date).start;
    if (start <= latest) (isWeek ? setWeekStart : setMonthStart)(start);
  }

  const currentQuery = useQuery({
    queryKey: ['weeklyReviewCurrent', weekStart],
    enabled: isWeek,
    queryFn: () => praxisApi.weeklyReviews.current(weekStart),
  });

  const { data: current } = currentQuery;
  const currentRead = buildSectionRead([currentQuery]);
  const canReadReflection = isReadable(currentRead);

  const autoQuery = useQuery({
    queryKey: ['weeklyInsights', weekStart],
    enabled: isWeek,
    queryFn: () => praxisApi.insights.weekly(weekStart),
  });
  const { data: auto } = autoQuery;
  const autoRead = buildSectionRead([autoQuery]);

  const { data: me } = useQuery({ queryKey: ['me'], queryFn: () => praxisApi.user.getSettings(), enabled: isWeek });

  const historyQuery = useQuery({
    queryKey: ['weeklyReviewHistory'],
    enabled: isWeek,
    queryFn: () => praxisApi.weeklyReviews.list(8),
  });
  const { data: history = [] } = historyQuery;
  const historyRead = buildSectionRead([historyQuery]);

  const [form, setForm] = useState(empty);
  const [reflectionOpen, setReflectionOpen] = useState(false);
  const reduceMotion = useReducedMotion();
  // Texto digitado e não salvo não pode ser sobrescrito por refetch (foco na janela, etc.).
  const dirtyRef = useRef(false);

  const savedForm = useMemo(() => (current?.review
    ? {
        highlights: current.review.highlights || '',
        blockers: current.review.blockers || '',
        learnings: current.review.learnings || '',
        next_week_focus: current.review.next_week_focus || '',
        overall_score: current.review.overall_score || 3,
      }
    : empty), [current]);

  useEffect(() => {
    dirtyRef.current = false;
  }, [weekStart]);

  useEffect(() => {
    if (dirtyRef.current) return;
    setForm(savedForm);
  }, [savedForm, weekStart]);

  const updateForm = (patch) => {
    dirtyRef.current = true;
    setForm((f) => ({ ...f, ...patch }));
  };

  const hasUnsaved = FORM_KEYS.some((key) => form[key] !== savedForm[key]);
  const filledCount = TEXT_KEYS.filter((key) => String(form[key] || '').trim()).length;

  const saveMutation = useMutation({
    mutationFn: () => praxisApi.weeklyReviews.save({ ...form, week_start: weekStart }),
    onSuccess: () => {
      dirtyRef.current = false;
      toast.success('Revisão salva');
      queryClient.invalidateQueries({ queryKey: ['weeklyReviewCurrent'] });
      queryClient.invalidateQueries({ queryKey: ['weeklyReviewHistory'] });
    },
    onError: () => toast.error('Falha ao salvar'),
  });

  const deleteMutation = useMutation({
    mutationFn: (id) => praxisApi.weeklyReviews.delete(id),
    onSuccess: () => {
      toast.success('Revisão removida');
      queryClient.invalidateQueries({ queryKey: ['weeklyReviewCurrent'] });
      queryClient.invalidateQueries({ queryKey: ['weeklyReviewHistory'] });
      dirtyRef.current = false;
      setForm(empty);
    },
  });

  const createWeekTasksMutation = useMutation({
    mutationFn: async () => {
      const suggested = (auto?.suggested_priorities || []).map(insightText);
      const titles = pickWeeklyTaskTitles({
        suggestedPriorities: suggested,
        nextWeekFocus: form.next_week_focus,
      });
      const dates = taskDatesForNextWeek(weekStart);
      const created = [];
      for (let i = 0; i < titles.length; i++) {
        const t = await saveWithChoice(praxisApi.tasks.create, {
          title: titles[i],
          date: dates[i],
          status: 'pending',
          priority: i === 0 ? 'high' : 'medium',
          category: 'pessoal',
          source: 'weekly_review',
        });
        created.push(t);
      }
      return created;
    },
    onSuccess: () => {
      toast.success('Tarefas da próxima semana prontas.');
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['allTasks'] });
    },
    onError: (error) => { if (!error.dismissed) toast.error('Não foi possível criar as tarefas'); },
  });

  const applyDrafts = () => {
    if (!auto?.drafts) return;
    dirtyRef.current = true;
    setReflectionOpen(true);
    setForm((f) => ({
      ...f,
      highlights: f.highlights.trim() ? f.highlights : insightText(auto.drafts.highlights) || f.highlights,
      blockers: f.blockers.trim() ? f.blockers : insightText(auto.drafts.blockers) || f.blockers,
      learnings: f.learnings.trim() ? f.learnings : insightText(auto.drafts.learnings) || f.learnings,
      next_week_focus: f.next_week_focus.trim() ? f.next_week_focus : insightText(auto.drafts.next_week_focus) || f.next_week_focus,
    }));
    toast.success('Rascunho automático aplicado nos campos vazios');
  };

  const openReflection = () => {
    setReflectionOpen(true);
    requestAnimationFrame(() => document.getElementById('review-next-focus')?.focus());
  };

  const range = `${format(weekDate, 'dd MMM', { locale: ptBR })} a ${format(addDays(weekDate, 6), 'dd MMM yyyy', { locale: ptBR })}`;
  const monthName = format(new Date(monthStart + 'T12:00:00'), "MMMM 'de' yyyy", { locale: ptBR });
  const periodLabel = isWeek ? range : monthName.charAt(0).toUpperCase() + monthName.slice(1);

  const v = auto?.victories;
  const sessionUnit = v?.focus_sessions === 1 ? 'sessão' : 'sessões';
  const priorities = (auto?.suggested_priorities || []).map(insightText);
  const taskBlock = taskSummaryQuery.data?.blocks?.tasks?.current;
  const autoPlanBlocked = autoRead.status === 'error' && isPlanRequiredError(autoQuery.error);
  const habitValue = autoPlanBlocked ? 'No Pro' : autoRead.status === 'error' ? 'Indisponível' : v?.habits_target
    ? `${v.habits_done ?? 0}/${v.habits_target}` : 'Sem previsão';
  const focusValue = autoPlanBlocked ? 'No Pro' : autoRead.status === 'error' ? 'Indisponível' : v?.focus_minutes
    ? `${v.focus_minutes} min` : v?.focus_sessions ? `${v.focus_sessions} ${sessionUnit}` : 'Sem sessão';

  return (
    <div className="praxis-page max-w-5xl">
      <PageHero
        title={isWeek ? 'Revisão semanal' : 'Revisão mensal'}
        description="Veja o que avançou, o que travou e defina o foco do próximo período."
        action={(
          <PillTabs
            label="Período da revisão"
            items={PERIODS}
            value={period}
            onChange={changePeriod}
            tabId={tabId}
            panelId="revisao-periodo"
          />
        )}
      >
        <div className="mt-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-border pt-3">
          <p className="text-sm font-medium tabular-nums" aria-live="polite">{periodLabel}</p>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              className="praxis-touch-target rounded-full"
              onClick={() => goTo(fortalezaAddDays(selected.start, -1))}
              aria-label={isWeek ? 'Semana anterior' : 'Mês anterior'}
            >
              <ChevronLeft className="size-4" />
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="praxis-touch-target rounded-full"
              disabled={selected.start >= latest}
              onClick={() => goTo(today)}
            >
              {isWeek ? 'Esta semana' : 'Este mês'}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="praxis-touch-target rounded-full"
              disabled={selected.start >= latest}
              onClick={() => goTo(fortalezaAddDays(selected.end, 1))}
              aria-label={isWeek ? 'Próxima semana' : 'Próximo mês'}
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
        <SectionRead
          read={buildSectionRead([taskSummaryQuery])}
          what="as tarefas do período"
          loading={(
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4" role="status" aria-label="Carregando resumo do período">
              <Skeleton className="col-span-2 h-28 rounded-xl" />
              <Skeleton className="h-28 rounded-xl" /><Skeleton className="h-28 rounded-xl" />
            </div>
          )}
        >
          <StatGrid>
            <StatTile emphasis="hero" tone="gold" className="col-span-2" label="Tarefas concluídas" value={taskBlock?.completed ?? 'Sem registro'} period={`${isWeek ? 'Semana' : 'Mês'} de ${periodLabel}`} />
            {isWeek ? (
              <>
                <div data-testid="review-hero-habits">
                  {autoQuery.isPending ? <Skeleton className="h-full min-h-28 rounded-xl" /> : <StatTile icon={Flame} tone="success" label="Hábitos" value={habitValue} />}
                </div>
                <div data-testid="review-hero-focus">
                  {autoQuery.isPending ? <Skeleton className="h-full min-h-28 rounded-xl" /> : <StatTile icon={Timer} tone="ai" label="Foco" value={focusValue} />}
                </div>
              </>
            ) : (
              <>
                <div data-testid="review-hero-deferred"><StatTile tone="warning" label="Adiadas" value={taskBlock?.deferred ?? 'Sem registro'} /></div>
                <div data-testid="review-hero-overdue"><StatTile tone="danger" label="Ainda atrasadas" value={taskBlock?.overdue ?? 'Sem registro'} /></div>
              </>
            )}
          </StatGrid>
        </SectionRead>
        {isWeek && (
          <Button
            type="button"
            data-testid="review-hero-action"
            onClick={openReflection}
            disabled={!canReadReflection}
            className={cn('mt-4 min-h-11 rounded-full px-5', PRESS)}
          >
            {current?.review ? 'Abrir reflexão' : 'Escrever revisão'}
          </Button>
        )}
      </PageHero>

      <section id="revisao-periodo" role="tabpanel" aria-labelledby={tabId(period)} className="space-y-6">
        <ReviewBlocks period={period} date={selected.start} previous={reviewRange(period, fortalezaAddDays(selected.start, -1))} />
        {isWeek && (
          <>
            {/* Desktop: resumo, prioridades e reflexão na coluna larga; andamento e histórico no trilho. */}
            <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
              <div className="min-w-0 space-y-6">
                <Card className="praxis-surface-elevated">
                  <CardHeader className="pb-2">
                    <CardTitle className="flex items-center gap-2 text-base font-semibold">
                      <BarChart3 className="h-4 w-4 text-primary" />
                      Resumo automático · {range}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4 text-sm">
                    <SectionRead
                      read={autoRead}
                      what="o resumo da semana"
                      loading={(
                        <div className="space-y-3">
                          <Skeleton className="h-4 w-full max-w-md" />
                          <Skeleton className="h-4 w-full max-w-lg" />
                          <Skeleton className="h-20 w-full rounded-xl" />
                        </div>
                      )}
                    >
                      {auto && (
                        <>
                          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl bg-background/45 px-4 py-3.5 sm:grid-cols-4">
                            <WeekNumber label="Tarefas feitas" value={v?.tasks_completed_count || (auto.days?.some((day) => day.tasks_total > 0) ? 0 : 'Sem registro')} />
                            <WeekNumber
                              label="Hábitos"
                              value={v?.habits_target ? `${v.habits_done}/${v.habits_target}` : 'Sem previsão'}
                              detail={v?.habits_completion_pct != null ? `${v.habits_completion_pct}%` : null}
                            />
                            <WeekNumber
                              label="Foco"
                              value={v?.focus_minutes || v?.focus_sessions || 'Sem registro'}
                              detail={v?.focus_sessions ? (v.focus_minutes ? 'min' : sessionUnit) : null}
                            />
                            <WeekNumber label="Ideias viraram tarefa" value={v?.ideas_promoted ?? 'Sem registro'} />
                          </dl>

                          <FocusWeeklyGoal
                            className="px-1"
                            goalMinutes={me?.focus_weekly_goal_minutes ?? null}
                            doneMinutes={v?.focus_minutes}
                            weekStart={weekStart}
                            today={fortalezaDateKey()}
                          />

                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <InsightBlock title="Padrões">
                              <p className="leading-relaxed text-muted-foreground">{insightText(auto.patterns?.summary)}</p>
                            </InsightBlock>
                            <InsightBlock title="Gargalos">
                              <p className="leading-relaxed text-muted-foreground">{insightText(auto.bottlenecks?.summary)}</p>
                            </InsightBlock>
                            <InsightBlock title="Ideias na semana" className="sm:col-span-2">
                              <p className="text-muted-foreground">
                                {auto.ideas?.new_captures ?? 0} nova(s) · {auto.ideas?.promissoras_count ?? 0} promissora(s) no banco
                              </p>
                            </InsightBlock>
                          </div>

                          <div className="space-y-3 border-t border-white/[0.06] pt-4">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <h3 className="text-sm font-semibold text-foreground">Prioridades sugeridas</h3>
                              <Button
                                type="button"
                                variant="default"
                                size="sm"
                                className={cn('h-9 rounded-full', PRESS)}
                                disabled={createWeekTasksMutation.isPending || !canReadReflection || !auto}
                                onClick={() => createWeekTasksMutation.mutate()}
                              >
                                <ListChecks className="h-4 w-4" aria-hidden />
                                <span>{createWeekTasksMutation.isPending ? 'Criando…' : 'Criar 3 tarefas da semana'}</span>
                              </Button>
                            </div>
                            {priorities.length > 0 ? (
                              <ol className="space-y-2">
                                {priorities.map((p, index) => (
                                  <li key={p} className="flex gap-3 text-sm leading-relaxed text-foreground/90">
                                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[11px] font-semibold tabular-nums text-primary">
                                      {index + 1}
                                    </span>
                                    <span className="min-w-0 [text-wrap:pretty]">{p}</span>
                                  </li>
                                ))}
                              </ol>
                            ) : (
                              <PraxisEmptyState compact title="Nenhuma prioridade sugerida nesta semana" actionLabel={canReadReflection ? 'Escrever foco da semana' : undefined} onAction={openReflection} />
                            )}
                          </div>
                        </>
                      )}
                    </SectionRead>
                  </CardContent>
                </Card>

                <SectionRead read={currentRead} what="a reflexão da semana">
                  <Card className="praxis-panel">
                    <button
                      type="button"
                      aria-expanded={reflectionOpen}
                      aria-controls="weekly-reflection"
                      onClick={() => setReflectionOpen((open) => !open)}
                      className="flex w-full items-center justify-between gap-4 rounded-2xl p-5 text-left transition-colors hover:bg-white/[0.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-6"
                    >
                      <span className="min-w-0">
                        <span className="block text-base font-semibold">Sua reflexão</span>
                        <span className="mt-1 block text-sm tabular-nums text-muted-foreground">
                          {hasUnsaved
                            ? 'Alterações não salvas'
                            : current?.review
                              ? 'Salva'
                              : 'Ainda não escrita'}
                          {' · '}
                          {filledCount} de {TEXT_KEYS.length} campos
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2 text-sm font-medium text-primary">
                        {reflectionOpen ? 'Recolher' : current?.review || hasUnsaved ? 'Abrir' : 'Escrever'}
                        <ChevronDown
                          aria-hidden
                          className={cn(
                            'h-4 w-4 transition-transform duration-200 ease-out motion-reduce:transition-none',
                            reflectionOpen && 'rotate-180',
                          )}
                        />
                      </span>
                    </button>

                    <AnimatePresence initial={false}>
                      {reflectionOpen ? (
                        <motion.div
                          id="weekly-reflection"
                          key="reflection"
                          initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -4, transition: { duration: 0.12, ease: 'easeOut' } }}
                          transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
                        >
                          <CardContent className="space-y-5 border-t border-white/[0.06] pt-5 sm:pt-6">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <p className="text-xs tabular-nums text-muted-foreground">{weekStart} → {weekEnd}</p>
                              {auto ? (
                                <Button type="button" variant="ai" size="sm" className={cn('rounded-full', PRESS)} onClick={applyDrafts}>
                                  <Wand2 className="h-4 w-4" aria-hidden />
                                  <span>Preencher campos vazios com rascunho</span>
                                </Button>
                              ) : null}
                            </div>

                            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                              <Section
                                id="review-highlights"
                                icon={ThumbsUp}
                                label="O que foi bem?"
                                placeholder="3 vitórias, momentos de orgulho, hábitos que funcionaram…"
                                value={form.highlights}
                                onChange={(val) => updateForm({ highlights: val })}
                              />
                              <Section
                                id="review-blockers"
                                icon={Mountain}
                                label="O que emperrou?"
                                placeholder="Bloqueios, distrações, hábitos que falharam, energia baixa…"
                                value={form.blockers}
                                onChange={(val) => updateForm({ blockers: val })}
                              />
                              <Section
                                id="review-learnings"
                                icon={Lightbulb}
                                label="O que aprendi?"
                                placeholder="Padrões, descobertas, ajustes de processo…"
                                value={form.learnings}
                                onChange={(val) => updateForm({ learnings: val })}
                              />
                              <Section
                                id="review-next-focus"
                                icon={Target}
                                label="Foco da próxima semana"
                                placeholder="3 prioridades concretas, mudança de rotina, coisa nova pra testar…"
                                value={form.next_week_focus}
                                onChange={(val) => updateForm({ next_week_focus: val })}
                              />
                            </div>

                            <div>
                              <p className="mb-2 text-sm font-medium" id="review-score-label">Como foi a semana no geral?</p>
                              <div role="group" aria-labelledby="review-score-label" className="grid grid-cols-5 gap-1.5 sm:gap-2">
                                {SCORE_OPTIONS.map((opt) => {
                                  const selectedScore = form.overall_score === opt.value;
                                  return (
                                    <button
                                      key={opt.value}
                                      type="button"
                                      aria-pressed={selectedScore}
                                      onClick={() => updateForm({ overall_score: opt.value })}
                                      className={cn(
                                        'relative min-h-[3.5rem] rounded-xl px-1 py-2 text-center outline-none',
                                        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                                        PRESS,
                                        selectedScore
                                          ? 'text-primary'
                                          : 'bg-secondary/40 text-muted-foreground hover:bg-secondary hover:text-foreground',
                                      )}
                                    >
                                      {selectedScore ? (
                                        <motion.span
                                          layoutId="praxis-review-score"
                                          aria-hidden
                                          className="absolute inset-0 rounded-xl bg-primary/15 shadow-[inset_0_0_0_1px_hsl(var(--primary)/0.55)]"
                                          transition={reduceMotion ? { duration: 0 } : tweenFast}
                                        />
                                      ) : null}
                                      <span className="relative block text-lg leading-none" aria-hidden>{opt.value}</span>
                                      <span className="relative mt-1.5 block text-[11px] font-medium">{opt.label}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                              {current?.review && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => deleteMutation.mutate(current.review.id)}
                                  className="h-10 rounded-full border-destructive/25 text-destructive hover:bg-destructive/10 hover:text-destructive"
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden />
                                  <span>Remover</span>
                                </Button>
                              )}
                              <Button
                                onClick={() => saveMutation.mutate()}
                                disabled={saveMutation.isPending}
                                className={cn('h-10 rounded-full px-5', PRESS)}
                              >
                                <Save className="h-4 w-4" aria-hidden />
                                <span>{saveMutation.isPending ? 'Salvando…' : 'Salvar revisão'}</span>
                              </Button>
                            </div>
                          </CardContent>
                        </motion.div>
                      ) : null}
                    </AnimatePresence>
                  </Card>
                </SectionRead>
              </div>

              <aside className="min-w-0 space-y-6">
                {auto?.life_history && (
                  <Card className="praxis-panel">
                    <CardHeader className="pb-2">
                      <CardTitle className="flex items-center gap-2 text-base font-semibold">
                        <History className="h-4 w-4 text-primary" />
                        Andamento da sua vida
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4 text-sm">
                      <p className="leading-relaxed text-muted-foreground">{auto.life_history.summary}</p>

                      {auto.life_history.completed_by_area.length > 0 && (
                        <div>
                          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                            Áreas com movimento
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {auto.life_history.completed_by_area.map((a) => (
                              <span
                                key={a.area}
                                className="inline-flex items-center gap-1 rounded-full bg-secondary/60 px-2.5 py-1 text-xs"
                              >
                                <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                                  {areaLabel(a.area, user)}
                                </span>
                                <span className="tabular-nums text-foreground">{a.count}</span>
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {auto.life_history.timeline.length > 0 && (
                        <div>
                          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                            Linha do tempo
                          </p>
                          <ul className="space-y-2 border-l border-border pl-3">
                            {auto.life_history.timeline.map((ev, i) => (
                              <li key={i} className="relative">
                                <span className="absolute -left-[13px] top-1.5 h-2 w-2 rounded-full bg-primary/60" />
                                <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                                  <span>{formatDateShort(ev.date)}</span>
                                  {ev.source === 'conclusao' && (
                                    <StatusBadge tone="success" icon={CheckCircle2} className="px-2 py-0 text-[10px]">
                                      concluído
                                    </StatusBadge>
                                  )}
                                  {ev.name && <span className="font-medium text-foreground">{ev.name}</span>}
                                </div>
                                {ev.text && <p className="mt-0.5 text-sm text-muted-foreground">{ev.text}</p>}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {auto.life_history.completed_by_area.length === 0 && auto.life_history.timeline.length === 0 && (
                        <PraxisEmptyState compact title="Nenhum avanço registrado nesta semana" action={<Button asChild variant="outline" className="rounded-full"><a href="/frentes">Ver frentes</a></Button>} />
                      )}
                    </CardContent>
                  </Card>
                )}

                <SectionRead read={historyRead} what="as revisões anteriores">
                  {history.length ? (
                    <Card className="praxis-panel">
                      <CardHeader className="pb-2">
                        <CardTitle className="text-base font-semibold">Revisões anteriores</CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-2">
                        {history.map((r) => {
                          const opt = SCORE_OPTIONS.find((o) => o.value === r.overall_score);
                          const start = new Date(`${r.week_start}T12:00:00`);
                          return (
                            <button
                              key={r.id}
                              type="button"
                              disabled={r.week_start > today}
                              onClick={() => goTo(r.week_start)}
                              className="flex w-full items-center justify-between gap-2 rounded-md bg-secondary/40 p-2.5 text-left hover:bg-secondary"
                            >
                              <span className="text-sm tabular-nums">
                                {format(start, 'dd MMM', { locale: ptBR })} a {format(addDays(start, 6), 'dd MMM yyyy', { locale: ptBR })}
                              </span>
                              <span className="shrink-0 text-sm font-medium">{opt ? opt.label + ' · ' + opt.value + '/5' : 'Sem nota'}</span>
                            </button>
                          );
                        })}
                      </CardContent>
                    </Card>
                  ) : <PraxisEmptyState compact title="Nenhuma revisão salva" actionLabel={canReadReflection ? 'Escrever revisão' : undefined} onAction={openReflection} />}
                </SectionRead>
              </aside>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function WeekNumber({ label, value, detail }) {
  return (
    <div className="flex min-w-0 flex-col justify-between">
      <dt className="praxis-stat-label">{label}</dt>
      <dd className="mt-1 flex items-baseline gap-1.5">
        <span className="praxis-stat-value">{value}</span>
        {detail ? <span className="text-xs tabular-nums text-muted-foreground">{detail}</span> : null}
      </dd>
    </div>
  );
}

function InsightBlock({ title, children, className = '' }) {
  return (
    <div className={`${className} rounded-xl bg-white/[0.03] px-4 py-3.5 shadow-[inset_0_0_0_1px_hsl(0_0%_100%/0.05)]`}>
      <p className="mb-1.5 text-xs font-medium text-muted-foreground">{title}</p>
      {children}
    </div>
  );
}

function Section({ id, icon: Icon, label, placeholder, value, onChange }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 flex items-center gap-1.5 text-sm font-medium">
        {Icon ? <Icon className="h-4 w-4 text-primary" aria-hidden /> : null}
        {label}
      </label>
      <Textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="min-h-[96px] resize-y bg-secondary/40"
      />
    </div>
  );
}
