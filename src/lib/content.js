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

export function contentOverview(cards, today) {
  const week = Array.from({ length: 7 }, (_, offset) => {
    const date = new Date(`${today}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + offset);
    const key = date.toISOString().slice(0, 10);
    return { date: key, cards: cards.filter(card => card.target_date === key) };
  });
  return {
    approval: cards.filter(card => card.stage === 'aprovacao').length,
    inProgress: cards.filter(card => !['publicado', 'medido'].includes(card.stage)).length,
    published: cards.filter(card => ['publicado', 'medido'].includes(card.stage)).length,
    week,
  };
}
