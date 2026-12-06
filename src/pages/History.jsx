import React, { useState } from 'react';
import { useReducedMotion } from 'framer-motion';
import { Link, useOutletContext, useSearchParams } from 'react-router-dom';
import { praxisApi } from '@/api/praxisClient';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { SectionRead } from '@/components/shared/SectionRead';
import { buildSectionRead } from '@/lib/readState';
import PillTabs from '@/components/layout/PillTabs';
import { format, subDays } from 'date-fns';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, BarChart, Bar } from 'recharts';
import { Timer, Flame, Smile, CalendarDays } from 'lucide-react';
import { PageHero, PraxisEmptyState, StatGrid, StatTile } from '@/components/layout/PraxisPage';
import YearHeatmap from '@/components/dashboard/YearHeatmap';
import { HistorySkeleton } from '@/components/layout/PageSkeletons';
import { buildHistorySeries } from '@/lib/historyByDate';
import CorrelationWidget from '@/components/dashboard/CorrelationWidget';
import UpcomingPosts from '@/components/dashboard/UpcomingPosts';
import WeeklyProgress from '@/components/dashboard/WeeklyProgress';

export default function History() {
  const [range, setRange] = useState('30');
  const { today } = useOutletContext();
  const [searchParams] = useSearchParams();
  const reduceMotion = useReducedMotion();
  const from90 = format(subDays(new Date(today + 'T12:00:00'), 89), 'yyyy-MM-dd');

  const wellnessChecksQuery = useQuery({ queryKey: ['wellnessHistory', from90, today], queryFn: () => praxisApi.wellness.list({ from: from90, to: today }) });
  const { data: wellnessChecks = [] } = wellnessChecksQuery;
  const habitsQuery = useQuery({ queryKey: ['habitsAll'], queryFn: () => praxisApi.habits.list({ status: 'active' }) });
  const habits = habitsQuery.data || [];
  const habitLogsQuery = useQuery({ queryKey: ['habitLogsAll'], queryFn: () => praxisApi.habitLogs.list() });
  const { data: habitLogs = [] } = habitLogsQuery;
  const focusDaysQuery = useQuery({ queryKey: ['focusDaily', 'all'], queryFn: () => praxisApi.focus.daily() });
  const { data: focusDays = [] } = focusDaysQuery;
  const yearMapQuery = useQuery({ queryKey: ['yearMap', today], queryFn: praxisApi.insights.yearMap, staleTime: 60_000 });

  const habitsRead = buildSectionRead([habitsQuery, habitLogsQuery]);
  const habitHistoryRead = buildSectionRead([yearMapQuery]);
  const focusRead = buildSectionRead([focusDaysQuery]);
  const wellnessRead = buildSectionRead([wellnessChecksQuery]);

  const days = Number(range);
  const dateRange = Array.from({ length: days }, (_, i) => {
    const d = subDays(new Date(today + 'T12:00:00'), days - 1 - i);
    return format(d, 'yyyy-MM-dd');
  });

  const { wellnessData, habitData, focusData } = buildHistorySeries({
    dateRange, wellnessChecks, habitLogs, historyDays: yearMapQuery.data?.history_days, focusDays,
  });

  const rangeDays = new Set(dateRange);
  const historyDays = yearMapQuery.data?.history_days || [];
  const recordedDays = new Set([
    ...wellnessChecks.filter(check => check.mood != null || check.sleep_quality != null || check.productivity != null).map(check => check.date),
    ...historyDays.filter(day => day.habits_done > 0 || day.focus_seconds > 0).map(day => day.date),
    ...focusDays.filter(day => day.total_seconds > 0).map(day => day.date),
  ]);
  const daysWithRecords = dateRange.filter(day => recordedDays.has(day)).length;
  const focusMinutesInRange = Math.round(focusDays.filter(day => rangeDays.has(day.date)).reduce((sum, day) => sum + day.total_seconds, 0) / 60);
  const habitsDoneInRange = historyDays.filter(day => rangeDays.has(day.date)).reduce((sum, day) => sum + day.habits_done, 0);
  const recordedDaysValue = yearMapQuery.isPending ? 'Carregando' : yearMapQuery.isError ? 'Indisponível'
    : daysWithRecords ? `${daysWithRecords} de ${days}` : 'Sem registro';
  const bestHabitStreak = habitsQuery.data?.reduce((best, habit) => Math.max(best, habit.current_streak || 0), 0);
  const hasWellness = wellnessData.some(day => day.mood != null || day.sleep != null || day.productivity != null);
  const wellnessDots = wellnessData.filter(day => day.mood != null || day.sleep != null || day.productivity != null).length <= 7
    ? { r: 3, strokeWidth: 0 } : false;
  const hasHabits = habitData.some(day => day.rate != null);
  const hasFocus = focusDays.some(day => rangeDays.has(day.date) && day.total_seconds > 0);
  const showWellness = wellnessRead.status !== 'ready' || hasWellness;
  const showHabits = habitHistoryRead.status !== 'ready' || hasHabits;
  const showFocus = focusRead.status !== 'ready' || hasFocus;
  const historyEmpty = [habitsRead, habitHistoryRead, focusRead, wellnessRead].every(read => read.status === 'ready')
    && !wellnessChecks.some(check => check.mood != null || check.sleep_quality != null || check.productivity != null)
    && !habitLogs.some(log => log.completed)
    && !yearMapQuery.data?.history_days?.some(day => day.habits_done > 0)
    && !focusDays.some(day => day.sessions > 0 || day.total_seconds > 0);

  const chartTooltipStyle = { contentStyle: { background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: '8px', color: 'hsl(var(--foreground))' } };

  if ([wellnessChecksQuery, habitsQuery, habitLogsQuery, focusDaysQuery].some(query => query.isPending)) return <HistorySkeleton />;

  return (
    <div className="praxis-page">
      <PageHero
        title="Histórico"
        action={!historyEmpty && <Button asChild variant="outline" className="rounded-full"><a href="#graficos">Ver gráficos</a></Button>}
      >
        <StatGrid className="grid-cols-1 sm:grid-cols-4">
          <StatTile emphasis="hero" label="Dias com registros" value={recordedDaysValue} period={`Últimos ${days} dias`} />
          <StatTile icon={Timer} label="Foco no período" value={focusMinutesInRange ? `${focusMinutesInRange} min` : 'Sem sessão'} className="hidden sm:block" />
          <StatTile icon={Flame} label="Hábitos feitos" value={yearMapQuery.isError ? 'Indisponível' : habitsDoneInRange ? String(habitsDoneInRange) : 'Sem registro'} className="hidden sm:block" />
        </StatGrid>
      </PageHero>

      <YearHeatmap today={today} bestHabitStreak={bestHabitStreak} initialMode={searchParams.get('modo') === 'foco' ? 'focus' : 'habits'} />

      {historyEmpty ? <PraxisEmptyState data-testid="historico-vazio" icon={CalendarDays} tone="gold"
        title="Seu histórico começa com o primeiro registro"
        description="Registre uma tarefa, hábito ou check-in hoje. Seus avanços aparecerão aqui com o tempo."
        action={<Button asChild shape="pill"><Link to="/">Registrar hoje</Link></Button>} /> : <>
      <div id="graficos" className="scroll-mt-20">
        <PillTabs label="Período dos gráficos" value={range} onChange={setRange}
        className="w-fit" items={['7', '30', '90'].map(id => ({ id, label: `${id} dias` }))} />
      </div>

      {showWellness && <Card className="bg-card border-border">
        <CardHeader className="pb-2">
          <CardTitle role="heading" aria-level={2} className="text-base flex items-center gap-2"><Smile className="w-4 h-4 text-chart-4" />Bem-estar</CardTitle>
        </CardHeader>
        <CardContent>
          <SectionRead read={wellnessRead} what="o bem-estar">
            <div className="h-64">
              <ResponsiveContainer>
                <LineChart data={wellnessData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} interval="preserveStartEnd" />
                  <YAxis domain={[1, 5]} tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} />
                  <Tooltip {...chartTooltipStyle} />
                  <Line isAnimationActive={!reduceMotion} type="monotone" dataKey="mood" stroke="hsl(var(--primary))" name="Humor" strokeWidth={2} dot={wellnessDots} connectNulls />
                  <Line isAnimationActive={!reduceMotion} type="monotone" dataKey="sleep" stroke="hsl(var(--domain-sky))" name="Sono" strokeWidth={2} dot={wellnessDots} connectNulls />
                  <Line isAnimationActive={!reduceMotion} type="monotone" dataKey="productivity" stroke="hsl(var(--domain-wellness))" name="Produtividade" strokeWidth={2} dot={wellnessDots} connectNulls />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </SectionRead>
        </CardContent>
      </Card>}

      {showHabits && <Card className="bg-card border-border">
        <CardHeader className="pb-2">
          <CardTitle role="heading" aria-level={2} className="text-base flex items-center gap-2"><Flame className="w-4 h-4 text-accent" />Taxa de Hábitos</CardTitle>
        </CardHeader>
        <CardContent>
          <SectionRead read={habitHistoryRead} what="os hábitos">
            <div className="h-48">
              <ResponsiveContainer>
                <BarChart data={habitData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} interval="preserveStartEnd" />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} />
                  <Tooltip {...chartTooltipStyle} />
                  <Bar isAnimationActive={!reduceMotion} dataKey="rate" fill="hsl(var(--domain-wellness))" name="Conclusão (%)" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </SectionRead>
        </CardContent>
      </Card>}

      {showFocus && <Card className="bg-card border-border">
        <CardHeader className="pb-2">
          <CardTitle role="heading" aria-level={2} className="text-base flex items-center gap-2"><Timer className="w-4 h-4 text-primary" />Sessões de Foco</CardTitle>
        </CardHeader>
        <CardContent>
          <SectionRead read={focusRead} what="as sessões de foco">
            <div className="h-48">
              <ResponsiveContainer>
                <BarChart data={focusData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} interval="preserveStartEnd" />
                  <YAxis tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} />
                  <Tooltip {...chartTooltipStyle} />
                  <Bar isAnimationActive={!reduceMotion} dataKey="minutes" fill="hsl(var(--domain-focus))" name="Minutos" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </SectionRead>
        </CardContent>
      </Card>}
      </>}

      <div className="space-y-6 pt-4 border-t border-border">
        <p className="text-sm font-medium text-muted-foreground">Extras (antes no Hoje)</p>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <SectionRead read={habitsRead} what="o progresso da semana"><WeeklyProgress habits={habits} habitLogs={habitLogs} /></SectionRead>
          <CorrelationWidget />
        </div>
        <UpcomingPosts />
      </div>
    </div>
  );
}
