import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { ArrowUpRight, Clapperboard, Plus, Search } from 'lucide-react';
import { toast } from 'sonner';
import { praxisApi } from '@/api/praxisClient';
import { Button } from '@/components/ui/button';
import { PageHero, PraxisEmptyState, SectionHeading, StatTile } from '@/components/layout/PraxisPage';
import { SectionRead } from '@/components/shared/SectionRead';
import ContentBoard from '@/components/content/ContentBoard';
import ContentPanel, { selectClass } from '@/components/content/ContentPanel';
import PieceForm from '@/components/content/PieceForm';
import PieceDetail from '@/components/content/PieceDetail';
import { PROFILES, STAGES } from '@/lib/apiShared/contentVocabulary';
import { buildSectionRead } from '@/lib/readState';
import { ConteudoSkeleton } from '@/components/layout/PageSkeletons';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

export default function Conteudo() {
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
  const start = list.data?.can_create ? () => { creation.reset(); setCreating(true); } : undefined;
  if (list.isPending) return <ConteudoSkeleton />;
  const cards = list.data?.cards || [];
  const approvalCards = cards.filter(card => card.stage === 'aprovacao');
  const visibleCards = search.trim()
    ? cards.filter(card => card.title.toLocaleLowerCase('pt-BR').includes(search.trim().toLocaleLowerCase('pt-BR')))
    : cards;
  return <div className="praxis-page min-w-0 space-y-6">
    <PageHero kicker="Fluxo editorial" kickerIcon={Clapperboard} title="Conteúdo" description="Da ideia ao resultado, cada peça no seu lugar."
      action={start && <Button className="min-h-11 rounded-full px-4 transition-transform motion-safe:hover:-translate-y-0.5 motion-reduce:transition-none" onClick={start}><Plus aria-hidden/>Nova peça</Button>}>
      {list.data && <div className="mt-5 grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
        <StatTile emphasis="hero" className="border-primary/25 bg-primary/[0.06] lg:col-span-1" label="Na etapa de aprovação" value={approvalCards.length} period="Peças nessa etapa" />
        <Card className="col-span-2 min-w-0 border-border/80 bg-background/35 shadow-none lg:col-span-1">
          <CardContent className="flex h-full min-w-0 flex-col justify-between gap-3 p-4 sm:p-5">
            <p className="praxis-kicker-row text-primary">Peça em aprovação</p>
            {approvalCards.length ? <>
              <p className="praxis-card-title line-clamp-2 break-words text-lg leading-snug sm:text-xl">{approvalCards[0].title}</p>
              <Button variant="outline" className="min-h-11 w-fit rounded-full" onClick={() => navigate({ peca: approvalCards[0].id })}>
                Abrir peça<ArrowUpRight className="ml-1 size-4" aria-hidden/>
              </Button>
            </> : <p className="text-sm text-muted-foreground">Nenhuma peça nesta etapa.</p>}
          </CardContent>
        </Card>
        <div className="col-span-2 flex flex-wrap gap-x-5 gap-y-2 border-t border-border/70 pt-3 text-xs text-muted-foreground">
          <span><strong className="mr-1 font-display text-base text-foreground tabular-nums">{cards.length}</strong> peças no quadro</span>
          <span><strong className="mr-1 font-display text-base text-foreground tabular-nums">{cards.filter(card => ['publicado', 'medido'].includes(card.stage)).length}</strong> publicadas ou medidas</span>
        </div>
      </div>}
    </PageHero>
    <section aria-label="Quadro de peças" className="min-w-0 space-y-4">
      <SectionHeading title="Quadro de peças" />
      <div className="grid grid-cols-[minmax(0,1fr)_9.5rem] gap-2 md:grid-cols-[minmax(0,1fr)_10rem_10rem]">
        <div className="relative min-w-0">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden/>
          <Input type="search" aria-label="Buscar peças" placeholder="Buscar peças" value={search} onChange={event => setSearch(event.target.value)}
            className="h-11 rounded-xl border-border bg-card pl-10 text-base sm:text-sm" />
        </div>
        <select aria-label="Filtrar por perfil" className={selectClass} value={profile} onChange={e => navigate({ perfil: e.target.value })}>
          <option value="">Todos os perfis</option>{PROFILES.map(p => <option key={p} value={p}>@{p}</option>)}
        </select>
        <select aria-label="Filtrar por etapa" className={selectClass + ' hidden md:block'} value={stage} onChange={e => navigate({ etapa: e.target.value })}>
          <option value="">Todas as etapas</option>{Object.entries(STAGES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </div>
      <SectionRead read={buildSectionRead([list])} what="o quadro de conteúdo">
        {list.data && search.trim() && visibleCards.length === 0 ? <PraxisEmptyState compact icon={Search} title="Nenhuma peça para esta busca"
          description="Tente outro título para encontrar a peça." actionLabel="Limpar busca" onAction={() => setSearch('')}/>
          : list.data && <ContentBoard cards={visibleCards} profile={profile} stage={stage}
          chooseStage={id => navigate({ etapa: id })} clear={() => navigate({ perfil: null, etapa: null })}
          open={id => navigate({ peca: id })} create={start}/>}
      </SectionRead>
    </section>
    {id && <PieceDetail key={id} id={id} close={() => navigate({ peca: null })}/>}
    {creating && <ContentPanel title="Nova peça" description="A peça começa em Ideia, com a Íris." close={() => setCreating(false)}>
      <PieceForm profile={profile} save={fields => creation.mutate(fields)} busy={creation.isPending}
        error={creation.error && (creation.error.body?.message || 'Não foi possível criar a peça. Tente novamente.')} cancel={() => setCreating(false)}/>
    </ContentPanel>}
  </div>;
}
