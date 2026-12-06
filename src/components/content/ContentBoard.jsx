import React from 'react';
import { CalendarDays, Clapperboard } from 'lucide-react';
import { PraxisEmptyState } from '@/components/layout/PraxisPage';
import { Card } from '@/components/ui/card';
import PillTabs from '@/components/layout/PillTabs';
import { FORMATS, OWNERS } from '@/lib/apiShared/contentVocabulary';
import { boardStages, displayDate, stageColor } from '@/lib/content';

function PieceCard({ card, open }) {
  return <Card className="group min-w-0 overflow-hidden border-border/80 bg-card/90 shadow-elev-1 transition-colors hover:border-primary/35">
    <button type="button" aria-label={card.title} onClick={() => open(card.id)}
      className="flex min-h-36 w-full min-w-0 flex-col justify-between gap-4 border-l-2 p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-safe:transition-transform motion-safe:hover:-translate-y-0.5 motion-reduce:transition-none"
      style={{ borderLeftColor: stageColor(card.stage) }}>
      <span className="block space-y-2">
        <span className="block break-words text-xs font-medium text-muted-foreground">@{card.profile}</span>
        <span className="praxis-card-title block break-words text-base leading-snug">{card.title}</span>
      </span>
      <span className="block space-y-1 text-xs leading-5 text-muted-foreground">
        <span className="block">{FORMATS[card.format]} · {OWNERS[card.owner]}</span>
        <span className="flex items-center gap-1.5 tabular-nums"><CalendarDays aria-hidden className="size-3.5 shrink-0"/>{displayDate(card.target_date)}</span>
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
    <PillTabs className="md:hidden" label="Etapas do conteúdo" items={tabs} value={active.id} onChange={chooseStage} tabId={tabId} panelId="pecas-da-etapa"/>
    <div className="hidden max-w-full overflow-x-auto pb-1 md:block">
      <div className={stage ? 'max-w-sm' : 'grid grid-cols-[repeat(7,minmax(8.75rem,1fr))] gap-2'}>
        {visible.map(group => <section key={group.id} aria-label={group.label} className="min-w-0 space-y-3">
          <div className="flex min-h-11 items-center gap-2 border-b border-border px-1">
            <Dot stage={group.id}/><h3 className="text-sm font-semibold">{group.label}</h3>
            <span className="ml-auto text-xs tabular-nums text-muted-foreground">{group.cards.length}</span>
          </div>
          {group.cards.map(card => <PieceCard key={card.id} card={card} open={open}/>)}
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
    {!cards.length && empty}
  </div>;
}
