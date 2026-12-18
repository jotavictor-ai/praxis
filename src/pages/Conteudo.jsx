import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Clapperboard, Plus, Search } from 'lucide-react';
import { toast } from 'sonner';
import { praxisApi } from '@/api/praxisClient';
import { useAuth } from '@/lib/AuthContext';
import { failureMessage } from '@/lib/apiFailure';
import { getEntitlementAccess } from '@/lib/planAccess';
import { PlanReadOnlyCard } from '@/components/shared/PlanRequiredCard';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PageHero, PraxisEmptyState, SectionHeading } from '@/components/layout/PraxisPage';
import { SectionRead } from '@/components/shared/SectionRead';
import ContentBoard from '@/components/content/ContentBoard';
import ContentPanel, { Field, selectClass } from '@/components/content/ContentPanel';
import PieceForm from '@/components/content/PieceForm';
import PieceDetail from '@/components/content/PieceDetail';
import { ContentPipeline, ContentStats, ContentWeek } from '@/components/content/ContentOverview';
import { PROFILES, STAGES } from '@/lib/apiShared/contentVocabulary';
import { buildSectionRead } from '@/lib/readState';
import { ConteudoSkeleton } from '@/components/layout/PageSkeletons';
import { contentOverview } from '@/lib/content';

export default function Conteudo() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const profile = PROFILES.includes(params.get('perfil')) ? params.get('perfil') : '';
  const stage = Object.hasOwn(STAGES, params.get('etapa')) ? params.get('etapa') : '';
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState('');
  const id = params.get('peca');
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['content', 'list', profile], queryFn: () => praxisApi.content.list({ profile }) });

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
      navigate({ perfil: profile && card.profile, etapa: null }, true);
      setCreating(false);
      toast.success('Peça criada.');
    },
  });
  const isReadOnly = Boolean(list.data?.read_only) || getEntitlementAccess(user, 'content') === 'read_only';
  const start = !isReadOnly && list.data?.can_create ? () => { creation.reset(); setCreating(true); } : undefined;
  if (list.isPending) return <ConteudoSkeleton />;
  const cards = list.data?.cards;
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Fortaleza', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const overview = cards && contentOverview(cards, today);
  const visibleCards = search.trim() && cards
    ? cards.filter(card => card.title.toLocaleLowerCase('pt-BR').includes(search.trim().toLocaleLowerCase('pt-BR')))
    : cards || [];
  function chooseStageFromHero(next) {
    navigate({ etapa: next });
    const board = document.getElementById('quadro-de-pecas');
    board?.focus({ preventScroll: true });
    board?.scrollIntoView({ block: 'start' });
  }
  return <div className="praxis-page min-w-0 space-y-6">
    <PageHero kicker="Estúdio editorial" kickerIcon={Clapperboard} title="Conteúdo"
      description="Acompanhe cada peça da ideia até a publicação."
      action={start && <Button className="min-h-11 rounded-full px-4 transition-transform motion-safe:hover:-translate-y-0.5 motion-reduce:transition-none" onClick={start}><Plus aria-hidden/>Nova peça</Button>}>
      {cards?.length > 0 && <>
        <ContentPipeline cards={cards} stage={stage} chooseStage={chooseStageFromHero}/>
        <ContentStats overview={overview} stage={stage} onFilterApproval={chooseStageFromHero}/>
      </>}
    </PageHero>
    {isReadOnly ? <PlanReadOnlyCard requiredPlan="business" moduleLabel="Conteúdo" /> : null}
    <section id="quadro-de-pecas" tabIndex={-1} aria-label="Quadro de peças" className="min-w-0 space-y-4 focus:outline-none">
      <SectionHeading title="Quadro de peças" trailing={<div className="flex flex-wrap gap-3">
        <Field label="Buscar peças"><Input type="search" placeholder="Buscar peças" value={search} onChange={event => setSearch(event.target.value)} className="h-11 rounded-xl border-border bg-card text-base sm:text-sm"/></Field>
        <Field label="Filtrar por perfil"><select className={selectClass} value={profile} onChange={e => navigate({ perfil: e.target.value })}>
          <option value="">Todos os perfis</option>{PROFILES.map(p => <option key={p} value={p}>@{p}</option>)}
        </select></Field>
        <Field label="Filtrar por etapa" className="hidden md:grid"><select className={selectClass} value={stage} onChange={e => navigate({ etapa: e.target.value })}>
          <option value="">Todas as etapas</option>{Object.entries(STAGES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></Field>
      </div>}/>
      <SectionRead read={buildSectionRead([list])} what="o quadro de conteúdo">
        {list.data && search.trim() && visibleCards.length === 0 ? <PraxisEmptyState compact icon={Search} title="Nenhuma peça para esta busca"
          description="Tente outro título para encontrar a peça." actionLabel="Limpar busca" onAction={() => setSearch('')}/>
          : list.data && <ContentBoard cards={visibleCards} profile={profile} stage={stage}
          chooseStage={id => navigate({ etapa: id })} clear={() => navigate({ perfil: null, etapa: null })}
          open={id => navigate({ peca: id })} create={start}/>}
      </SectionRead>
    </section>
    {cards?.length > 0 && <ContentWeek week={overview.week} open={id => navigate({ peca: id })}/>}
    {id && <PieceDetail key={id} id={id} close={() => navigate({ peca: null })} readOnly={isReadOnly}/>}
    {creating && !isReadOnly && <ContentPanel title="Nova peça" description="A peça começa em Ideia, com a Íris." close={() => setCreating(false)}>
      <PieceForm profile={profile} save={fields => creation.mutate(fields)} busy={creation.isPending}
        error={creation.error && failureMessage(creation.error, 'Não foi possível criar a peça. Tente novamente.')} cancel={() => setCreating(false)}/>
    </ContentPanel>}
  </div>;
}
