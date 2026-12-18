export const MAX_SESSION_SECONDS = 12 * 60 * 60;
export const MAX_DAY_SECONDS = 24 * 60 * 60;

const fortalezaParts = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Fortaleza',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function fortalezaClock(instant) {
  const parts = {};
  for (const part of fortalezaParts.formatToParts(instant)) {
    if (part.type !== 'literal') parts[part.type] = part.value;
  }
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const secondsOfDay = Number(parts.hour) * 3600 + Number(parts.minute) * 60 + Number(parts.second);
  return { date, secondsOfDay };
}

/** Divide uma sessão de foco pelos dias civis de Fortaleza quando ela cruza a meia-noite. */
export function splitFocusByFortalezaDay({ startedAt, durationSeconds }) {
  const ms = startedAt instanceof Date ? startedAt.getTime() : Date.parse(String(startedAt));
  if (!Number.isFinite(ms)) return null;
  const total = Math.max(0, Math.floor(Number(durationSeconds) || 0));
  if (total <= 0) return [];
  const { date: startDay, secondsOfDay } = fortalezaClock(new Date(ms));
  const remainingInStartDay = MAX_DAY_SECONDS - secondsOfDay;
  if (total <= remainingInStartDay) {
    return [{ date: startDay, duration_seconds: total }];
  }
  const slices = [];
  if (remainingInStartDay > 0) slices.push({ date: startDay, duration_seconds: remainingInStartDay });
  let rest = total - remainingInStartDay;
  let day = new Date(Date.parse(startDay + 'T12:00:00Z') + 86_400_000).toISOString().slice(0, 10);
  while (rest > 0) {
    const chunk = Math.min(MAX_DAY_SECONDS, rest);
    slices.push({ date: day, duration_seconds: chunk });
    rest -= chunk;
    day = new Date(Date.parse(day + 'T12:00:00Z') + 86_400_000).toISOString().slice(0, 10);
  }
  return slices;
}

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
