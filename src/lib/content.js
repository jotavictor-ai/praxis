import { STAGES } from './apiShared/contentVocabulary.js';

export function boardStages(cards) {
  const groups = Object.entries(STAGES).map(([id, label]) => ({ id, label, cards: [] }));
  const byId = new Map(groups.map(group => [group.id, group]));
  for (const card of cards) byId.get(card.stage)?.cards.push(card);
  return groups;
}

export function stageColor(stage) {
  return Object.hasOwn(STAGES, stage) ? 'hsl(var(--stage-' + stage + '))' : 'hsl(var(--muted-foreground))';
}

export const displayDate = date => date ? date.split('-').reverse().join('/') : 'Sem data alvo';
