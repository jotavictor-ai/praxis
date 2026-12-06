import { MonitorTrend, monitorReadingsQuery } from './InfraCharts';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PraxisEmptyState } from '@/components/layout/PraxisPage';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link2 } from 'lucide-react';
import { toast } from 'sonner';
import { praxisApi } from '@/api/praxisClient';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { SectionLoadError, SectionLoading } from '@/components/shared/SectionRead';
import { buildSectionRead } from '@/lib/readState';
import {
  ageText,
  dependentsText,
  freshness,
  infraErrorMessage,
  linkableDeals,
  readingStamp,
  sameDealSet,
  stateLabel,
  whereText,
} from '@/lib/infra';
import { cn } from '@/lib/utils';
import { DetailSection, PRESS } from '../BusinessBits';
import { DealTag, ImpactLine, StateBadge, StateDot, toneOf } from './InfraBits';

// Mesmo painel do detalhe de negócio: lateral no computador, tela cheia no celular.
const SHEET_CLASS =
  'w-full max-w-none overflow-y-auto border-white/10 bg-[#101319] px-4 pb-6 pt-6 sm:w-[min(680px,96vw)] sm:max-w-[680px] sm:px-7';
const OUTLINE_PILL = cn('h-10 rounded-full border-white/10 px-4 text-xs font-medium text-stone-200 hover:border-white/20 hover:bg-white/[0.05]', PRESS);


/** Últimas leituras: estado, resumo e quando. */
function History({ card, now }) {
  const query = useQuery(monitorReadingsQuery(card.key));
  const read = buildSectionRead([query]);
  let body;
  if (read.status === 'error') body = <SectionLoadError what="o histórico" read={read} testId="infra-historico-erro" />;
  else if (!Array.isArray(query.data)) body = <SectionLoading className="h-40" label="Carregando o histórico" />;
  else if (!query.data.length) body = <PraxisEmptyState compact title="Nenhuma leitura ainda." actionLabel="Atualizar histórico" onAction={() => query.refetch()} />;
  else {
    body = (
      <>
      <MonitorTrend card={card} readings={query.data} now={now} withTable={false} />
      <ol className="space-y-3" data-testid="infra-historico">
        {query.data.map((reading) => (
          <li key={reading.checked_at} className="min-w-0 border-t border-white/[0.05] pt-3 first:border-t-0 first:pt-0">
            <p className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
              <span className={cn('inline-flex items-center gap-1.5 text-xs font-medium', toneOf(reading.status).text)}>
                <StateDot state={reading.status} />
                {stateLabel(reading.status)}
              </span>
              <span className="text-[11px] tabular-nums text-muted-foreground">
                {readingStamp(reading.checked_at)} · {ageText(reading.checked_at, now)}
              </span>
            </p>
            {Number.isFinite(reading.metrics?.latency_ms) && <p className="mt-1 text-xs text-muted-foreground">Latência de {reading.metrics.latency_ms.toLocaleString('pt-BR')} ms</p>}
            <p className="mt-1 text-[13px] leading-relaxed text-stone-300 [overflow-wrap:anywhere]">{reading.summary}</p>
          </li>
        ))}
      </ol>
      </>
    );
  }
  return (
    <DetailSection title="Últimas leituras" testId="infra-secao-historico">
      {body}
    </DetailSection>
  );
}

/** Negócios ligados ao monitor: etiquetas tocáveis e, sob demanda, o seletor múltiplo que grava pelo PATCH. */
function LinkedDeals({ card, onOpenDeal }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState([]);
  const [message, setMessage] = useState('');
  const flying = useRef(false);
  const current = useMemo(() => (card.deals || []).map((deal) => deal.id), [card.deals]);

  const deals = useQuery({ queryKey: ['business', 'deals', 'todos'], queryFn: () => praxisApi.business.deals.list(), enabled: editing });
  const clients = useQuery({ queryKey: ['business', 'clients'], queryFn: () => praxisApi.business.clients.list(), enabled: editing });
  const read = buildSectionRead([deals, clients]);
  const options = useMemo(
    () => (Array.isArray(deals.data) && Array.isArray(clients.data) ? linkableDeals(deals.data, clients.data, current) : null),
    [deals.data, clients.data, current],
  );

  const save = useMutation({
    mutationFn: (ids) => praxisApi.infra.monitors.update(card.key, { deals: ids }),
    onSuccess: (_row, ids) => {
      setEditing(false);
      setMessage('');
      queryClient.invalidateQueries({ queryKey: ['infra'] });
      toast.success(ids.length === 0 ? 'Monitor sem negócio ligado' : ids.length === 1 ? 'Ligado a 1 negócio' : `Ligado a ${ids.length} negócios`);
    },
    onError: (err) => setMessage(infraErrorMessage(err)),
  });

  const start = () => {
    setSelected(current);
    setMessage('');
    setEditing(true);
  };
  const toggle = (id, on) => setSelected((list) => (on ? [...new Set([...list, id])] : list.filter((item) => item !== id)));
  const changed = !sameDealSet(selected, current);
  const submit = (event) => {
    event.preventDefault();
    if (!changed || flying.current || save.isPending) return;
    flying.current = true;
    save.mutate(selected, {
      onSettled: () => {
        flying.current = false;
      },
    });
  };

  return (
    <DetailSection
      title="Negócios ligados"
      testId="infra-secao-negocios"
      trailing={
        editing || !current.length ? null : (
          <Button type="button" variant="outline" className={OUTLINE_PILL} onClick={start}>
            <Link2 className="mr-1.5 h-3.5 w-3.5" aria-hidden />
            Ligar a negócios
          </Button>
        )
      }
    >
      {!editing ? (
        current.length ? (
          <div className="flex flex-wrap gap-1.5">
            {card.deals.map((deal) => (
              <DealTag key={deal.id} deal={deal} onOpen={onOpenDeal} />
            ))}
          </div>
        ) : (
          <PraxisEmptyState compact title="Nenhum negócio ligado." actionLabel="Ligar a negócios" onAction={start} />
        )
      ) : read.status === 'error' ? (
        <SectionLoadError what="os negócios" read={read} />
      ) : !options ? (
        <SectionLoading className="h-32" label="Carregando os negócios" />
      ) : (
        <form onSubmit={submit} className="space-y-3" data-testid="infra-seletor-negocios">
          <fieldset className="min-w-0">
            <legend className="sr-only">Negócios ligados a {card.name}</legend>
            {options.length ? (
              <ul className="max-h-72 space-y-0.5 overflow-y-auto overscroll-contain rounded-xl border border-white/[0.06] bg-black/20 p-1">
                {options.map((option) => {
                  const id = `ligar-${card.key}-${option.id}`;
                  const on = selected.includes(option.id);
                  return (
                    <li key={option.id}>
                      <label
                        htmlFor={id}
                        className={cn(
                          'flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 text-sm transition-colors hover:bg-white/[0.04]',
                          on ? 'text-stone-100' : 'text-stone-300',
                        )}
                      >
                        <Checkbox id={id} checked={on} onCheckedChange={(value) => toggle(option.id, value === true)} />
                        <span className="min-w-0 [overflow-wrap:anywhere]">
                          {option.title}
                          {option.client ? <span className="text-muted-foreground"> · {option.client}</span> : null}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <PraxisEmptyState compact title="Nenhum negócio cadastrado ainda." actionLabel="Voltar ao monitor" onAction={() => setEditing(false)} />
            )}
          </fieldset>
          {message ? (
            <p role="alert" className="rounded-xl border border-domain-gold/25 bg-domain-gold/[0.06] px-3.5 py-2.5 text-sm text-stone-100">
              {message}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" className="h-10 rounded-full px-5 font-semibold" disabled={!changed || save.isPending} aria-busy={save.isPending || undefined}>
              {save.isPending ? 'Salvando…' : 'Salvar'}
            </Button>
            <Button type="button" variant="outline" className={OUTLINE_PILL} onClick={() => setEditing(false)} disabled={save.isPending}>
              Cancelar
            </Button>
          </div>
        </form>
      )}
    </DetailSection>
  );
}

function MonitorPanel({ card, parent, now, onOpenDeal }) {
  const fresh = freshness(card, now);
  const where = whereText(card, parent);
  const dependents = card.state === 'ok' ? null : dependentsText(card.impact?.monitors);
  const summary = String(card.summary || '').trim();
  return (
    <>
      <SheetHeader className="space-y-2 pr-8 text-left">
        <SheetTitle className="praxis-title text-left text-2xl leading-tight [overflow-wrap:anywhere]">{card.name}</SheetTitle>
        <SheetDescription asChild>
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-left text-sm text-muted-foreground">
            <StateBadge state={card.state} className="text-sm" />
            {where ? (
              <>
                <span aria-hidden>·</span>
                <span className="min-w-0 [overflow-wrap:anywhere]">{where}</span>
              </>
            ) : null}
          </div>
        </SheetDescription>
      </SheetHeader>
      <div className="mt-6 space-y-4" data-testid="infra-detalhe">
        <section className={cn('space-y-2 rounded-2xl border p-4', toneOf(card.state).box)} data-testid="infra-detalhe-agora">
          {fresh.kind === 'fresh' && summary ? (
            <p className="text-base font-medium leading-snug text-stone-100 [overflow-wrap:anywhere] [text-wrap:pretty]">{summary}</p>
          ) : null}
          <p className={cn('text-sm', fresh.kind === 'fresh' ? 'text-muted-foreground' : 'text-stone-300')}>{fresh.text}</p>
          <ImpactLine impact={card.state === 'ok' ? null : card.impact} onOpenDeal={onOpenDeal} />
          {dependents ? <p className="text-sm text-stone-300">{dependents}</p> : null}
        </section>
        <LinkedDeals card={card} onOpenDeal={onOpenDeal} />
        <History card={card} now={now} />
      </div>
    </>
  );
}

/**
 * Histórico curto e vínculo de um monitor. `card` vem da visão geral da infra (sempre a leitura mais
 * nova); tocar num negócio fecha este painel e abre o detalhe do negócio.
 */
export default function InfraMonitorSheet({ card, parent, now, onClose, onOpenDeal }) {
  const contentRef = useRef(null);
  useEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }, [card?.key]);
  const openDeal = (deal) => {
    onClose();
    onOpenDeal(deal);
  };
  return (
    <Sheet open={Boolean(card)} onOpenChange={(open) => (open ? null : onClose())}>
      <SheetContent ref={contentRef} side="right" className={SHEET_CLASS} data-testid="painel-infra">
        {card ? <MonitorPanel key={card.key} card={card} parent={parent} now={now} onOpenDeal={openDeal} /> : null}
      </SheetContent>
    </Sheet>
  );
}
