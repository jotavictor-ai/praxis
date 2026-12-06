import { fortalezaDay } from './dayStreak.js';

/** Segunda-feira da data civil indicada, ou da semana atual de Fortaleza. */
export function mondayOf(dateStr) {
  const d = new Date(`${dateStr || fortalezaDay(new Date())}T12:00:00Z`);
  const day = d.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diff);
  return d.toISOString().split('T')[0];
}
