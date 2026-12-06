import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { Bar, BarChart, Cell, XAxis, YAxis } from 'recharts';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { praxisApi } from '@/api/praxisClient';
import { SectionHeading, PraxisEmptyState } from '@/components/layout/PraxisPage';
import { SectionRead } from '@/components/shared/SectionRead';
import { ChartContainer } from '@/components/ui/chart';
import { buildSectionRead } from '@/lib/readState';
import { formatCents } from '@/lib/business';
import { STAGES } from '@/lib/apiShared/contentVocabulary';
import { stageColor } from '@/lib/content';
import { useHideMoney } from '@/hooks/useHideMoney';

const areas = [
  { key: 'tasks', title: 'Tarefas', what: 'as tarefas', to: '/tarefas', metrics: [
    ['completed', 'Concluídas'], ['deferred', 'Adiadas'], ['overdue', 'Ainda atrasadas'],
  ] },
  { key: 'habits', title: 'Hábitos', what: 'os hábitos', to: '/habitos', metrics: [
    ['done', 'Conclusões'], ['tracked', 'Hábitos registrados'], ['skipped', 'Não rolou'],
  ] },
  { key: 'focus', title: 'Foco', what: 'o foco', to: '/foco', metrics: [
    ['minutes', 'Tempo de foco', 'min'], ['sessions', 'Sessões'],
  ] },
  { key: 'wellness', title: 'Bem-estar', what: 'o bem-estar', to: '/historico', metrics: [
    ['days', 'Dias com check-in'], ['mood', 'Humor médio', '/5'], ['sleep_hours', 'Sono médio', 'h'], ['productivity', 'Produtividade média', '/5'],
  ] },
  { key: 'xp', title: 'Conquistas', what: 'as conquistas', to: '/conquistas', metrics: [
    ['earned', 'XP ganho', 'XP'], ['achievements', 'Conquistas desbloqueadas'],
  ] },
  { key: 'goals', title: 'Metas', what: 'as metas', to: '/metas', metrics: [
    ['created', 'Metas criadas'], ['due', 'Com prazo no período'],
  ] },
  { key: 'crm', title: 'CRM', what: 'o CRM', to: '/crm', metrics: [
    ['positivity_pct', 'Positivação', '%'], ['contacts', 'Contatos cadastrados'], ['actions_done', 'Ações cumpridas'],
    ['actions_overdue', 'Ações ainda vencidas'], ['simulated_campaigns', 'Campanhas simuladas'],
  ] },
  { key: 'business', title: 'Negócios', what: 'os negócios', to: '/negocios', metrics: [
    ['events', 'Eventos de atividade'], ['stage_changes', 'Trocas de estágio'], ['received_cents', 'Recebido', 'BRL'], ['receivable_cents', 'A receber', 'BRL'],
  ] },
  { key: 'content', title: 'Conteúdo', what: 'o conteúdo', to: '/conteudo', metrics: [
    ['published', 'Peças publicadas'], ...Object.entries(STAGES),
  ] },
];

const numbers = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
function valueOf(record, key) {
  return record?.[key] ?? record?.by_stage?.[key] ?? null;
}
function detailNote(record) {
  return record?.deferred_reason || record?.duration_reason || record?.positivity_reason;
}
function display(value, unit, hidden) {
  if (value === null) return 'Sem dado';
  if (unit === 'BRL') return formatCents(value, hidden);
  if (unit === '%' || unit === '/5') return numbers.format(value) + unit;
  return unit ? numbers.format(value) + ' ' + unit : numbers.format(value);
}

function ComparisonChart({ current, previous }) {
  const rows = [{ label: 'Período', value: current }, { label: 'Anterior', value: previous }];
  return (
    <ChartContainer config={{}} aria-hidden="true" className="aspect-auto h-12 w-full min-w-0">
      <BarChart data={rows} layout="vertical" margin={{ left: 0, right: 2, top: 1, bottom: 1 }}>
        <XAxis type="number" hide domain={[0, 'auto']} />
        <YAxis type="category" dataKey="label" width={53} tickLine={false} axisLine={false}
          tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} />
        <Bar dataKey="value" barSize={7} radius={4} isAnimationActive={false}>
          <Cell fill="hsl(var(--chart-3))" />
          <Cell fill="hsl(var(--chart-3) / 0.45)" />
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}

function BlockNumbers({ area, block, period, hidden }) {
  if (!block.current && !block.previous) {
    return <PraxisEmptyState compact title={block.reasons.current} className="border-0 bg-transparent shadow-none" />;
  }
  const primary = area.metrics.find(([key]) => valueOf(block.current, key) !== null || valueOf(block.previous, key) !== null);
  const [key, label, unit] = primary;
  const current = valueOf(block.current, key);
  const previous = valueOf(block.previous, key);
  const last = period === 'week' ? 'Semana anterior' : 'Mês anterior';
  const secondary = area.metrics.filter(metric => metric !== primary);
  const currentNote = detailNote(block.current);
  const previousNote = detailNote(block.previous);
  return (
    <>
      <div className="space-y-1">
        <p className="praxis-stat-label">{label}</p>
        <p className={current === null ? 'text-base font-medium text-muted-foreground' : 'praxis-stat-value'}>
          {display(current, unit, hidden)}
        </p>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {block.current === null && block.reasons.current + ' '}
          {last} · {previous === null ? 'sem dado' : display(previous, unit, hidden)}
        </p>
      </div>
      <ComparisonChart current={current} previous={previous} />
      <details className="mt-auto border-t border-border">
        <summary className="min-h-11 cursor-pointer content-center rounded-md text-xs font-medium text-foreground/85 focus-visible:outline-ring">
          {area.key === 'content' ? 'Etapas no fim do período' : 'Mais números'}
        </summary>
        <table className="w-full text-left text-xs">
          <caption className="sr-only">{area.title}, comparação entre períodos</caption>
          <thead className="text-muted-foreground"><tr><th scope="col" className="pb-2 font-normal">Indicador</th>
            <th scope="col" className="pb-2 text-right font-normal">Período</th>
            <th scope="col" className="pb-2 pl-2 text-right font-normal">Anterior</th></tr></thead>
          <tbody>{secondary.map(([field, name, suffix]) => (
            <tr key={field} className="border-t border-border/60">
              <th scope="row" className="py-2 pr-2 font-normal">
                {area.key === 'content' && <i className="mr-1.5 inline-block size-2 rounded-full" style={{ backgroundColor: stageColor(field) }} />}
                {name}
              </th>
              {[block.current, block.previous].map((record, i) => (
                <td key={i} className="py-2 pl-2 text-right tabular-nums">{display(valueOf(record, field), suffix, hidden)}</td>
              ))}
            </tr>
          ))}</tbody>
        </table>
        {currentNote && <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{currentNote}</p>}
        {previousNote && previousNote !== currentNote && <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{last} · {previousNote}</p>}
      </details>
    </>
  );
}

function ReviewBlock({ area, period, date, hidden }) {
  const query = useQuery({
    queryKey: ['reviewSummary', period, date, area.key],
    queryFn: () => praxisApi.review.summary(period, date, area.key),
  });
  const block = query.data?.blocks[area.key];
  return (
    <section aria-label={area.title} className="praxis-panel flex min-w-0 flex-col gap-3 rounded-2xl px-4 pb-3 pt-2">
      <SectionHeading size="sm" as="h3" title={area.title} action={(
        <Link to={area.to} aria-label={'Abrir ' + area.title} title={'Abrir ' + area.title}
          className="inline-flex size-11 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-ring">
          <ArrowUpRight className="size-4" aria-hidden />
        </Link>
      )} />
      <SectionRead what={area.what} read={buildSectionRead([query])}>
        {block && <BlockNumbers area={area} block={block} period={period} hidden={hidden} />}
      </SectionRead>
    </section>
  );
}

export default function ReviewBlocks({ period, date, previous, action }) {
  const { hidden } = useHideMoney();
  const start = new Date(previous.start + 'T12:00:00');
  const end = new Date(previous.end + 'T12:00:00');
  const options = { locale: ptBR };
  const baseline = period === 'month' ? format(start, "MMMM 'de' yyyy", options)
    : format(start, 'dd MMM', options) + ' a ' + format(end, 'dd MMM yyyy', options);
  return (
    <div className="space-y-3">
      <SectionHeading title="Resumo por área" action={action} />
      <p className="text-sm text-muted-foreground">Comparação com {baseline}.</p>
      <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {areas.map(area => <ReviewBlock key={area.key} area={area} period={period} date={date} hidden={hidden} />)}
      </div>
    </div>
  );
}
