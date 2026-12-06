import PillTabs from '@/components/layout/PillTabs';
import React, { useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { CalendarDays, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import './YearHeatmap.css';

const MODES = { habits: 'Hábitos', focus: 'Foco', wellness: 'Bem-estar' };
const WEEKDAYS = ['S', 'T', 'Q', 'Q', 'S', 'S', 'D'];
const LEVELS = [0, 0.19, 0.35, 0.58, 0.9];
const monthName = new Intl.DateTimeFormat('pt-BR', { month: 'long', timeZone: 'UTC' });
const fullDate = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });

function describe(day, mode, metric) {
  if (!day) return { level: null, value: 'Dia futuro' };
  if (mode === 'habits') {
    if (!day.habits_due) return { level: null, value: 'Sem hábitos previstos' };
    const ratio = day.habits_done / day.habits_due;
    return { level: Math.min(4, Math.ceil(ratio * 4)), value: `${day.habits_done} de ${day.habits_due} feitos (${Math.round(100 * ratio)}%)` };
  }
  if (mode === 'focus') {
    const minutes = Math.round(day.focus_seconds / 60);
    return { level: day.focus_seconds ? 1 + [30, 60, 120].filter(n => minutes >= n).length : 0,
      value: day.focus_seconds > 0 && minutes === 0 ? 'Menos de 1 min de foco' : `${number.format(minutes)} min de foco` };
  }
  const fields = [];
  if (day.sleep_hours != null) fields.push(`${number.format(day.sleep_hours)} h de sono`);
  if (day.water_ml != null) fields.push(`${number.format(day.water_ml / 1000)} L de água`);
  if (day.mood != null) fields.push(`Humor ${day.mood}/5`);
  const scale = { mood: 5, sleep_hours: 10, water_ml: 2500 };
  const level = day[metric] == null ? null : Math.max(0, Math.min(4, Math.ceil(4 * day[metric] / scale[metric])));
  return { level, value: fields.join(' · ') || 'Sem registro' };
}

function fill(level) {
  return level > 0 ? `hsl(var(--map-color) / ${LEVELS[level]})` : level === 0 ? 'hsl(var(--secondary))' : undefined;
}

function CompactYearCalendar({ data }) {
  const byDate = new Map(data.days.map(day => [day.date, day]));
  const week = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(`${data.today}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() - 6 + index);
    const key = date.toISOString().slice(0, 10);
    return { date, day: byDate.get(key) };
  });
  const closed = week.filter(({ day }) => day?.habits_due > 0 && day.habits_done >= day.habits_due).length;

  return <Card className="min-w-0 px-4 py-4 sm:px-5" data-testid="compact-year-map" style={{ '--map-color': 'var(--domain-wellness)' }}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 className="praxis-title text-base font-semibold">Consistência</h2>
        <p className="text-sm tabular-nums text-muted-foreground">{closed} de 7 dias fechados</p>
      </div>
      <Link to="/historico?modo=foco" className="inline-flex min-h-11 items-center rounded-full px-3 text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">Ver Foco</Link>
    </div>
    <div className="mt-3 grid grid-cols-7 gap-1.5" aria-label="Últimos sete dias">
      {week.map(({ date, day }) => {
        const key = date.toISOString().slice(0, 10);
        const { level, value } = describe(day, 'habits', 'mood');
        return <span key={key} data-testid="compact-year-day" role="img"
          aria-label={`${fullDate.format(date)}: ${value}`}
          className={cn('grid h-8 place-items-center rounded-md border border-border/70 text-xs tabular-nums', level === 4 ? 'text-background' : 'text-muted-foreground')}
          style={{ backgroundColor: fill(level) }}>{date.getUTCDate()}</span>;
      })}
    </div>
  </Card>;
}

function YearCalendar({ data, bestHabitStreak, initialMode = 'habits' }) {
  const { today, year } = data;
  const [mode, setMode] = useState(initialMode);
  const [metric, setMetric] = useState(() => ['mood', 'sleep_hours', 'water_ml'].find(field => data.days.some(day => day[field] != null)) || 'mood');
  const [selected, setSelected] = useState(today);
  const [hovered, setHovered] = useState(null);
  const [edges, setEdges] = useState({ start: false, end: false });
  const scroll = useRef(null);
  const rows = new Map(data.days.map(day => [day.date, day]));
  const hasModeData = data.days.some(day => mode === 'habits' ? day.habits_due > 0
    : mode === 'focus' ? day.focus_seconds > 0 : day[metric] != null);
  const detailDate = hovered || selected;
  const detail = describe(rows.get(detailDate), mode, metric);

  useLayoutEffect(() => {
    const element = scroll.current;
    if (!element) return undefined;
    const current = element.children[Number(today.slice(5, 7)) - 1];
    const align = () => { element.scrollLeft = current.offsetLeft; };
    const onScroll = () => setEdges({ start: element.scrollLeft < 2, end: element.scrollLeft + element.clientWidth >= element.scrollWidth - 2 });
    align();
    onScroll();
    const observer = new ResizeObserver(() => { align(); onScroll(); });
    observer.observe(element);
    element.addEventListener('scroll', onScroll, { passive: true });
    return () => { observer.disconnect(); element.removeEventListener('scroll', onScroll); };
  }, [today, hasModeData]);

  function moveMonth(direction) {
    const el = scroll.current;
    const step = el.children[1].offsetLeft - el.children[0].offsetLeft;
    el.scrollTo({ left: (Math.round(el.scrollLeft / step) + direction) * step, behavior: 'instant' });
    setHovered(null);
  }

  function moveDay(event, date) {
    const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    if (!offset) return;
    event.preventDefault();
    const next = new Date(Date.parse(date + 'T12:00:00Z') + offset * 86400000).toISOString().slice(0, 10);
    const button = scroll.current.querySelector(`button[data-date="${next}"]:enabled`);
    if (button) { button.focus(); setHovered(null); }
  }

  const empty = mode === 'habits'
    ? { title: 'Nenhum hábito previsto neste período', action: 'Ver hábitos', to: '/habitos' }
    : mode === 'focus'
      ? { title: 'Nenhuma sessão de foco neste período', action: 'Iniciar foco', to: '/foco' }
      : { title: `Nenhum registro de ${{ mood: 'humor', sleep_hours: 'sono', water_ml: 'água' }[metric]} neste período`, action: 'Registrar hoje', to: '/' };

  return <Card className="year-map min-w-0 overflow-hidden" style={{ '--map-color': 'var(--primary)' }} data-testid="year-map">
    <div className="flex flex-wrap items-start justify-between gap-3 px-4 pt-5 sm:px-6">
      <div className="flex items-baseline gap-3">
        <h2 className="praxis-title flex items-center gap-2 text-xl font-semibold"><CalendarDays aria-hidden className="size-5 text-muted-foreground" />Mapa do ano</h2>
        <span className="text-sm tabular-nums text-muted-foreground">{year}</span>
      </div>
      <PillTabs label="Modo do mapa" value={mode}
        items={Object.entries(MODES).map(([id, label]) => ({ id, label }))}
        onChange={(id) => { setMode(id); setHovered(null); }} />
    </div>
    <div className="mx-4 mt-3 grid min-h-11 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 border-t border-border sm:mx-6">
      {mode === 'habits' ? <p className="text-xs leading-relaxed text-muted-foreground">Média em 30 dias <b className="text-foreground">{data.habit_average_30}%</b>
        <span className="hidden sm:inline" aria-hidden> · </span><span className="block sm:inline">Maior sequência de hábito <b className="text-foreground">{bestHabitStreak == null ? '…' : `${bestHabitStreak} d`}</b></span></p>
        : mode === 'focus' ? <span className="text-xs text-muted-foreground">Minutos de foco por dia</span>
        : <label className="flex items-center gap-2 text-xs text-muted-foreground">Cor por <select value={metric} onChange={e => setMetric(e.target.value)} className="min-h-11 rounded-md bg-card pr-1 text-sm text-foreground">
          <option value="mood">Humor</option><option value="sleep_hours">Sono</option><option value="water_ml">Água</option></select></label>}
      {hasModeData && <div className="ml-auto flex">
        {[-1, 1].map(direction => <button type="button" key={direction} aria-label={direction < 0 ? 'Mês anterior' : 'Mês seguinte'}
          disabled={direction < 0 ? edges.start : edges.end} onClick={() => moveMonth(direction)}
          className="grid size-11 place-items-center rounded-full hover:bg-secondary disabled:opacity-30">{direction < 0 ? <ChevronLeft className="size-4" /> : <ChevronRight className="size-4" />}</button>)}
      </div>}
    </div>
    {hasModeData ? <div ref={scroll} className="year-map-scroll relative mx-2 flex snap-x snap-mandatory gap-6 overflow-x-auto overscroll-x-contain sm:mx-6"
      aria-label={`Calendário de ${year}`} role="group" onPointerLeave={() => setHovered(null)}>
      {Array.from({ length: 12 }, (_, month) => {
        const first = new Date(Date.UTC(year, month, 1));
        const name = monthName.format(first);
        const dayCount = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
        const offset = (first.getUTCDay() + 6) % 7;
        return <section key={month} aria-label={name} className="year-map-month snap-start pb-2">
          <h3 className="mb-1 pl-2 text-sm font-semibold capitalize">{name}</h3>
          <div className="grid grid-cols-7">
            {WEEKDAYS.map((d, i) => <span key={i} aria-hidden className="py-1 text-center text-xs text-muted-foreground">{d}</span>)}
            {Array.from({ length: dayCount }, (_, i) => {
              const date = new Date(Date.UTC(year, month, i + 1));
              const key = date.toISOString().slice(0, 10);
              const { level, value } = describe(rows.get(key), mode, metric);
              const label = `${fullDate.format(date)} de ${year}, ${value}`;
              return <button key={key} type="button" data-date={key} aria-label={label} aria-pressed={selected === key} title={label}
                aria-current={key === today ? 'date' : undefined} disabled={key > today} tabIndex={key === selected ? 0 : -1}
                onKeyDown={e => moveDay(e, key)} onFocus={() => { setSelected(key); setHovered(null); }}
                onPointerEnter={e => { if (e.pointerType === 'mouse') setHovered(key <= today ? key : null); }}
                onClick={() => { setSelected(key); setHovered(null); }}
                style={i === 0 ? { gridColumnStart: offset + 1 } : undefined}
                className="group relative grid h-11 min-w-11 place-items-center rounded-lg focus-visible:outline-none">
                <span className={cn('absolute inset-[3px] grid place-items-center rounded-md border border-transparent text-xs tabular-nums',
                  level == null && 'border-border/80 text-muted-foreground', key > today && 'border-dashed opacity-55',
                  level === 4 && 'font-semibold text-background', key === selected && 'ring-2 ring-foreground',
                  'group-focus-visible:ring-2 group-focus-visible:ring-ring')} style={{ backgroundColor: fill(level) }}>{i + 1}</span>
              </button>;
            })}
          </div>
        </section>;
      })}
    </div> : <div role="status" className="mx-4 my-4 flex min-h-40 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border px-4 py-5 text-center sm:mx-6">
      <p className="text-sm text-muted-foreground">{empty.title}</p>
      <Button asChild shape="pill" variant="outline"><Link to={empty.to}>{empty.action}</Link></Button>
    </div>}
    {hasModeData && <div className="mx-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border py-4 sm:mx-6">
      <p className="text-sm"><strong className="font-medium">{fullDate.format(new Date(detailDate + 'T12:00:00Z'))}</strong>
        <span className="text-muted-foreground"> · {detail.value}</span></p>
      <div className="flex items-center gap-1 text-xs text-muted-foreground" aria-label="Legenda de intensidade, de menos a mais">
        <span className="mr-1">Sem dado</span><span aria-hidden className="size-3 rounded-[3px] border border-border" />
        <span className="ml-1 mr-1">Menos</span>{LEVELS.map((_, i) => <span aria-hidden key={i} className="size-3 rounded-[3px]" style={{ backgroundColor: fill(i) }} />)}<span className="ml-1">Mais</span>
      </div>
    </div>}
  </Card>;
}

export default function YearHeatmap({ today, bestHabitStreak, compact = false, initialMode = 'habits' }) {
  const query = useQuery({ queryKey: ['yearMap', today], queryFn: praxisApi.insights.yearMap, staleTime: 60_000 });
  if (compact && query.data) return <CompactYearCalendar data={query.data} />;
  if (compact && query.isError) return <Card className="min-w-0 space-y-3 px-4 py-4 sm:px-5" role="alert" data-testid="compact-year-map">
    <h2 className="praxis-title text-base font-semibold">Consistência</h2>
    <p className="text-sm text-muted-foreground">Não deu para carregar o mapa.</p>
    <Button shape="pill" variant="outline" disabled={query.isFetching} onClick={() => query.refetch()}><RefreshCw aria-hidden />Tentar novamente</Button>
  </Card>;
  if (compact) return <Card className="min-w-0 px-4 py-4 sm:px-5" role="status" aria-busy="true" data-testid="compact-year-map">
    <h2 className="praxis-title text-base font-semibold">Consistência</h2>
    <div className="mt-3 grid grid-cols-7 gap-1.5" aria-label="Carregando consistência">{Array.from({ length: 7 }, (_, i) => <span key={i} className="praxis-skel h-7 rounded-md" aria-hidden />)}</div>
  </Card>;
  if (!query.data && query.isError) return <Card className="space-y-3 p-5" role="alert">
    <h2 className="praxis-title text-xl font-semibold">Mapa do ano</h2>
    <p className="text-sm text-muted-foreground">Não deu para carregar o mapa.</p>
    <Button shape="pill" variant="outline" disabled={query.isFetching} onClick={() => query.refetch()}><RefreshCw aria-hidden />Tentar novamente</Button>
  </Card>;
  if (!query.data) return <Card className="space-y-4 p-5" role="status" aria-busy="true" aria-label="Carregando mapa do ano" data-testid="year-map-skeleton">
    <h2 className="praxis-title text-xl font-semibold">Mapa do ano</h2>
    <div className="praxis-skel h-5 w-52 rounded-md" aria-hidden />
    <div className="grid grid-cols-7 gap-2 sm:grid-cols-[repeat(14,minmax(0,1fr))]">
      {Array.from({ length: 21 }, (_, i) => <div key={i} className="praxis-skel h-9 rounded-md" aria-hidden />)}
    </div>
    <div className="praxis-skel h-5 w-36 rounded-md" aria-hidden />
  </Card>;
  return <YearCalendar key={`${query.data.today}-${initialMode}`} data={query.data} bestHabitStreak={bestHabitStreak} initialMode={initialMode} />;
}
