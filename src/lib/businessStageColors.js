import { STAGES } from './business.js';

export const STAGE_COLORS = Object.freeze(Object.fromEntries(
  STAGES.map((stage) => [stage, `hsl(var(--stage-${stage}))`]),
));

export function stageColor(stage) {
  return Object.hasOwn(STAGE_COLORS, stage) ? STAGE_COLORS[stage] : 'hsl(var(--muted-foreground))';
}
