import { isDateKey, shiftDay } from './dayStreak.js';

export const DEFAULT_XP_DAILY_CAP = 300;
export const MAX_XP_BACKDATE_DAYS = 2;
export const TASK_XP = 10;
export const HABIT_XP = 10;
export const FOCUS_MIN_SECONDS = 300;
export const FOCUS_STEP_SECONDS = 300;
export const FOCUS_STEP_XP = 5;
export const FOCUS_MAX_XP = 60;

/** Teto diário de XP por conta (padrão 300, configurável por PRAXIS_XP_DAILY_CAP). */
export function resolveXpDailyCap(env = process.env) {
  const raw = env?.PRAXIS_XP_DAILY_CAP;
  if (raw === undefined || raw === null || String(raw).trim() === '') return DEFAULT_XP_DAILY_CAP;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : DEFAULT_XP_DAILY_CAP;
}

/** Limites UTC ('YYYY-MM-DD HH:MM:SS') de um dia civil em America/Fortaleza (UTC-3, sem horário de verão). */
export function dayBoundsUtc(localYmd) {
  return {
    start: `${localYmd} 03:00:00`,
    end: `${shiftDay(localYmd, 1)} 03:00:00`,
  };
}

/**
 * Só pontua evento real dentro da janela: data anterior a `maxPastDays` dias (padrão 2) não pontua.
 * Eventos sem data (ex.: tarefa sem data, conquista, ajuste manual sem data) seguem válidos.
 */
export function isXpEventDateEligible(eventDate, today, { maxPastDays = MAX_XP_BACKDATE_DAYS, allowFuture = false } = {}) {
  if (eventDate === undefined || eventDate === null || eventDate === '') return true;
  const value = String(eventDate).trim();
  if (!isDateKey(value) || !isDateKey(today)) return false;
  const minDate = shiftDay(today, -maxPastDays);
  if (value < minDate) return false;
  if (!allowFuture && value > today) return false;
  return true;
}

/** XP por sessão de foco: exige ao menos 5 min (300 s), 5 XP a cada 5 min completos, até 60 XP por sessão. */
export function focusXpForDuration(durationSeconds) {
  if (!Number.isInteger(durationSeconds) || durationSeconds < FOCUS_MIN_SECONDS) return 0;
  return Math.min(FOCUS_MAX_XP, Math.floor(durationSeconds / FOCUS_STEP_SECONDS) * FOCUS_STEP_XP);
}

/** Soma de XP ganho no dia civil de Fortaleza (eventos ativos, excluindo baseline). */
export function earnedXpOnDay(events, todayYmd) {
  if (!Array.isArray(events) || !isDateKey(todayYmd)) return 0;
  const { start, end } = dayBoundsUtc(todayYmd);
  let total = 0;
  for (const row of events) {
    if (!row || row.reversed_date !== null && row.reversed_date !== undefined) continue;
    if (row.source_type === 'baseline') continue;
    if (typeof row.created_date !== 'string') continue;
    if (row.created_date >= start && row.created_date < end) {
      total += Number(row.amount) || 0;
    }
  }
  return Math.max(0, total);
}

/** Aplica o teto diário ao valor pedido. O que passa do teto vira 0, sem erro. */
export function applyDailyCap(requestedAmount, earnedToday, dailyCap) {
  const req = Math.trunc(Number(requestedAmount) || 0);
  if (req <= 0) return { granted: 0, capped: false };
  const cap = Number.isInteger(dailyCap) && dailyCap >= 0 ? dailyCap : DEFAULT_XP_DAILY_CAP;
  const remaining = Math.max(0, cap - Math.max(0, Number(earnedToday) || 0));
  const granted = Math.min(req, remaining);
  return { granted, capped: granted < req };
}
