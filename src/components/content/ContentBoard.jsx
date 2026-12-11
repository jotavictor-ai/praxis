import React from 'react';
import { CalendarDays, Clapperboard } from 'lucide-react';
import { PraxisEmptyState } from '@/components/layout/PraxisPage';
import PillTabs from '@/components/layout/PillTabs';
import { Card } from '@/components/ui/card';
import { FORMATS, OWNERS } from '@/lib/apiShared/contentVocabulary';
import { boardStages, displayDate, stageColor } from '@/lib/content';

function PieceCard({ card, open }) {
  const cover = stageColor(card.stage);
  return <Card className="min-w-0 overflow-hidden p-0 transition-[border-color,transform] duration-200 hover:border-foreground/30 motion-safe:hover:-translate-y-0.5 motion-reduce:transition-none">
    <button type="button" aria-label={card.title} onClick={() => open(card.id)}
      className="block min-h-11 w-full min-w-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
      <span data-testid="piece-cover" aria-hidden className="relative flex h-24 w-full flex-col justify-between overflow-hidden border-b border-border p-3 sm:h-28"
        style={{ backgroundImage: `linear-gradient(145deg, hsl(var(--card)) 10%, ${cover} 240%)` }}>
        <span className="relative z-10 flex items-start justify-between gap-1">
          <span className="max-w-[65%] truncate rounded-full border border-white/15 bg-background/35 px-2 py-1 text-[10px] font-medium text-foreground">@{card.profile}</span>
          <span className="rounded-full border border-white/15 bg-background/35 px-2 py-1 text-[10px] font-medium text-foreground">{FORMATS[card.format]}</span>
        </span>
        <span className="absolute -bottom-9 right-2 size-28 rotate-[-18deg] rounded-[28px] border border-white/15 bg-white/[0.04]"/>
        <span className="absolute -bottom-4 right-9 size-20 rotate-[-18deg] rounded-[20px] border border-white/20 bg-white/[0.05]"/>
        <span className="relative z-10 font-display text-lg font-semibold tracking-tight text-foreground/90">{card.format === 'carrossel' ? 'SÉRIE' : card.format === 'reels' ? 'VÍDEO' : 'EDITORIAL'}</span>
      </span>
      <span className="block space-y-3 p-3">
        <span className="praxis-card-title block break-words text-sm leading-snug sm:text-base">{card.title}</span>
        <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-border pt-2 text-xs text-muted-foreground">
          <span>{FORMATS[card.format]} · {OWNERS[card.owner]}</span>
          <span className="inline-flex items-center gap-1 tabular-nums"><CalendarDays aria-hidden className="size-3.5 shrink-0"/>{displayDate(card.target_date)}</span>
        </span>
      </span>
    </button>
  </Card>;
}

const tabId = id => 'etapa-conteudo-' + id;
function Dot({ stage }) {
  return <span aria-hidden className="inline-block size-2 shrink-0 rounded-full" style={{ backgroundColor: stageColor(stage) }}/>;
}

export default function ContentBoard({ cards, profile, stage, chooseStage, clear, open, create }) {
  const groups = boardStages(cards);
  const active = groups.find(g => g.id === stage) || groups[0];
  const visible = stage ? [active] : groups;
  const tabs = groups.map(g => ({ id: g.id, label: <><Dot stage={g.id}/>{g.label}<span className="tabular-nums">{g.cards.length}</span></> }));
  const hasFilter = Boolean(profile || stage);
  const firstStep = create ? 'Crie uma ideia para acompanhar a peça até a publicação.' : 'As peças aparecem aqui quando a equipe registra uma ideia.';
  const empty = <PraxisEmptyState compact icon={Clapperboard} tone={hasFilter ? 'neutral' : 'gold'}
    title={hasFilter ? 'Nenhuma peça neste filtro' : 'Seu quadro ainda está vazio'}
    description={hasFilter ? 'Você pode consultar outro perfil ou outra etapa.' : firstStep}
    actionLabel={hasFilter ? 'Limpar filtros' : 'Criar a primeira peça'} onAction={hasFilter ? clear : create}/>;
  return <div className="min-w-0 space-y-4">
    {!cards.length && empty}
    <PillTabs className="md:hidden" label="Etapas do conteúdo" items={tabs} value={active.id} onChange={chooseStage} tabId={tabId} panelId="pecas-da-etapa"/>
    <div className="hidden max-w-full overflow-x-auto pb-1 md:block">
      <div className={stage ? 'space-y-3' : 'grid grid-cols-[repeat(7,minmax(9rem,1fr))] items-start gap-2'}>
        {visible.map(group => <section key={group.id} aria-label={group.label} className="min-w-0 space-y-3">
          <div className="flex min-h-11 items-center gap-2 border-b border-border px-1" style={{ borderBottomColor: stageColor(group.id) }}>
            <Dot stage={group.id}/><h3 className="text-sm font-semibold">{group.label}</h3>
            <span className="ml-auto text-xs tabular-nums text-muted-foreground">{group.cards.length}</span>
          </div>
          <div className={stage ? 'grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3' : 'space-y-3'}>
            {group.cards.map(card => <PieceCard key={card.id} card={card} open={open}/>)}
          </div>
        </section>)}
      </div>
      {cards.length > 0 && stage && !active.cards.length && <div className="mt-4">{empty}</div>}
    </div>
    <div role="tabpanel" id="pecas-da-etapa" aria-labelledby={tabId(active.id)} className="space-y-3 md:hidden">
      {active.cards.map(card => <PieceCard key={card.id} card={card} open={open}/>)}
      {cards.length > 0 && !active.cards.length && <PraxisEmptyState compact title={'Nenhuma peça em ' + active.label}
        description="Escolha outra etapa para ver onde as peças estão." actionLabel="Ver etapa com peças"
        onAction={() => chooseStage(groups.find(g => g.cards.length).id)}/>}
    </div>
  </div>;
}
