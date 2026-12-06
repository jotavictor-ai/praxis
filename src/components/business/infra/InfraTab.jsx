import React, { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PraxisEmptyState } from '@/components/layout/PraxisPage';
import { SectionLoadError, SectionLoading, StaleCopyNote } from '@/components/shared/SectionRead';
import { Card } from '@/components/ui/card';
import { buildSectionRead } from '@/lib/readState';
import { dependentsText, freshness, indexMonitors, kindLabel, parentName, readingStamp, sortGroupMonitors, whereText } from '@/lib/infra';
import { cn } from '@/lib/utils';
import { FOCUS_RING, PRESS, ROW_SURFACE } from '../BusinessBits';
import { currentInfra, infraBlockState } from '@/lib/businessInfraSeries';
import { InfraGroupChart, MonitorTrends } from './InfraCharts';
import InfraMonitorSheet from './InfraMonitorSheet';
import { DealTag, ImpactLine, InfraCounts, StateBadge, toneOf, useInfraOverview, useNow } from './InfraBits';

function TabSkeleton() {
  return (
    <div className="space-y-6">
      <SectionLoading className="h-[7.5rem] lg:h-[4.75rem]" label="Carregando a infra" />
      <SectionLoading className="h-36" label="Carregando o pior item" />
      <SectionLoading className="h-40" label="Carregando os monitores" />
    </div>
  );
}

/**
 * Resumo do Argos recolhido em três linhas (pode vir com várias linhas técnicas e tomar a tela do
 * celular). "ver tudo" abre no lugar e "ver menos" recolhe; sem texto cortado, nenhum dos dois aparece.
 */
function ClampedSummary({ text }) {
  const ref = useRef(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);

  // Só mede recolhido: aberto, o texto inteiro não diz se ele cabia em três linhas.
  const measure = useCallback(() => {
    const node = ref.current;
    if (node && !open) setCut(node.scrollHeight - node.clientHeight > 1);
  }, [open]);

  useLayoutEffect(() => {
    measure();
    const node = ref.current;
    const observer = node && typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(node);
    return () => observer?.disconnect();
  }, [measure, text]);

  return (
    <div className="space-y-0.5">
      <p
        ref={ref}
        id={id}
        className={cn('text-[15px] leading-snug text-stone-100 [overflow-wrap:anywhere] [text-wrap:pretty]', !open && 'line-clamp-3')}
        data-testid="infra-pior-resumo"
        data-open={open ? 'true' : 'false'}
      >
        {text}
      </p>
      {cut || open ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((value) => !value)}
          className={cn('-ml-1 inline-flex min-h-11 items-center rounded-md px-1 text-xs font-medium text-stone-300 underline decoration-white/25 underline-offset-4 hover:text-white', FOCUS_RING)}
        >
          {open ? 'ver menos' : 'ver tudo'}
        </button>
      ) : null}
    </div>
  );
}

/** O item em pior estado, num destaque quieto: o que é, o que o Argos disse, a idade e quem ele afeta. */
function WorstItem({ card, parent, now, onOpenMonitor, onOpenDeal }) {
  const fresh = freshness(card, now);
  const where = whereText(card, parent);
  const dependents = dependentsText(card.impact?.monitors);
  const summary = String(card.summary || '').trim();
  return (
    <section
      className={cn('space-y-2 rounded-2xl border p-4 sm:p-5', toneOf(card.state).box)}
      aria-labelledby="infra-pior-titulo"
      data-testid="infra-pior"
      data-state={card.state}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 id="infra-pior-titulo" className="text-xs font-medium text-muted-foreground">
          Pior agora
        </h2>
        <StateBadge state={card.state} />
      </div>
      <button
        type="button"
        onClick={() => onOpenMonitor(card)}
        className={cn('praxis-card-title block min-h-11 max-w-full rounded-md text-left text-lg leading-snug text-stone-50 [overflow-wrap:anywhere] hover:text-white', FOCUS_RING)}
      >
        {card.name}
      </button>
      {where ? <p className="text-xs text-muted-foreground">{where}</p> : null}
      {fresh.kind === 'fresh' && summary ? <ClampedSummary key={card.key} text={summary} /> : null}
      <p className={cn('text-xs', fresh.kind === 'fresh' ? 'text-muted-foreground' : 'text-stone-300')}>
        Última verificação: {card.checked_at ? `${readingStamp(card.checked_at)} · ${fresh.text}` : fresh.text}
      </p>
      <div className="space-y-1 border-t border-white/[0.06] pt-2.5">
        <ImpactLine impact={card.impact} onOpenDeal={onOpenDeal} />
        {dependents ? <p className="text-sm text-stone-300" data-testid="infra-dependentes">{dependents}</p> : null}
        {!dependents && !card.impact?.deals?.length ? (
          <PraxisEmptyState compact title="Nenhum negócio ligado a este monitor." actionLabel="Abrir monitor" onAction={() => onOpenMonitor(card)} />
        ) : null}
      </div>
    </section>
  );
}

/** Um monitor: tocar abre o histórico; os negócios ligados ficam embaixo, tocáveis por conta própria. */
function MonitorRow({ card, parent, now, onOpen, onOpenDeal }) {
  const fresh = freshness(card, now);
  const where = whereText(card, parent);
  const summary = String(card.summary || '').trim();
  return (
    <li className={cn('flex min-w-0 flex-col', ROW_SURFACE)} data-testid="infra-monitor" data-key={card.key} data-state={card.state}>
      <button
        type="button"
        onClick={() => onOpen(card)}
        className={cn('group flex w-full min-w-0 flex-1 flex-col gap-1.5 rounded-xl p-3.5 text-left', FOCUS_RING, PRESS)}
      >
        <span className="flex w-full min-w-0 items-start justify-between gap-3">
          <span className="min-w-0 text-sm font-medium leading-snug text-stone-100 [overflow-wrap:anywhere] group-hover:text-white">
            {card.name}
          </span>
          <StateBadge state={card.state} className="mt-px" />
        </span>
        {where ? <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{where}</span> : null}
        {fresh.kind === 'fresh' && summary ? (
          <span className="line-clamp-2 text-[13px] leading-snug text-stone-300 [overflow-wrap:anywhere] [text-wrap:pretty]">{summary}</span>
        ) : null}
        <span className={cn('mt-auto pt-0.5 text-xs', fresh.kind === 'stale' ? 'text-stone-400' : 'text-muted-foreground')} data-testid="infra-frescor">
          {fresh.text}
        </span>
      </button>
      {card.deals?.length ? (
        <div className="flex flex-wrap gap-1.5 border-t border-white/[0.05] px-3.5 pb-3 pt-2.5">
          {card.deals.map((deal) => (
            <DealTag key={deal.id} deal={deal} onOpen={onOpenDeal} />
          ))}
        </div>
      ) : null}
    </li>
  );
}

/**
 * Aba Infra de Negócios: contagem por estado, o pior item e os monitores por tipo.
 * `empty` é o estado Sem leitura de quando o Argos ainda não mandou nenhum monitor.
 */
export default function InfraTab({ empty, onOpenDeal }) {
  const query = useInfraOverview();
  const read = buildSectionRead([query]);
  const now = useNow();
  const [openKey, setOpenKey] = useState(null);
  const overview = useMemo(() => currentInfra(query.data, now), [query.data, now]);
  const state = infraBlockState(read, overview);
  const byKey = useMemo(() => indexMonitors(overview), [overview]);
  const parentOf = (card) => parentName(card.parent_key, byKey);

  if (state === 'error') return <SectionLoadError what="a infra" read={read} testId="infra-erro" />;
  if (state === 'loading') return <TabSkeleton />;
  if (state === 'empty') return empty;

  const worst = overview.worst ? byKey.get(overview.worst.key) || overview.worst : null;
  const open = openKey ? byKey.get(openKey) || null : null;
  const openMonitor = (card) => setOpenKey(card.key);

  return (
    <div className="space-y-7" data-testid="infra-aba">
      <div className="space-y-3">
        <StaleCopyNote read={read} />
        <Card data-testid="infra-saude" className="min-w-0 space-y-5 overflow-hidden border-white/[0.09] p-4 sm:p-6">
          <div className="grid items-stretch gap-5 lg:grid-cols-[minmax(0,0.75fr)_minmax(0,1.25fr)]">
            <div className="flex min-w-0 flex-col justify-between gap-5 px-1 py-1">
              <div>
                <p className="praxis-stat-label text-domain-gold">Saúde da operação</p>
                <h2 className="mt-3 text-[clamp(2.8rem,6vw,5rem)] font-semibold leading-none tracking-tight text-stone-50">
                  {overview.counts.ok}<span className="text-[0.5em] text-muted-foreground">/{overview.groups.reduce((sum, group) => sum + group.monitors.length, 0)}</span>
                </h2>
                <p className="mt-2 text-sm text-stone-300">monitores com tudo certo</p>
              </div>
              <p className="text-sm text-stone-300">{overview.counts.falha} em falha · {overview.counts.sem_leitura} sem leitura</p>
            </div>
            {worst ? <WorstItem card={worst} parent={parentOf(worst)} now={now} onOpenMonitor={openMonitor} onOpenDeal={onOpenDeal} /> : null}
          </div>
          <InfraCounts counts={overview.counts} />
        </Card>
      </div>

      {state === 'noReading' ? (
        <PraxisEmptyState compact title="Sem leitura atual" description="O Argos ainda não enviou uma leitura atual dos monitores." actionLabel="Ver detalhe do monitor" onAction={() => openMonitor(worst || overview.groups[0].monitors[0])} />
      ) : (
        <div className="grid items-start gap-4 xl:grid-cols-2">
          <MonitorTrends groups={overview.groups} now={now} />
          <InfraGroupChart groups={overview.groups} />
        </div>
      )}

      {/* Grupos em colunas que se equilibram sozinhas (cada grupo inteiro numa coluna): com poucos
          monitores por tipo, uma grade por grupo deixava dois terços da largura vazios no computador. */}
      <div className="-mb-7 gap-x-4 md:columns-2 xl:columns-3" data-testid="infra-grupos">
        {overview.groups.map((group) => (
          <section key={group.kind} className="mb-7 break-inside-avoid space-y-2.5" aria-labelledby={`infra-grupo-${group.kind}`} data-testid={`infra-grupo-${group.kind}`}>
            <h3 id={`infra-grupo-${group.kind}`} className="flex items-center gap-2 px-1 text-sm font-semibold text-stone-100">
              {kindLabel(group.kind)}
              <span className="text-xs font-medium tabular-nums text-muted-foreground">{group.monitors.length}</span>
            </h3>
            <ul className="space-y-2.5">
              {sortGroupMonitors(group.monitors).map((card) => (
                <MonitorRow key={card.key} card={card} parent={parentOf(card)} now={now} onOpen={openMonitor} onOpenDeal={onOpenDeal} />
              ))}
            </ul>
          </section>
        ))}
      </div>

      <InfraMonitorSheet
        card={open}
        parent={open ? parentOf(open) : null}
        now={now}
        onClose={() => setOpenKey(null)}
        onOpenDeal={onOpenDeal}
      />
    </div>
  );
}
