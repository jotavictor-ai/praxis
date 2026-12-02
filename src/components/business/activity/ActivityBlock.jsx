import React, { useMemo, useState } from 'react';
import { useInfiniteQuery, useQueries } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { praxisApi } from '@/api/praxisClient';
import { SectionLoadError, SectionLoading } from '@/components/shared/SectionRead';
import { actorLabel } from '@/lib/business';
import {
  ACTIVITY_ACTORS,
  ACTIVITY_NO_ACTOR,
  ACTIVITY_PAGE_SIZE,
  ACTIVITY_PROBE_STALE_MS,
  activityEntity,
  activityFilterOptions,
  activityProbeActors,
  activitySummary,
  activityWhen,
  activityWindow,
  mergeActivityPages,
  nextActivityCursor,
} from '@/lib/businessActivity';
import { buildSectionRead } from '@/lib/readState';
import { cn } from '@/lib/utils';
import { FOCUS_RING } from '../BusinessBits';
import { useNow } from '../infra/InfraBits';

const ALL = 'todos';

/** Páginas da atividade, do mais recente para o mais antigo. O filtro por autor é da API, não da tela. */
function useActivity(actor, enabled = true) {
  return useInfiniteQuery({
    queryKey: ['business', 'activity', actor ?? ALL],
    queryFn: ({ pageParam }) => praxisApi.business.activity({ limit: ACTIVITY_PAGE_SIZE, actor: actor ?? undefined, before: pageParam }),
    initialPageParam: undefined,
    getNextPageParam: (lastPage) => nextActivityCursor(lastPage, ACTIVITY_PAGE_SIZE),
    enabled,
  });
}

const authorsFromProbes = (results) => activityProbeActors(results.map((result, index) => ({
  actor: ACTIVITY_ACTORS[index], data: result.data, isError: result.isError,
})));

/**
 * Quem tem pelo menos uma gravação: uma leitura de um item por autor conhecido, em paralelo e em cache por
 * alguns minutos. Não segura o bloco: os chips entram quando a resposta chega; falha vale como sem resposta.
 */
function useActivityAuthors() {
  return useQueries({
    queries: ACTIVITY_ACTORS.map((actor) => ({
      queryKey: ['business', 'activity', 'autores', actor],
      queryFn: () => praxisApi.business.activity({ limit: 1, actor }),
      staleTime: ACTIVITY_PROBE_STALE_MS,
    })),
    combine: authorsFromProbes,
  });
}

/** Chips discretos de autor: "Todos" e quem tem gravação. Tocar refaz a consulta. */
function ActorFilter({ options, selected, onSelect }) {
  if (!options.length) return null;
  return (
    <div role="group" aria-label="Filtrar por autor" className="flex flex-wrap gap-x-1.5 gap-y-2" data-testid="atividade-filtro">
      {options.map((option) => {
        const active = (option.actor ?? null) === (selected ?? null);
        return (
          <button
            key={option.actor ?? ALL}
            type="button"
            aria-pressed={active}
            onClick={() => onSelect(option.actor)}
            data-actor={option.actor ?? ALL}
            className={cn(
              'relative inline-flex h-9 items-center rounded-full border px-3 text-xs font-medium transition-colors duration-150',
              // Área de toque de 44 px sem aumentar o chip.
              'after:absolute after:inset-x-0 after:-inset-y-1 after:content-[""]',
              active
                ? 'border-white/20 bg-white/[0.08] text-stone-100'
                : 'border-white/[0.08] text-muted-foreground hover:border-white/15 hover:text-foreground',
              FOCUS_RING,
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** Uma gravação: quem, o resumo, o negócio ou cliente e quando. Tocar abre o registro. */
function ActivityRow({ item, now, hidden, onOpenDeal, onOpenClient }) {
  const summary = activitySummary(item, hidden);
  const entity = activityEntity(item);
  const when = activityWhen(item.created_at, now) ?? '';
  const open = entity.kind === 'deal'
    ? () => onOpenDeal({ id: entity.id, title: entity.title })
    : entity.kind === 'client'
      ? () => onOpenClient({ id: entity.id, name: entity.title })
      : null;
  const Tag = open ? 'button' : 'div';
  return (
    <li data-testid="atividade-linha" data-actor={item.actor || ''} data-entity-type={entity.kind || ''}>
      <Tag
        {...(open ? { type: 'button', onClick: open } : {})}
        className={cn(
          'group -mx-2 grid w-[calc(100%+1rem)] min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 rounded-lg px-2 py-2.5 text-left',
          'lg:grid-cols-[9.5rem_minmax(0,1.4fr)_minmax(0,1fr)_6.5rem] lg:items-baseline lg:gap-x-4',
          open && 'transition-colors duration-150 hover:bg-white/[0.035]',
          open && FOCUS_RING,
        )}
      >
        <span className="col-start-1 row-start-1 min-w-0 truncate text-[13px]">
          <span className="font-semibold text-stone-100" data-testid="atividade-autor">{actorLabel(item.actor, ACTIVITY_NO_ACTOR)}</span>
          <span className="text-muted-foreground"> · {summary.label}</span>
        </span>
        <span className="col-start-2 row-start-1 whitespace-nowrap text-right text-xs tabular-nums text-muted-foreground lg:col-start-4">
          {when}
        </span>
        <span className="col-span-2 row-start-2 line-clamp-2 text-sm leading-snug text-stone-200 [overflow-wrap:anywhere] lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:line-clamp-1">
          {summary.text}
        </span>
        <span
          className={cn(
            'col-span-2 row-start-3 flex min-w-0 items-center gap-1 text-xs lg:col-span-1 lg:col-start-3 lg:row-start-1',
            open ? 'text-stone-300 group-hover:text-stone-100' : 'text-muted-foreground/70',
          )}
          data-testid="atividade-registro"
        >
          <span className="truncate font-medium">{entity.title}</span>
          {entity.clientName && entity.clientName !== entity.title ? (
            <span className="hidden min-w-0 shrink-[999] truncate text-muted-foreground sm:inline lg:hidden xl:inline">· {entity.clientName}</span>
          ) : null}
          {open ? (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden />
          ) : null}
        </span>
      </Tag>
    </li>
  );
}

function RowsLoading() {
  return (
    <div className="space-y-2 py-1" data-testid="atividade-carregando">
      <SectionLoading className="h-14 rounded-lg" label="Carregando a atividade" />
      <SectionLoading className="h-14 rounded-lg" label="Carregando a atividade" />
      <SectionLoading className="h-14 rounded-lg" label="Carregando a atividade" />
    </div>
  );
}

/**
 * Bloco Atividade da visão geral: as últimas gravações (10 por vez), com filtro por autor e "Ver mais"
 * pelo cursor da API. Carrega e falha sozinho, sem segurar o resto da visão geral. Sem nenhuma
 * gravação, o bloco não aparece.
 */
export default function ActivityBlock({ hidden, onOpenDeal, onOpenClient }) {
  const [actor, setActor] = useState(null);
  const [visible, setVisible] = useState(ACTIVITY_PAGE_SIZE);
  const now = useNow();
  const all = useActivity(null);
  const filtered = useActivity(actor, actor !== null);
  const probed = useActivityAuthors();
  const current = actor === null ? all : filtered;

  const allRead = buildSectionRead([all]);
  const currentRead = buildSectionRead([current]);
  const allItems = useMemo(() => mergeActivityPages(all.data?.pages), [all.data]);
  const items = useMemo(() => mergeActivityPages(current.data?.pages), [current.data]);
  const options = useMemo(() => activityFilterOptions(allItems, actor, probed), [allItems, actor, probed]);

  if (!all.data) {
    if (allRead.status === 'error') return <SectionLoadError what="a atividade" read={allRead} testId="visao-atividade-erro" />;
    return <SectionLoading className="h-48" label="Carregando a atividade" />;
  }
  if (!allItems.length && actor === null) return null;

  const view = activityWindow(items, visible, current.hasNextPage);
  const select = (next) => {
    if ((next ?? null) === actor) return;
    setActor(next ?? null);
    setVisible(ACTIVITY_PAGE_SIZE);
  };
  const showMore = () => {
    setVisible((count) => count + ACTIVITY_PAGE_SIZE);
    if (view.needsFetch && !current.isFetchingNextPage) current.fetchNextPage();
  };

  let list;
  if (!current.data) {
    list = currentRead.status === 'error'
      ? <SectionLoadError what="a atividade" read={currentRead} testId="atividade-filtro-erro" className="bg-transparent" />
      : <RowsLoading />;
  } else if (!items.length) {
    list = <p className="py-2 text-sm text-muted-foreground" data-testid="atividade-vazia">Nada de {actorLabel(actor, ACTIVITY_NO_ACTOR)} por aqui.</p>;
  } else {
    list = (
      <ul className="divide-y divide-white/[0.06]" data-testid="atividade-lista" aria-busy={current.isFetching || undefined}>
        {view.rows.map((item) => (
          <ActivityRow key={item.id} item={item} now={now} hidden={hidden} onOpenDeal={onOpenDeal} onOpenClient={onOpenClient} />
        ))}
      </ul>
    );
  }

  return (
    <section
      className="min-w-0 space-y-3 rounded-2xl border border-white/[0.07] bg-card/30 p-4"
      aria-labelledby="visao-atividade-titulo"
      data-testid="visao-atividade"
      data-actor={actor ?? ALL}
    >
      <h3 id="visao-atividade-titulo" className="flex min-h-9 items-center text-sm font-semibold text-stone-100">
        Atividade
      </h3>
      <ActorFilter options={options} selected={actor} onSelect={select} />
      {list}
      {current.data && current.isFetchNextPageError ? (
        <p role="alert" className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground" data-testid="atividade-mais-erro">
          Não deu para carregar mais.
          <button
            type="button"
            className={cn('inline-flex min-h-9 items-center rounded-full px-2 font-medium text-foreground/85 underline decoration-white/25 underline-offset-4', FOCUS_RING)}
            onClick={() => current.fetchNextPage()}
          >
            Tentar novamente
          </button>
        </p>
      ) : current.data && view.canShowMore ? (
        <button
          type="button"
          onClick={showMore}
          disabled={current.isFetchingNextPage}
          className={cn(
            '-ml-3 inline-flex min-h-11 items-center rounded-full px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-white/[0.05] hover:text-foreground disabled:opacity-60 sm:min-h-9',
            FOCUS_RING,
          )}
          data-testid="atividade-ver-mais"
        >
          {current.isFetchingNextPage ? 'Carregando…' : 'Ver mais'}
        </button>
      ) : null}
    </section>
  );
}
