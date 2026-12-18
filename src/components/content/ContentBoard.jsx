import React, { useState } from 'react';
import { CalendarDays, Clapperboard } from 'lucide-react';
import { PraxisEmptyState } from '@/components/layout/PraxisPage';
import PillTabs from '@/components/layout/PillTabs';
import { Card } from '@/components/ui/card';
import { FORMATS, OWNERS } from '@/lib/apiShared/contentVocabulary';
import { boardStages, displayDate, simpleBoardStages, simpleStageColor, simpleStageMeta, stageColor } from '@/lib/content';
import { cn } from '@/lib/utils';

function PieceCard({ card, open, simple, draggable, onDragStart, onDragEnd }) {
  const meta = simple ? simpleStageMeta(card.stage) : null;
  const cover = simple ? meta.color : stageColor(card.stage);
  return <Card
    draggable={draggable}
    onDragStart={draggable ? (e => onDragStart(e, card)) : undefined}
    onDragEnd={draggable ? onDragEnd : undefined}
    data-testid={`board-card-${card.id}`}
    data-simple-stage={simple ? meta.id : undefined}
    className={cn(
      'min-w-0 overflow-hidden p-0 transition-[border-color,transform] duration-200 hover:border-foreground/30 motion-safe:hover:-translate-y-0.5 motion-reduce:transition-none',
      draggable && 'cursor-grab active:cursor-grabbing',
    )}
  >
    <button type="button" aria-label={card.title} onClick={() => open(card.id)}
      className="block min-h-11 w-full min-w-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
      <span data-testid="piece-cover" aria-hidden className="relative flex h-24 w-full flex-col justify-between overflow-hidden border-b border-border p-3 sm:h-28"
        style={{ backgroundImage: `linear-gradient(145deg, hsl(var(--card)) 10%, ${cover} 240%)` }}>
        <span className="relative z-10 flex items-start justify-between gap-1">
          <span className="max-w-[65%] truncate rounded-full border border-white/15 bg-background/35 px-2 py-1 text-[10px] font-medium text-foreground">
            {simple ? card.profile : '@' + card.profile}
          </span>
          <span className="rounded-full border border-white/15 bg-background/35 px-2 py-1 text-[10px] font-medium text-foreground">{FORMATS[card.format]}</span>
        </span>
        <span className="absolute -bottom-9 right-2 size-28 rotate-[-18deg] rounded-[28px] border border-white/15 bg-white/[0.04]"/>
        <span className="absolute -bottom-4 right-9 size-20 rotate-[-18deg] rounded-[20px] border border-white/20 bg-white/[0.05]"/>
        <span className="relative z-10 font-display text-lg font-semibold tracking-tight text-foreground/90">
          {simple ? meta.label.toUpperCase() : card.format === 'carrossel' ? 'SÉRIE' : card.format === 'reels' ? 'VÍDEO' : 'EDITORIAL'}
        </span>
      </span>
      <span className="block space-y-3 p-3">
        <span className="praxis-card-title block break-words text-sm leading-snug sm:text-base">{card.title}</span>
        <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-border pt-2 text-xs text-muted-foreground">
          <span>{simple ? FORMATS[card.format] : `${FORMATS[card.format]} · ${OWNERS[card.owner]}`}</span>
          <span className="inline-flex items-center gap-1 tabular-nums"><CalendarDays aria-hidden className="size-3.5 shrink-0"/>{displayDate(card.target_date)}</span>
        </span>
      </span>
    </button>
  </Card>;
}

const tabId = id => 'etapa-conteudo-' + id;
function Dot({ color }) {
  return <span aria-hidden className="inline-block size-2 shrink-0 rounded-full" style={{ backgroundColor: color }}/>;
}

export default function ContentBoard({
  cards,
  profile,
  stage,
  chooseStage,
  clear,
  open,
  create,
  mode = 'editorial',
  onDropStage,
}) {
  const simple = mode === 'simple';
  const [draggingId, setDraggingId] = useState(null);
  const [dropStage, setDropStage] = useState(null);

  const groups = simple
    ? simpleBoardStages(cards)
    : boardStages(cards).map(g => ({ ...g, color: stageColor(g.id) }));
  const active = groups.find(g => g.id === stage) || groups[0];
  const visible = stage ? [active] : groups;
  const tabs = groups.map(g => ({
    id: g.id,
    label: <><Dot color={g.color}/>{g.label}<span className="tabular-nums">{g.cards.length}</span></>,
  }));
  const hasFilter = Boolean(profile || stage);
  const firstStep = create
    ? (simple ? 'Crie seu primeiro post para organizar a semana.' : 'Crie uma ideia para acompanhar a peça até a publicação.')
    : 'As peças aparecem aqui quando a equipe registra uma ideia.';
  const empty = <PraxisEmptyState compact icon={Clapperboard} tone={hasFilter ? 'neutral' : 'gold'}
    title={hasFilter ? (simple ? 'Nenhum post neste filtro' : 'Nenhuma peça neste filtro') : 'Seu quadro ainda está vazio'}
    description={hasFilter ? 'Você pode consultar outro filtro ou etapa.' : firstStep}
    actionLabel={hasFilter ? 'Limpar filtros' : (simple ? 'Criar primeiro post' : 'Criar a primeira peça')}
    onAction={hasFilter ? clear : create}/>;

  const cardById = new Map(cards.map(c => [c.id, c]));
  const canDrag = Boolean(onDropStage);

  function handleDragStart(event, card) {
    setDraggingId(card.id);
    event.dataTransfer.setData('text/plain', card.id);
    event.dataTransfer.effectAllowed = 'move';
  }

  function handleDragEnd() {
    setDraggingId(null);
    setDropStage(null);
  }

  function handleDragOver(event, targetStage) {
    if (!canDrag) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (dropStage !== targetStage) setDropStage(targetStage);
  }

  function handleDrop(event, targetStage) {
    event.preventDefault();
    const id = event.dataTransfer.getData('text/plain') || draggingId;
    setDraggingId(null);
    setDropStage(null);
    if (!id || !onDropStage) return;
    const card = cardById.get(id);
    if (!card) return;
    onDropStage(card, targetStage);
  }

  return <div className="min-w-0 space-y-4">
    {!cards.length && empty}
    <PillTabs className="md:hidden" label="Etapas do conteúdo" items={tabs} value={active.id} onChange={chooseStage} tabId={tabId} panelId="pecas-da-etapa"/>
    <div className="praxis-hide-scrollbar hidden max-w-full overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:block">
      <div className={stage ? 'space-y-3' : simple ? 'grid grid-cols-4 items-start gap-3' : 'grid grid-cols-[repeat(7,minmax(9rem,1fr))] items-start gap-2'}>
        {visible.map(group => {
          const isOver = dropStage === group.id;
          return <section
            key={group.id}
            aria-label={group.label}
            data-testid={`board-stage-${group.id}`}
            onDragOver={e => handleDragOver(e, group.id)}
            onDragLeave={() => { if (dropStage === group.id) setDropStage(null); }}
            onDrop={e => handleDrop(e, group.id)}
            className={cn(
              'min-w-0 space-y-3 rounded-xl transition-colors',
              isOver && 'bg-primary/[0.08] ring-1 ring-inset ring-primary/45',
            )}
          >
            <div className="flex min-h-11 items-center gap-2 border-b border-border px-1" style={{ borderBottomColor: group.color || simpleStageColor(group.id) }}>
              <Dot color={group.color}/><h3 className="text-sm font-semibold">{group.label}</h3>
              <span className="ml-auto text-xs tabular-nums text-muted-foreground">{group.cards.length}</span>
            </div>
            <div className={stage ? 'grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3' : 'min-h-[120px] space-y-3'}>
              {group.cards.map(card => <PieceCard
                key={card.id}
                card={card}
                open={open}
                simple={simple}
                draggable={canDrag}
                onDragStart={handleDragStart}
                onDragEnd={handleDragEnd}
              />)}
            </div>
          </section>;
        })}
      </div>
      {cards.length > 0 && stage && !active.cards.length && <div className="mt-4">{empty}</div>}
    </div>
    <div role="tabpanel" id="pecas-da-etapa" aria-labelledby={tabId(active.id)} className="space-y-3 md:hidden">
      {active.cards.map(card => <PieceCard key={card.id} card={card} open={open} simple={simple}/>)}
      {cards.length > 0 && !active.cards.length && <PraxisEmptyState compact title={'Nenhum post em ' + active.label}
        description="Escolha outra etapa para ver onde seus posts estão." actionLabel="Ver etapa com posts"
        onAction={() => chooseStage(groups.find(g => g.cards.length).id)}/>}
    </div>
  </div>;
}
