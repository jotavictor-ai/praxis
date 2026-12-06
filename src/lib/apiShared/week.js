import { fortalezaDay, shiftDay } from './dayStreak.js';

/** Segunda-feira da data civil indicada, ou da semana atual de Fortaleza. */
export function mondayOf(dateStr) {
  const d = new Date(`${dateStr || fortalezaDay(new Date())}T12:00:00Z`);
  const day = d.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diff);
  return d.toISOString().split('T')[0];
}

/** Limites inclusivos a partir de uma data civil de Fortaleza. */
export function reviewRange(period, date) {
  if (period === 'week') {
    const start = mondayOf(date);
    return { start, end: shiftDay(start, 6) };
  }
  const start = date.slice(0, 7) + '-01';
  const end = new Date(start + 'T12:00:00Z');
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  return { start, end: end.toISOString().slice(0, 10) };
}
