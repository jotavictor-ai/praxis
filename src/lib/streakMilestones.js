import { DAY_MILESTONES } from './apiShared/dayStreak.js';
import { activeAccount } from './accountScope.js';

export const CORE_MILESTONES = Object.freeze([1, 3, 7, 14, 30, 100]);

const STORAGE_PREFIX = 'praxis:streak-celebrated:';

export function nextMilestoneCopy(daysRemaining) {
  if (daysRemaining == null || !Number.isFinite(daysRemaining) || daysRemaining <= 0) return '';
  return daysRemaining === 1 ? 'Falta 1 dia' : `Faltam ${daysRemaining} dias`;
}

export function milestoneCelebrationTitle(milestone) {
  return milestone === 1
    ? 'Primeiro dia fechado na sequência'
    : `Marco de ${milestone} dias seguidos`;
}

export function milestoneCelebrationSubtitle(milestone) {
  if (milestone === 1) return 'Você fechou o primeiro dia da trilha. Amanhã continua.';
  if (milestone === 3) return 'Três dias seguidos. O ritmo começou a firmar.';
  if (milestone === 7) return 'Uma semana inteira mantida com consistência.';
  if (milestone === 14) return 'Duas semanas seguidas. A rotina já sustenta o passo.';
  if (milestone === 30) return 'Um mês inteiro de constância na Praxis.';
  if (milestone >= 100) return `${milestone} dias seguidos. Constância rara.`;
  return 'Novo marco alcançado na sua trilha.';
}

/**
 * Decide qual marco celebrar agora (no máximo um, o maior atingido, uma única vez).
 * - Transição ao vivo (`previousCurrent < m <= current`): celebra `m` se ainda não celebrado.
 * - Abertura já no dia fechado exatamente sobre um marco (`todayClosed && milestones.includes(current)`):
 *   celebra `current` se ainda não celebrado.
 */
export function resolveMilestoneCelebration({
  current,
  previousCurrent = null,
  todayClosed = false,
  milestones = DAY_MILESTONES,
  celebrated = [],
}) {
  if (!Number.isFinite(current) || current <= 0) return null;
  const done = new Set(celebrated);
  const sorted = [...milestones].filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);

  if (previousCurrent !== null && Number.isFinite(previousCurrent) && current > previousCurrent) {
    const crossed = sorted.filter((m) => m > previousCurrent && m <= current && !done.has(m));
    return crossed.at(-1) ?? null;
  }

  if (todayClosed && sorted.includes(current) && !done.has(current)) {
    return current;
  }

  return null;
}

export function createMilestoneMemory({ storage = typeof window !== 'undefined' ? window.localStorage : null, account = null } = {}) {
  const key = () => {
    const scope = account ?? activeAccount();
    return scope ? `${STORAGE_PREFIX}${scope}` : `${STORAGE_PREFIX}default`;
  };

  function read() {
    if (!storage) return [];
    try {
      const raw = storage.getItem(key());
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((n) => Number.isFinite(Number(n))).map(Number) : [];
    } catch {
      return [];
    }
  }

  function claim(milestone) {
    if (!Number.isFinite(milestone)) return false;
    const current = read();
    if (current.includes(milestone)) return false;
    const next = [...new Set([...current, milestone])].sort((a, b) => a - b);
    try {
      storage?.setItem(key(), JSON.stringify(next));
    } catch {
      /* ignore storage quota */
    }
    return true;
  }

  return { read, claim };
}
