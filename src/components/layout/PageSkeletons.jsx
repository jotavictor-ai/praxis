import React from 'react';
import { cn } from '@/lib/utils';

/*
 * Skeletons na silhueta das telas (alturas medidas nas telas reais a 390 e 1440 px).
 * Servem de fallback do Suspense de cada rota, dentro do AppLayout (menu e topo não piscam),
 * e do carregamento inicial do Hoje. Pulso só de opacidade; com movimento reduzido, parado.
 */

function Bone({ className }) {
  return <div className={cn('praxis-skel rounded-2xl', className)} />;
}

function SkeletonPage({ className, children, testId, label = 'Carregando' }) {
  return (
    <div className={cn('praxis-page', className)} role="status" aria-busy="true" aria-label={label} data-testid={testId}>
      {children}
    </div>
  );
}

/** Cabeçalho padrão (PageHero): kicker, título, descrição; opcionalmente ações e blocos de números. */
function HeroSkeleton({ tiles = 0, tileCols = 'sm:grid-cols-3', actions = false, contentHero = false }) {
  return (
    <section className="praxis-page-hero">
      <div className="flex flex-col gap-4 sm:gap-5 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 flex-1 space-y-3">
          <Bone className="h-4 w-32 rounded-md" />
          <Bone className="h-9 w-56 rounded-lg sm:h-10 sm:w-72" />
          <Bone className="h-4 w-full max-w-md rounded-md" />
        </div>
        {actions ? (
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row lg:self-center">
            <Bone className="h-11 w-full rounded-full sm:w-28" />
            <Bone className="h-11 w-full rounded-full sm:w-28" />
          </div>
        ) : null}
      </div>
      {tiles > 0 ? (
        <div className={cn('mt-5 grid gap-3', tileCols)}>
          {Array.from({ length: tiles }, (_, i) => (
            <Bone key={i} className="h-[70px] rounded-xl sm:h-[82px]" />
          ))}
        </div>
      ) : null}
      {contentHero && <div data-testid="conteudo-skeleton-hero" className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-2">
        <Bone className="col-span-2 h-28 lg:col-span-1" />
        <Bone className="col-span-2 h-28 lg:col-span-1" />
        <Bone className="col-span-2 h-5 w-60 max-w-full rounded-md" />
      </div>}
    </section>
  );
}

function ListColumnSkeleton({ rows = 3 }) {
  return (
    <div className="min-w-0 space-y-3">
      <Bone className="h-7 w-36 rounded-lg" />
      {Array.from({ length: rows }, (_, i) => (
        <Bone key={i} className="h-[72px] rounded-xl" />
      ))}
    </div>
  );
}

/** Hoje: progresso, Agora, hábito, semana e mapa antes da trilha. */
export function DashboardSkeleton() {
  return (
    <div className="praxis-page praxis-dashboard flex flex-col gap-4 space-y-0 sm:gap-5" role="status" aria-busy="true" aria-label="Carregando" data-testid="dashboard-skeleton">
      <Bone className="h-[310px] sm:h-[250px]" />
      <div className="grid grid-cols-1 items-start gap-4 sm:gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(380px,0.6fr)] xl:gap-6">
        <div className="min-w-0 space-y-4 sm:space-y-5">
          <Bone className="h-[250px] sm:h-[220px]" />
          <div className="space-y-3 xl:hidden">
            <Bone className="h-8 w-40 rounded-lg" />
            <Bone className="h-[150px]" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-1">
            <div data-testid="dashboard-week-skeleton"><Bone className="h-[180px]" /></div>
            <div data-testid="dashboard-map-skeleton"><Bone className="h-[120px]" /></div>
          </div>
          <Bone className="h-[360px]" />
        </div>
        <div className="min-w-0 space-y-3">
          <div className="hidden space-y-3 pb-2 xl:block">
            <Bone className="h-8 w-40 rounded-lg" />
            <Bone className="h-[150px]" />
          </div>
          <Bone className="h-12" />
        </div>
      </div>
    </div>
  );
}

/** Hábitos e tarefas: cabeçalho com ações e números, filtros, semana larga (xl) e as duas colunas. */
export function HabitsTasksSkeleton() {
  return (
    <SkeletonPage className="overflow-x-hidden">
      <HeroSkeleton tiles={3} actions />
      <Bone className="h-[118px] rounded-3xl sm:h-[126px]" />
      <Bone className="hidden h-[140px] xl:block" />
      <div className="grid gap-6 xl:grid-cols-2 xl:items-start xl:gap-8">
        <ListColumnSkeleton rows={4} />
        <ListColumnSkeleton rows={3} />
      </div>
    </SkeletonPage>
  );
}

/** Finanças: cabeçalho, resumo do mês, pilha de cartões + saldo, abas e o primeiro bloco. */
export function FinancasSkeleton() {
  return (
    <SkeletonPage className="space-y-8" testId="financas-skeleton">
      <HeroSkeleton actions />
      <div data-testid="finance-skeleton-hero" className="space-y-4 rounded-2xl border border-border bg-card p-5 sm:p-6">
        <Bone className="h-4 w-36 rounded-md" />
        <Bone className="h-12 w-56 max-w-full rounded-lg" />
        <Bone className="h-11 w-64 max-w-full rounded-lg" />
        <div className="grid grid-cols-2 gap-4 border-t border-border pt-4">
          <Bone className="h-12 rounded-lg" />
          <Bone className="h-12 rounded-lg" />
        </div>
      </div>
      <div className="flex gap-2 overflow-hidden py-1">
        {[0, 1, 2].map((i) => (
          <Bone key={i} className="h-11 min-w-0 flex-1 rounded-full" />
        ))}
      </div>
      <Bone className="h-[124px] rounded-2xl" />
      <Bone className="h-[260px] rounded-2xl" />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:gap-6">
        <Bone className="h-[116px] lg:h-[132px]" />
        <Bone className="h-[116px] lg:h-[132px]" />
      </div>
    </SkeletonPage>
  );
}

/** Histórico: mapa anual, três números e os três gráficos. */
export function HistorySkeleton() {
  return <SkeletonPage testId="historico-skeleton">
    <HeroSkeleton actions />
    <div className="space-y-4 rounded-2xl border border-border bg-card p-4 sm:p-6">
      <Bone className="h-7 w-40 rounded-lg" />
      <div className="grid grid-cols-7 gap-2 sm:grid-cols-[repeat(14,minmax(0,1fr))]">
        {Array.from({ length: 21 }, (_, i) => <Bone key={i} className="h-8 rounded-md" />)}
      </div>
      <Bone className="h-5 w-52 rounded-md" />
    </div>
    <div className="grid grid-cols-3 gap-2 sm:gap-3">
      {Array.from({ length: 3 }, (_, i) => <Bone key={i} className="h-24 rounded-xl" />)}
    </div>
    <Bone className="h-11 w-64 max-w-full rounded-full" />
    <Bone className="h-[256px]" />
    <Bone className="h-48" />
    <Bone className="h-48" />
  </SkeletonPage>;
}

/** CRM: hero com indicadores, abas, busca e linhas da carteira. */
export function CrmSkeleton() {
  return <SkeletonPage testId="crm-skeleton">
    <section className="praxis-page-hero space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Bone className="h-9 w-32 rounded-lg" />
        <Bone className="h-11 w-36 rounded-full" />
      </div>
      <Bone className="h-4 w-full max-w-md rounded-md" />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div data-testid="crm-skeleton-hero" className="col-span-2"><Bone className="h-36 w-full rounded-2xl" /></div>
        <Bone className="h-20 rounded-xl" />
        <Bone className="h-20 rounded-xl" />
      </div>
      <Bone className="h-4 w-full max-w-lg rounded-md" />
    </section>
    <Bone className="h-11 w-full max-w-lg rounded-full" />
    <Bone className="h-8 w-32 rounded-lg" />
    <div className="grid gap-2 md:grid-cols-2">
      <Bone className="h-20 rounded-2xl" />
      <Bone className="h-20 rounded-2xl" />
    </div>
    <Bone className="h-8 w-44 rounded-lg" />
    <Bone className="h-11 w-full rounded-lg" />
    <ListColumnSkeleton rows={4} />
  </SkeletonPage>;
}

/** Conteúdo: filtros, etapas e cartões do quadro. */
export function ConteudoSkeleton() {
  return <SkeletonPage testId="conteudo-skeleton" label="Carregando o quadro de conteúdo" className="min-w-0">
    <HeroSkeleton actions contentHero />
    <Bone className="h-8 w-44 rounded-lg" />
    <div className="grid grid-cols-[minmax(0,1fr)_9.5rem] gap-2 md:grid-cols-[minmax(0,1fr)_10rem_10rem]">
      <Bone className="h-11 min-w-0 rounded-xl" />
      <Bone className="h-11 min-w-0 rounded-xl" />
      <Bone className="hidden h-11 min-w-0 rounded-xl md:block" />
    </div>
    <Bone className="h-11 w-full rounded-full md:hidden" />
    <div className="space-y-3 md:grid md:grid-cols-[repeat(7,minmax(8.75rem,1fr))] md:gap-2 md:overflow-x-auto md:space-y-0">
      {Array.from({ length: 7 }, (_, i) => <div key={i} className={cn('space-y-3', i > 1 && 'hidden md:block')}>
        <Bone className="h-11 rounded-lg" />
        <Bone className="h-32" />
      </div>)}
    </div>
  </SkeletonPage>;
}

/** Foco: cabeçalho, timer em destaque, ajuste recolhido, números, barras e mapa. */
export function FocusSkeleton() {
  return (
    <SkeletonPage className="max-w-5xl" testId="focus-route-skeleton">
      <HeroSkeleton />
      <Bone className="h-[390px] sm:h-[430px]" />
      <Bone className="h-11 w-44 rounded-full" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Bone className="col-span-2 h-28 sm:col-span-1" />
        <Bone className="h-24" />
        <Bone className="h-24" />
      </div>
      <Bone className="h-[212px]" />
      <Bone className="h-[220px]" />
    </SkeletonPage>
  );
}

/** Revisar: cabeçalho e, no desktop, conteúdo + coluna lateral de 320 px. */
export function WeeklyReviewSkeleton() {
  return (
    <SkeletonPage className="max-w-5xl">
      <HeroSkeleton actions />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-6">
          <Bone className="h-[180px]" />
          <Bone className="h-[420px]" />
        </div>
        <div className="min-w-0 space-y-6">
          <Bone className="h-[220px]" />
          <Bone className="h-[200px]" />
        </div>
      </div>
    </SkeletonPage>
  );
}

/** Demais telas: cabeçalho e uma lista. */
export function GenericPageSkeleton({ className }) {
  return (
    <SkeletonPage className={className}>
      <HeroSkeleton />
      <div className="space-y-3">
        {[0, 1, 2, 3].map((i) => (
          <Bone key={i} className="h-[72px] rounded-xl" />
        ))}
      </div>
    </SkeletonPage>
  );
}

// Mesma largura máxima da tela real (as estreitas não podem nascer largas e encolher).
const PAGE_WIDTH = { '/captura': 'max-w-2xl', '/capturas': 'max-w-2xl', '/configuracoes': 'max-w-xl' };

/** Escolhe o skeleton pela rota (fallback do Suspense no AppLayout). */
export function RouteSkeleton({ pathname }) {
  switch (pathname) {
    case '/':
      return <DashboardSkeleton />;
    case '/habitos-tarefas':
    case '/habitos':
    case '/tarefas':
      return <HabitsTasksSkeleton />;
    case '/financas':
      return <FinancasSkeleton />;
    case '/historico':
      return <HistorySkeleton />;
    case '/crm':
      return <CrmSkeleton />;
    case '/conteudo':
      return <ConteudoSkeleton />;
    case '/foco':
      return <FocusSkeleton />;
    case '/revisao-semanal':
      return <WeeklyReviewSkeleton />;
    default:
      return <GenericPageSkeleton className={PAGE_WIDTH[pathname]} />;
  }
}
