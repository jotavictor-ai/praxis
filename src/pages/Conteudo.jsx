import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Clapperboard, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { praxisApi } from '@/api/praxisClient';
import { Button } from '@/components/ui/button';
import { PageHero, SectionHeading, StatGrid, StatTile } from '@/components/layout/PraxisPage';
import { SectionRead } from '@/components/shared/SectionRead';
import ContentBoard from '@/components/content/ContentBoard';
import ContentPanel, { Field, selectClass } from '@/components/content/ContentPanel';
import PieceForm from '@/components/content/PieceForm';
import PieceDetail from '@/components/content/PieceDetail';
import { PROFILES, STAGES } from '@/lib/apiShared/contentVocabulary';
import { buildSectionRead } from '@/lib/readState';
import { ConteudoSkeleton } from '@/components/layout/PageSkeletons';

export default function Conteudo() {
  const [params, setParams] = useSearchParams();
  const profile = PROFILES.includes(params.get('perfil')) ? params.get('perfil') : '';
  const stage = Object.hasOwn(STAGES, params.get('etapa')) ? params.get('etapa') : '';
  const [creating, setCreating] = useState(false);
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
  const approvalCount = list.data?.cards?.filter(card => card.stage === 'aprovacao').length;
  return <div className="praxis-page min-w-0 space-y-6">
    <PageHero kicker="Fluxo editorial" kickerIcon={Clapperboard} title="Conteúdo" description="Acompanhe as peças de cada perfil e revise o que precisa da sua aprovação."
      action={start && <Button className="min-h-11 rounded-full px-4 transition-transform motion-safe:hover:-translate-y-0.5 motion-reduce:transition-none" onClick={start}><Plus aria-hidden/>Nova peça</Button>}>
      {approvalCount !== undefined && <StatGrid className="sm:grid-cols-2">
        <StatTile emphasis="hero" label="Para aprovar" value={approvalCount} period="Peças aguardando sua revisão" />
      </StatGrid>}
    </PageHero>
    <section aria-label="Quadro de peças" className="min-w-0 space-y-4">
      <SectionHeading title="Quadro de peças" trailing={<div className="flex flex-wrap gap-3">
        <Field label="Filtrar por perfil"><select className={selectClass} value={profile} onChange={e => navigate({ perfil: e.target.value })}>
          <option value="">Todos os perfis</option>{PROFILES.map(p => <option key={p} value={p}>@{p}</option>)}
        </select></Field>
        <Field label="Filtrar por etapa" className="hidden md:grid"><select className={selectClass} value={stage} onChange={e => navigate({ etapa: e.target.value })}>
          <option value="">Todas as etapas</option>{Object.entries(STAGES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></Field>
      </div>}/>
      <SectionRead read={buildSectionRead([list])} what="o quadro de conteúdo">
        {list.data && <ContentBoard cards={list.data.cards} profile={profile} stage={stage}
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
