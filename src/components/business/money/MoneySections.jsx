import React, { useState } from 'react';
import { PraxisEmptyState, SectionHeader } from '@/components/layout/PraxisPage';
import { Button } from '@/components/ui/button';
import { FOCUS_RING, PRESS, ROW_SURFACE } from '@/components/business/BusinessBits';
import { categoryLabel } from '@/lib/business';
import {
  COST_CADENCE_LABELS,
  COST_CATEGORY_LABELS,
  barWidth,
  bpsToPercent,
  marginReason,
  noFeeText,
  payerName,
  receivableDateText,
  receivableDescription,
  shareLabel,
  supportHoursText,
} from '@/lib/businessMoney';
import { cn } from '@/lib/utils';
import { Money, NoData } from './MoneyBits';

const SHORT_LIST = 5;
const OUTLINE_PILL = cn('h-9 rounded-full border-white/10 px-4 text-xs font-medium text-stone-200 hover:border-white/20 hover:bg-white/[0.05]', PRESS);

// --- Parcelas ---

function ReceivableRow({ item, today, hidden, tone, onOpenDeal }) {
  const client = item.client?.name;
  const description = receivableDescription(item);
  return (
    <li>
      <button
        type="button"
        onClick={() => item.deal && onOpenDeal(item.deal)}
        disabled={!item.deal}
        className={cn('group grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-3 px-3.5 py-3 text-left', ROW_SURFACE, FOCUS_RING, PRESS)}
        data-testid="parcela"
      >
        <span className="min-w-0">
          <span className="block text-sm font-medium leading-snug text-stone-100 [overflow-wrap:anywhere] group-hover:text-white">
            {item.deal?.title || 'Negócio removido'}
          </span>
          <span className="mt-0.5 block text-xs leading-snug text-muted-foreground [overflow-wrap:anywhere]">
            {client ? `${client} · ${description}` : description}
          </span>
        </span>
        <span className="flex flex-col items-end gap-0.5 text-right">
          <Money cents={item.amount_cents} hidden={hidden} className="font-mono text-sm font-semibold text-stone-100" />
          <span className={cn('whitespace-nowrap text-xs tabular-nums', tone === 'overdue' ? 'font-medium text-domain-gold' : 'text-muted-foreground')}>
            {receivableDateText(item, today)}
          </span>
        </span>
      </button>
    </li>
  );
}

function ReceivableGroup({ id, title, items, total, tone, empty, today, hidden, onOpenDeal, testId, onPreviousMonth }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, SHORT_LIST);
  return (
    <div id={id} className="min-w-0 scroll-mt-20 space-y-2" data-testid={testId}>
      <h3 className="flex min-h-8 items-center justify-between gap-3 px-1 text-sm font-semibold text-stone-100">
        <span className="flex min-w-0 items-center gap-2">
          {tone === 'overdue' ? <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-domain-gold" /> : null}
          <span className={cn('truncate', tone === 'overdue' && 'text-domain-gold')}>{title}</span>
          <span className="font-normal tabular-nums text-muted-foreground/80">{items.length}</span>
        </span>
        {items.length ? <Money cents={total} hidden={hidden} className="text-xs font-medium text-muted-foreground" unitClassName="text-[1em]" /> : null}
      </h3>
      {items.length ? (
        <ul className="space-y-2">
          {shown.map((item) => (
            <ReceivableRow key={item.id} item={item} today={today} hidden={hidden} tone={tone} onOpenDeal={onOpenDeal} />
          ))}
        </ul>
      ) : (
        <PraxisEmptyState compact title={empty} actionLabel="Ver mês anterior" onAction={onPreviousMonth} />
      )}
      {items.length > SHORT_LIST ? (
        <button type="button" className={cn('inline-flex min-h-10 items-center rounded-full px-2 text-xs font-medium text-muted-foreground hover:text-foreground', FOCUS_RING)} aria-expanded={all} onClick={() => setAll((v) => !v)}>
          {all ? 'Mostrar menos' : `Ver as ${items.length}`}
        </button>
      ) : null}
    </div>
  );
}

const sum = (list) => list.reduce((acc, item) => acc + (item.amount_cents || 0), 0);

/** Atrasadas e a receber só aparecem quando existem; recebidas no mês sempre (é a resposta do mês). */
export function ReceivablesSection({ groups, monthName, today, hidden, onOpenDeal, onPreviousMonth }) {
  const blocks = [];
  if (groups.overdue.length) {
    blocks.push({ key: 'atrasadas', title: 'Atrasadas', items: groups.overdue, tone: 'overdue' });
  }
  if (groups.open.length) blocks.push({ key: 'a-receber', title: 'A receber', items: groups.open });
  blocks.push({ key: 'recebidas', title: `Recebidas em ${monthName}`, items: groups.received, empty: `Nada recebido em ${monthName}.` });
  const columns = { 1: '', 2: 'lg:grid-cols-2', 3: 'lg:grid-cols-3' }[blocks.length];
  return (
    <section className="space-y-3" aria-labelledby="dinheiro-parcelas">
      <SectionHeader title={<span id="dinheiro-parcelas">Parcelas</span>} />
      <div className={cn('grid grid-cols-1 items-start gap-x-4 gap-y-6', columns)}>
        {blocks.map((block) => (
          <ReceivableGroup
            key={block.key}
            id={`dinheiro-${block.key}`}
            testId={`parcelas-${block.key}`}
            title={block.title}
            items={block.items}
            total={sum(block.items)}
            tone={block.tone}
            empty={block.empty}
            onPreviousMonth={onPreviousMonth}
            today={today}
            hidden={hidden}
            onOpenDeal={onOpenDeal}
          />
        ))}
      </div>
      {groups.toCheck ? (
        <p className="px-1 text-xs text-muted-foreground">
          {groups.toCheck === 1 ? '1 parcela a conferir fica fora das contas.' : `${groups.toCheck} parcelas a conferir ficam fora das contas.`}
        </p>
      ) : null}
    </section>
  );
}

// --- Custos ---

function AllocationLine({ label, bps, cents, hidden, muted = false, testId }) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-baseline gap-x-3 text-sm" data-testid={testId}>
      <span className={cn('min-w-0 [overflow-wrap:anywhere]', muted ? 'text-muted-foreground' : 'text-stone-200')}>{label}</span>
      <span className="font-mono text-xs tabular-nums text-muted-foreground">{shareLabel(bps)}</span>
      <span className="min-w-[5.5rem] text-right">
        {cents === null || cents === undefined ? (
          <span className="text-xs text-muted-foreground">sem valor</span>
        ) : (
          <Money cents={cents} hidden={hidden} className="font-mono text-sm text-stone-200" />
        )}
      </span>
    </li>
  );
}

function CostCard({ cost, hidden, onAllocate }) {
  const missing = cost.month_cents === null;
  const meta = [COST_CATEGORY_LABELS[cost.category] || 'Outro', COST_CADENCE_LABELS[cost.cadence]].filter(Boolean).join(' · ');
  const leftover = 10000 - (cost.allocated_bps || 0);
  const shares = [...(cost.allocations || [])].sort((a, b) => b.share_bps - a.share_bps);
  return (
    <li
      className="grid grid-cols-1 gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4 md:grid-cols-[minmax(0,15rem)_minmax(0,32rem)_auto] md:gap-x-8"
      data-testid="custo"
    >
      <div className="min-w-0 space-y-1">
        <div className="flex items-start justify-between gap-3 md:block">
          <p className="praxis-card-title min-w-0 text-sm text-stone-100 [overflow-wrap:anywhere]">{cost.name}</p>
          <p className="shrink-0 text-right md:mt-1 md:text-left">
            {missing ? (
              <span className="text-sm font-medium text-domain-gold">sem valor</span>
            ) : (
              <Money cents={cost.month_cents} hidden={hidden} className="text-base font-semibold text-stone-100" />
            )}
          </p>
        </div>
        <p className="text-xs text-muted-foreground">
          {meta}
          {cost.paid_by ? ` · pago por ${cost.paid_by}` : ''}
        </p>
        {cost.cadence === 'anual' && cost.amount_cents !== null ? (
          <p className="text-xs text-muted-foreground">
            <Money cents={cost.amount_cents} hidden={hidden} unitClassName="text-[1em]" /> por ano
          </p>
        ) : null}
      </div>
      <div className="min-w-0">
        <ul className="space-y-1.5" aria-label={`Rateio de ${cost.name}`}>
          {shares.map((share) => (
            <AllocationLine
              key={share.id}
              label={share.deal?.title || 'Negócio removido'}
              bps={share.share_bps}
              cents={share.month_cents}
              hidden={hidden}
              testId="rateio-linha"
            />
          ))}
          {leftover > 0 ? (
            <AllocationLine label="Estrutura, sem rateio" bps={leftover} cents={cost.unallocated_cents} hidden={hidden} muted testId="rateio-sobra" />
          ) : null}
        </ul>
      </div>
      <div className="md:justify-self-end">
        <Button type="button" variant="outline" className={OUTLINE_PILL} onClick={() => onAllocate(cost)} aria-label={`Ratear ${cost.name}`}>
          Ratear
        </Button>
      </div>
    </li>
  );
}

export function CostsSection({ costs, registered, hidden, onAllocate, onPreviousMonth }) {
  return (
    <section id="dinheiro-custos" className="scroll-mt-20 space-y-3" aria-labelledby="dinheiro-custos-titulo">
      <SectionHeader title={<span id="dinheiro-custos-titulo">Custos do mês</span>} count={costs.length || undefined} />
      {costs.length ? (
        <ul className="space-y-2.5">
          {costs.map((cost) => (
            <CostCard key={cost.id} cost={cost} hidden={hidden} onAllocate={onAllocate} />
          ))}
        </ul>
      ) : (
        <PraxisEmptyState compact title={registered ? 'Nenhum custo pesa neste mês.' : 'Nenhum custo cadastrado.'} actionLabel="Consultar mês anterior" onAction={onPreviousMonth} />
      )}
    </section>
  );
}

// --- Margem por negócio ---

const MARGIN_GRID = 'grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 sm:grid-cols-[minmax(0,1.7fr)_repeat(3,minmax(0,1fr))_minmax(0,0.8fr)] sm:items-center';

function MarginCell({ cents, hidden, reason }) {
  if (cents === null || cents === undefined) {
    return (
      <span className="block">
        <NoData className="text-sm" />
        {reason ? <span className="block text-xs text-stone-300/80">{reason}</span> : null}
      </span>
    );
  }
  return <Money cents={cents} hidden={hidden} className="font-mono text-sm font-semibold text-stone-100" />;
}

/** Mensalidade ausente na coluna: "sem dado" quando falta (cliente); "sem contrato" no produto próprio. */
function FeeCell({ margin, own, hidden }) {
  if (margin.monthly_cents !== null) return <Money cents={margin.monthly_cents} hidden={hidden} className="font-mono" />;
  const text = noFeeText(margin, own);
  return text === 'sem contrato' ? <span className="text-sm text-muted-foreground">{text}</span> : <NoData className="text-sm" />;
}

export function MarginsSection({ margins, allocated, own, hidden, onOpenDeal }) {
  if (!margins.length) return null;
  return (
    <section className="space-y-3" aria-labelledby="dinheiro-margem">
      <SectionHeader
        title={<span id="dinheiro-margem">Margem por negócio</span>}
        action={<span className="px-1 text-xs text-muted-foreground">antes das tuas horas</span>}
      />
      <div className="space-y-2">
        <div className={cn(MARGIN_GRID, 'hidden px-3.5 text-xs text-muted-foreground sm:grid')} aria-hidden>
          <span>Negócio</span>
          <span className="text-right">Mensalidade</span>
          <span className="text-right">Custo rateado</span>
          <span className="text-right">Margem</span>
          <span className="text-right">Suporte</span>
        </div>
        <ul className="space-y-2">
          {margins.map((margin) => {
            const reason = marginReason(margin, allocated, own);
            const hours = supportHoursText(margin.hours_support_month);
            return (
              <li key={margin.deal?.id} data-testid="margem-linha">
                <button
                  type="button"
                  onClick={() => margin.deal && onOpenDeal(margin.deal)}
                  className={cn(MARGIN_GRID, 'group w-full min-w-0 px-3.5 py-3 text-left', ROW_SURFACE, FOCUS_RING, PRESS)}
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-medium leading-snug text-stone-100 [overflow-wrap:anywhere] group-hover:text-white">
                      {margin.deal?.title}
                    </span>
                    <span className="block text-xs text-muted-foreground sm:hidden">
                      {margin.monthly_cents === null ? noFeeText(margin, own) : <Money cents={margin.monthly_cents} hidden={hidden} />}
                      {' − '}
                      {margin.allocated_cost_cents === null ? 'custo sem dado' : <Money cents={margin.allocated_cost_cents} hidden={hidden} />}
                      {hours ? ` · ${hours} de suporte` : ''}
                    </span>
                    <span className="hidden text-xs text-muted-foreground sm:block">{categoryLabel(margin.deal?.category)}</span>
                  </span>
                  <span className="hidden text-right text-sm text-stone-200 sm:block" data-testid="margem-mensalidade">
                    <FeeCell margin={margin} own={own} hidden={hidden} />
                  </span>
                  <span className="hidden text-right text-sm text-stone-200 sm:block">
                    {margin.allocated_cost_cents === null ? <NoData className="text-sm" /> : <Money cents={margin.allocated_cost_cents} hidden={hidden} className="font-mono" />}
                  </span>
                  <span className="text-right" data-testid="margem-valor">
                    <MarginCell cents={margin.margin_cents} hidden={hidden} reason={reason} />
                  </span>
                  <span className="hidden text-right text-xs tabular-nums text-muted-foreground sm:block" data-testid="margem-suporte">
                    {hours || 'sem horas'}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

// --- De quem vem o dinheiro ---

export function ConcentrationSection({ entries, hidden }) {
  if (!entries.length) return null;
  return (
    <section className="space-y-3" aria-labelledby="dinheiro-origem">
      <SectionHeader
        title={<span id="dinheiro-origem">De quem vem o dinheiro</span>}
        action={<span className="px-1 text-xs text-muted-foreground">recebido nos últimos 90 dias</span>}
      />
      <ul className="space-y-3 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4" data-testid="dinheiro-origem">
        {entries.map((entry) => (
          <li key={entry.client?.id || 'sem-cliente'} className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate text-stone-100">{payerName(entry)}</span>
              <span className="flex shrink-0 items-baseline gap-3">
                <span className="text-xs tabular-nums text-muted-foreground">{bpsToPercent(entry.share_bps)}%</span>
                <Money cents={entry.received_cents} hidden={hidden} className="min-w-[5.5rem] text-right font-mono text-sm text-stone-200" />
              </span>
            </div>
            <div className="h-1 overflow-hidden rounded-full bg-white/[0.06]" aria-hidden>
              <div className="h-full rounded-full bg-domain-gold/70" style={{ width: barWidth(entry.share_bps) }} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
