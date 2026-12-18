import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { CalendarDays, Clapperboard, Columns3, Plus, Search } from 'lucide-react';
import { toast } from 'sonner';
import { praxisApi } from '@/api/praxisClient';
import { useAuth } from '@/lib/AuthContext';
import { failureMessage } from '@/lib/apiFailure';
import { getEntitlementAccess, isDemoAccess, isLegacyOwnerUser, isPlanRequiredError, shouldShowBusinessShowcase } from '@/lib/planAccess';
import { PlanReadOnlyCard } from '@/components/shared/PlanRequiredCard';
import BusinessModuleShowcase from '@/components/shared/BusinessModuleShowcase';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PageHero, PraxisEmptyState, SectionHeading } from '@/components/layout/PraxisPage';
import { SectionRead } from '@/components/shared/SectionRead';
import ContentBoard from '@/components/content/ContentBoard';
import ContentCalendar from '@/components/content/ContentCalendar';
import ContentPanel, { Field, selectClass } from '@/components/content/ContentPanel';
import PieceForm from '@/components/content/PieceForm';
import PieceDetail from '@/components/content/PieceDetail';
import { ContentClientMetrics, ContentPipeline, ContentStats, ContentWeek } from '@/components/content/ContentOverview';
import { PROFILES, SIMPLE_STAGES, STAGES, simpleStageOf } from '@/lib/apiShared/contentVocabulary';
import { buildSectionRead } from '@/lib/readState';
import { ConteudoSkeleton } from '@/components/layout/PageSkeletons';
import { contentCalendarMetrics, contentOverview, simpleStageColor } from '@/lib/content';
import { cn } from '@/lib/utils';

const VIEW_MODES = [
  { id: 'calendario', label: 'Calendário', icon: CalendarDays },
  { id: 'quadro', label: 'Quadro', icon: Columns3 },
];

export default function Conteudo() {
  const { user } = useAuth();
  const isOwner = isLegacyOwnerUser(user);
  const isDemo = isDemoAccess(user);
  const showShowcase = shouldShowBusinessShowcase(user, 'content');
  const [params, setParams] = useSearchParams();

  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Fortaleza', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const [todayYear, todayMonth] = today.split('-').map(Number);

  const profile = isOwner && PROFILES.includes(params.get('perfil')) ? params.get('perfil') : '';
  const rawStage = params.get('etapa');
  const stage = isOwner
    ? (Object.hasOwn(STAGES, rawStage) ? rawStage : '')
    : (Object.hasOwn(SIMPLE_STAGES, rawStage) ? rawStage : '');
  const view = isOwner
    ? (params.get('visao') === 'calendario' ? 'calendario' : 'quadro')
    : (params.get('visao') === 'quadro' ? 'quadro' : 'calendario');

  const [creating, setCreating] = useState(false);
  const [createDate, setCreateDate] = useState('');
  const [search, setSearch] = useState('');
  const [monthYear, setMonthYear] = useState({ year: todayYear, month: todayMonth });
  const [weekAnchor, setWeekAnchor] = useState(today);
  const [busyCardId, setBusyCardId] = useState(null);
  const id = params.get('peca');
  const qc = useQueryClient();

  const list = useQuery({
    queryKey: ['content', 'list', profile],
    queryFn: () => praxisApi.content.list({ profile }),
    enabled: !showShowcase,
    retry: (count, err) => !isPlanRequiredError(err) && count < 1,
  });

  function navigate(fields, replace = false) {
    setParams(previous => {
      const next = new URLSearchParams(previous);
      for (const [key, value] of Object.entries(fields)) { if (value) next.set(key, value); else next.delete(key); }
      return next;
    }, { replace });
  }

  const creation = useMutation({
    mutationFn: praxisApi.content.create,
    onSuccess: async card => {
      await qc.invalidateQueries({ queryKey: ['content', 'list'] });
      if (isOwner) navigate({ perfil: profile && card.profile, etapa: null }, true);
      else navigate({ etapa: null }, true);
      setCreating(false);
      setCreateDate('');
      toast.success(isOwner ? 'Peça criada.' : 'Post criado.');
    },
  });
  const isReadOnly = Boolean(list.data?.read_only) || getEntitlementAccess(user, 'content') === 'read_only';

  const moveDate = useMutation({
    mutationFn: ({ card, target_date }) => praxisApi.content.edit(card.id, {
      expected_revision: card.revision,
      target_date,
    }),
    onMutate: ({ card }) => setBusyCardId(card.id),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['content'] });
      toast.success('Data atualizada.');
    },
    onError: (err) => {
      if (err?.body?.error === 'REVISION_CHANGED') qc.invalidateQueries({ queryKey: ['content'] });
      toast.error(err?.body?.message || 'Não foi possível mudar a data.');
    },
    onSettled: () => setBusyCardId(null),
  });

  const dropStage = useMutation({
    mutationFn: ({ card, targetStage }) => isOwner
      ? praxisApi.content.action(card.id, 'move', { expected_revision: card.revision, stage: targetStage })
      : praxisApi.content.simpleStage(card.id, { expected_revision: card.revision, stage: targetStage }),
    onMutate: ({ card }) => setBusyCardId(card.id),
    onSuccess: async (_res, { targetStage }) => {
      await qc.invalidateQueries({ queryKey: ['content'] });
      const label = isOwner ? STAGES[targetStage] : SIMPLE_STAGES[targetStage];
      toast.success((isOwner ? 'Peça movida para ' : 'Post movido para ') + label + '.');
    },
    onError: (err) => {
      if (err?.body?.error === 'REVISION_CHANGED') qc.invalidateQueries({ queryKey: ['content'] });
      toast.error(err?.body?.message || 'Essa mudança precisa ser feita dentro da ficha.');
    },
    onSettled: () => setBusyCardId(null),
  });

  const canCreate = !isReadOnly && Boolean(list.data?.can_create);
  const startCreate = canCreate
    ? (date = '') => { creation.reset(); setCreateDate(typeof date === 'string' ? date : ''); setCreating(true); }
    : undefined;

  if (showShowcase || isPlanRequiredError(list.error)) {
    return <BusinessModuleShowcase module="conteudo" />;
  }

  if (list.isPending) return <ConteudoSkeleton />;

  const cards = list.data?.cards;
  const overview = cards && contentOverview(cards, today);
  const monthKey = `${monthYear.year}-${String(monthYear.month).padStart(2, '0')}`;
  const rawMonthLabel = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(monthYear.year, monthYear.month - 1, 1, 12)));
  const monthLabel = rawMonthLabel.charAt(0).toLocaleUpperCase('pt-BR') + rawMonthLabel.slice(1);
  const clientMetrics = cards && contentCalendarMetrics(cards, monthKey, today);

  const searchLower = search.trim().toLocaleLowerCase('pt-BR');
  let visibleCards = cards || [];
  if (searchLower) {
    visibleCards = visibleCards.filter(card => card.title.toLocaleLowerCase('pt-BR').includes(searchLower));
  }
  if (!isOwner && stage) {
    visibleCards = visibleCards.filter(card => simpleStageOf(card.stage) === stage);
  }

  function chooseStageFromHero(next) {
    navigate({ etapa: next });
    const board = document.getElementById('quadro-de-pecas');
    board?.focus({ preventScroll: true });
    board?.scrollIntoView({ block: 'start' });
  }

  function handleBoardDrop(card, targetStage) {
    if (isOwner) {
      if (card.stage === targetStage) return;
      if (['produzido', 'publicado', 'medido'].includes(targetStage)) {
        navigate({ peca: card.id });
        toast.info('Abra a ficha para registrar link ou medição.');
        return;
      }
      dropStage.mutate({ card, targetStage });
    } else {
      if (simpleStageOf(card.stage) === targetStage) return;
      dropStage.mutate({ card, targetStage });
    }
  }

  const viewToggle = (
    <div
      role="group"
      aria-label="Modo de visualização"
      className="inline-flex rounded-full border border-border bg-card/70 p-1"
    >
      {VIEW_MODES.map(item => {
        const Icon = item.icon;
        const active = view === item.id;
        return (
          <button
            key={item.id}
            type="button"
            aria-pressed={active}
            onClick={() => navigate({ visao: item.id }, true)}
            className={cn(
              'inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              active ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <Icon className="size-3.5" aria-hidden />
            {item.label}
          </button>
        );
      })}
    </div>
  );

  // Conta cliente (Business / Demo): calendário visual de posts como visão principal
  if (!isOwner) {
    return <div className="praxis-page min-w-0 space-y-6">
      <PageHero
        kicker="Conteúdo"
        kickerIcon={CalendarDays}
        title="Conteúdo"
        description="Organize seus posts no calendário, acompanhe cada etapa por cor e peça rascunhos à PraxIA."
        action={startCreate && (
          <Button
            className="min-h-11 rounded-full px-4 transition-transform motion-safe:hover:-translate-y-0.5 motion-reduce:transition-none"
            onClick={() => startCreate(today)}
          >
            <Plus aria-hidden />Novo post
          </Button>
        )}
      >
        {clientMetrics ? <ContentClientMetrics metrics={clientMetrics} monthLabel={monthLabel} /> : null}
      </PageHero>

      <section id="quadro-de-pecas" tabIndex={-1} aria-label="Calendário e quadro de posts" className="min-w-0 space-y-4 focus:outline-none">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {viewToggle}
          <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
            <div className="min-w-0 flex-1 sm:max-w-xs">
              <label htmlFor="buscar-posts-cliente" className="sr-only">Buscar posts</label>
              <Input
                id="buscar-posts-cliente"
                type="search"
                placeholder="Buscar posts"
                value={search}
                onChange={event => setSearch(event.target.value)}
                className="h-11 rounded-xl border-border bg-card text-base sm:text-sm"
              />
            </div>
          </div>
        </div>

        {/* Filtro rápido pelas 4 etapas com cor */}
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filtrar por etapa">
          <button
            type="button"
            aria-pressed={!stage}
            onClick={() => navigate({ etapa: null }, true)}
            className={cn(
              'min-h-10 rounded-full border px-3.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              !stage ? 'border-primary/70 bg-primary/15 text-foreground' : 'border-border bg-card/50 text-muted-foreground hover:text-foreground',
            )}
          >
            Todas ({cards?.length || 0})
          </button>
          {Object.entries(SIMPLE_STAGES).map(([key, label]) => {
            const selected = stage === key;
            const count = (cards || []).filter(c => simpleStageOf(c.stage) === key).length;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={selected}
                onClick={() => navigate({ etapa: selected ? null : key }, true)}
                className={cn(
                  'inline-flex min-h-10 items-center gap-2 rounded-full border px-3.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  selected ? 'border-primary/70 bg-primary/15 text-foreground' : 'border-border bg-card/50 text-muted-foreground hover:text-foreground',
                )}
              >
                <span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: simpleStageColor(key) }} />
                {label}
                <span className="tabular-nums opacity-75">{count}</span>
              </button>
            );
          })}
        </div>

        <SectionRead read={buildSectionRead([list])} what="o calendário de conteúdo">
          {list.data && searchLower && visibleCards.length === 0 ? (
            <PraxisEmptyState
              compact
              icon={Search}
              title="Nenhum post para esta busca"
              description="Tente outro título para encontrar o post."
              actionLabel="Limpar busca"
              onAction={() => setSearch('')}
            />
          ) : list.data && view === 'calendario' ? (
            <ContentCalendar
              cards={visibleCards}
              today={today}
              monthYear={monthYear}
              onChangeMonth={setMonthYear}
              weekAnchor={weekAnchor}
              onChangeWeek={setWeekAnchor}
              canEdit={canCreate}
              onOpen={cardId => navigate({ peca: cardId })}
              onCreateOnDate={date => startCreate?.(date)}
              onMoveDate={(card, target_date) => moveDate.mutate({ card, target_date })}
              busyCardId={busyCardId}
              hasFilter={Boolean(stage)}
              onClearFilter={() => navigate({ etapa: null }, true)}
            />
          ) : list.data ? (
            <ContentBoard
              mode="simple"
              cards={cards || []}
              profile=""
              stage={stage}
              chooseStage={nextStage => navigate({ etapa: nextStage }, true)}
              clear={() => navigate({ etapa: null }, true)}
              open={cardId => navigate({ peca: cardId })}
              create={startCreate ? () => startCreate(today) : undefined}
              onDropStage={canCreate ? handleBoardDrop : undefined}
            />
          ) : null}
        </SectionRead>
      </section>

      {id && <PieceDetail key={id} id={id} clientMode isDemo={isDemo} close={() => navigate({ peca: null })}/>}
      {creating && (
        <ContentPanel title="Novo post" description="Escolha o título, o canal e o dia no calendário." close={() => setCreating(false)}>
          <PieceForm
            clientMode
            isDemo={isDemo}
            defaultDate={createDate}
            save={fields => creation.mutate(fields)}
            busy={creation.isPending}
            error={creation.error && (creation.error.body?.message || 'Não foi possível criar o post. Tente novamente.')}
            cancel={() => setCreating(false)}
          />
        </ContentPanel>
      )}
    </div>;
  }

  // Conta legada (João): preserva o estúdio editorial completo e oferece alternância para o Calendário visual.
  return <div className="praxis-page min-w-0 space-y-6">
    <PageHero kicker="Estúdio editorial" kickerIcon={Clapperboard} title="Conteúdo"
      action={startCreate && <Button className="min-h-11 rounded-full px-4 transition-transform motion-safe:hover:-translate-y-0.5 motion-reduce:transition-none" onClick={() => startCreate('')}><Plus aria-hidden/>Nova peça</Button>}>
      {cards?.length > 0 && <>
        <ContentPipeline cards={cards} stage={stage} chooseStage={chooseStageFromHero}/>
        <ContentStats overview={overview} stage={stage} onFilterApproval={chooseStageFromHero}/>
      </>}
    </PageHero>
    {isReadOnly ? <PlanReadOnlyCard requiredPlan="business" moduleLabel="Conteúdo" /> : null}
    <section id="quadro-de-pecas" tabIndex={-1} aria-label="Quadro de peças" className="min-w-0 space-y-4 focus:outline-none">
      <SectionHeading title="Quadro de peças" trailing={viewToggle} />
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Buscar peças"><Input type="search" placeholder="Buscar peças" value={search} onChange={event => setSearch(event.target.value)} className="h-11 rounded-xl border-border bg-card text-base sm:text-sm"/></Field>
        <Field label="Filtrar por perfil"><select className={selectClass} value={profile} onChange={e => navigate({ perfil: e.target.value })}>
          <option value="">Todos os perfis</option>{PROFILES.map(p => <option key={p} value={p}>@{p}</option>)}
        </select></Field>
        <Field label="Filtrar por etapa" className="hidden md:grid"><select className={selectClass} value={stage} onChange={e => navigate({ etapa: e.target.value })}>
          <option value="">Todas as etapas</option>{Object.entries(STAGES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></Field>
      </div>
      <SectionRead read={buildSectionRead([list])} what="o quadro de conteúdo">
        {list.data && searchLower && visibleCards.length === 0 ? <PraxisEmptyState compact icon={Search} title="Nenhuma peça para esta busca"
          description="Tente outro título para encontrar a peça." actionLabel="Limpar busca" onAction={() => setSearch('')}/>
          : list.data && view === 'calendario' ? (
            <ContentCalendar
              cards={stage ? visibleCards.filter(c => c.stage === stage) : visibleCards}
              today={today}
              monthYear={monthYear}
              onChangeMonth={setMonthYear}
              weekAnchor={weekAnchor}
              onChangeWeek={setWeekAnchor}
              canEdit={canCreate}
              onOpen={cardId => navigate({ peca: cardId })}
              onCreateOnDate={date => startCreate?.(date)}
              onMoveDate={(card, target_date) => moveDate.mutate({ card, target_date })}
              busyCardId={busyCardId}
              hasFilter={Boolean(profile || stage)}
              onClearFilter={() => navigate({ perfil: null, etapa: null })}
            />
          ) : list.data && <ContentBoard
            cards={visibleCards}
            profile={profile}
            stage={stage}
            chooseStage={nextStage => navigate({ etapa: nextStage })}
            clear={() => navigate({ perfil: null, etapa: null })}
            open={cardId => navigate({ peca: cardId })}
            create={startCreate ? () => startCreate('') : undefined}
            onDropStage={canCreate ? handleBoardDrop : undefined}
          />}
      </SectionRead>
    </section>
    {cards?.length > 0 && <ContentWeek week={overview.week} open={cardId => navigate({ peca: cardId })}/>}
    {id && <PieceDetail key={id} id={id} isDemo={isDemo} readOnly={isReadOnly} close={() => navigate({ peca: null })}/>}
    {creating && !isReadOnly && <ContentPanel title="Nova peça" description="A peça começa em Ideia, com a Íris." close={() => setCreating(false)}>
      <PieceForm profile={profile} defaultDate={createDate} save={fields => creation.mutate(fields)} busy={creation.isPending}
        error={creation.error && failureMessage(creation.error, 'Não foi possível criar a peça. Tente novamente.')} cancel={() => setCreating(false)}/>
    </ContentPanel>}
  </div>;
}
