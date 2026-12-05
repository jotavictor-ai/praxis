export const MAX_SESSION_SECONDS = 12 * 60 * 60;
export const MAX_DAY_SECONDS = 24 * 60 * 60;

/** Distribui o tempo disponível na ordem das sessões, sem alterar as linhas históricas. */
export function cappedFocusRows(rows) {
  const used = new Map();
  return rows.map(row => {
    const date = row.date || row.created_date?.slice(0, 10);
    const before = used.get(date) || 0;
    const seconds = Math.min(MAX_DAY_SECONDS - before, Math.max(0, Number(row.duration_seconds) || 0));
    used.set(date, before + seconds);
    return { ...row, duration_seconds: row.duration_seconds == null ? null : seconds };
  });
}

export function sumFocusDays(days) {
  return days.reduce((sum, day) => ({
    sessions: sum.sessions + day.sessions,
    total_seconds: sum.total_seconds + day.total_seconds,
  }), { sessions: 0, total_seconds: 0 });
}
