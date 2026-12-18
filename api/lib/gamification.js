import { getStreaks, streaksFromLogs } from './habitStreaks.js';
import { StorageError } from '../storage/contract.js';

export const MAX_FEATURED_ACHIEVEMENTS = 3;

export const LEVELS = Object.freeze([
  { level: 1, name: 'Iniciante', xp: 0 },
  { level: 2, name: 'Aprendiz', xp: 100 },
  { level: 3, name: 'Disciplinado', xp: 300 },
  { level: 4, name: 'Focado', xp: 600 },
  { level: 5, name: 'Praticante', xp: 1000 },
  { level: 6, name: 'Disciplinado', xp: 1500 },
  { level: 7, name: 'Lenda da Praxis', xp: 2500 },
  { level: 8, name: 'Constante', xp: 4000 },
  { level: 9, name: 'Estrategista', xp: 5750 },
  { level: 10, name: 'Referência', xp: 7750 },
  { level: 11, name: 'Mestre do Dia', xp: 10000 },
  { level: 12, name: 'Força Diária', xp: 12500 },
  { level: 13, name: 'Inabalável', xp: 15500 },
  { level: 14, name: 'Mentor', xp: 19000 },
  { level: 15, name: 'Guardião', xp: 23000 },
  { level: 16, name: 'Pioneiro', xp: 27500 },
  { level: 17, name: 'Arquiteto', xp: 32500 },
  { level: 18, name: 'Soberano', xp: 38000 },
  { level: 19, name: 'Visionário', xp: 44000 },
  { level: 20, name: 'Ícone da Praxis', xp: 51000 },
]);

export function getLevel(xp) {
  let current = LEVELS[0];
  for (const l of LEVELS) {
    if (xp >= l.xp) current = l;
  }
  const idx = LEVELS.indexOf(current);
  const next = idx < LEVELS.length - 1 ? LEVELS[idx + 1] : null;
  return {
    level: current.level,
    name: current.name,
    current_xp: current.xp,
    next_level_xp: next ? next.xp : null,
  };
}

export function parseFeaturedAchievementIds(raw) {
  if (!raw) return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    const seen = new Set();
    const clean = [];
    for (const item of parsed) {
      if (typeof item !== 'string' || !item.trim() || seen.has(item)) continue;
      seen.add(item);
      clean.push(item);
      if (clean.length >= MAX_FEATURED_ACHIEVEMENTS) break;
    }
    return clean;
  } catch {
    return [];
  }
}

export function validateFeaturedAchievements(requestedIds, achievements) {
  if (!Array.isArray(requestedIds)) {
    return { error: 'Envie uma lista de conquistas para destacar.', code: 'invalid_featured_list' };
  }
  const unique = [];
  const seen = new Set();
  for (const raw of requestedIds) {
    if (typeof raw !== 'string' || !raw.trim()) {
      return { error: 'Identificador de conquista inválido.', code: 'invalid_achievement_id' };
    }
    const id = raw.trim();
    if (seen.has(id)) continue;
    seen.add(id);
    unique.push(id);
  }
  if (unique.length > MAX_FEATURED_ACHIEVEMENTS) {
    return {
      error: `Você pode destacar no máximo ${MAX_FEATURED_ACHIEVEMENTS} conquistas no perfil.`,
      code: 'featured_limit_exceeded',
    };
  }
  const byId = new Map((achievements || []).map((a) => [a.id, a]));
  for (const id of unique) {
    const row = byId.get(id);
    if (!row || !row.unlocked_date) {
      return {
        error: 'Só é possível destacar conquistas que você já desbloqueou.',
        code: 'achievement_not_unlocked',
      };
    }
  }
  return { ok: true, ids: unique };
}

/**
 * Evaluate unlockable achievements. Mutates achievements table when newly unlocked.
 * @param {import('better-sqlite3').Database} db
 * @param {{ getLocalDateString: () => string }} opts
 */
export function checkAchievements(db, { getLocalDateString }) {
  const newlyUnlocked = [];
  const today = new Date().toISOString().split('T')[0];

  const completedTasks = db.prepare("SELECT COUNT(*) as c FROM tasks WHERE status IN ('completed', 'done')").get().c;
  const firstTask = db.prepare("SELECT id, unlocked_date FROM achievements WHERE id = 'first_task'").get();
  if (firstTask && !firstTask.unlocked_date && completedTasks >= 1) {
    db.prepare("UPDATE achievements SET unlocked_date = ? WHERE id = 'first_task'").run(today);
    newlyUnlocked.push(firstTask.id);
  }

  const centurion = db.prepare("SELECT id, unlocked_date FROM achievements WHERE id = 'centurion'").get();
  if (centurion && !centurion.unlocked_date && completedTasks >= 100) {
    db.prepare("UPDATE achievements SET unlocked_date = ? WHERE id = 'centurion'").run(today);
    newlyUnlocked.push(centurion.id);
  }

  const habits = db.prepare("SELECT id FROM habits WHERE status = 'active' AND kind = 'simple'").all();
  const onFire = db.prepare("SELECT id, unlocked_date FROM achievements WHERE id = 'on_fire'").get();
  if (onFire && !onFire.unlocked_date) {
    for (const h of habits) {
      const { current_streak } = getStreaks(db, h.id, getLocalDateString);
      if (current_streak >= 7) {
        db.prepare("UPDATE achievements SET unlocked_date = ? WHERE id = 'on_fire'").run(today);
        newlyUnlocked.push(onFire.id);
        break;
      }
    }
  }

  const diamond = db.prepare("SELECT id, unlocked_date FROM achievements WHERE id = 'diamond'").get();
  if (diamond && !diamond.unlocked_date) {
    for (const h of habits) {
      const { current_streak } = getStreaks(db, h.id, getLocalDateString);
      if (current_streak >= 30) {
        db.prepare("UPDATE achievements SET unlocked_date = ? WHERE id = 'diamond'").run(today);
        newlyUnlocked.push(diamond.id);
        break;
      }
    }
  }

  const totalFocusSeconds = db.prepare("SELECT COALESCE(SUM(duration_seconds), 0) as total FROM focus_sessions").get().total;
  const focusMaster = db.prepare("SELECT id, unlocked_date FROM achievements WHERE id = 'focus_master'").get();
  if (focusMaster && !focusMaster.unlocked_date && totalFocusSeconds >= 36000) {
    db.prepare("UPDATE achievements SET unlocked_date = ? WHERE id = 'focus_master'").run(today);
    newlyUnlocked.push(focusMaster.id);
  }

  const earlyBird = db.prepare("SELECT id, unlocked_date FROM achievements WHERE id = 'early_bird'").get();
  if (earlyBird && !earlyBird.unlocked_date) {
    const morningSequences = [];
    const compounds = db.prepare(`
      SELECT h.id
      FROM habits h
      JOIN rituals r ON h.source = 'ritual_migration:' || r.id
      WHERE h.kind = 'compound' AND h.status = 'active' AND r.time_of_day = 'morning'
    `).all();
    for (const compound of compounds) {
      const childIds = db.prepare(`
        SELECT id FROM habits
        WHERE parent_id = ? AND kind = 'simple'
        ORDER BY position_in_parent IS NULL, position_in_parent ASC, sort_order ASC
      `).all(compound.id).map((row) => row.id);
      morningSequences.push(childIds);
    }

    // One-release compatibility for databases/tests that still have active rows.
    const legacyRows = db.prepare(
      "SELECT habits_order FROM rituals WHERE time_of_day = 'morning' AND status = 'active'",
    ).all();
    for (const row of legacyRows) {
      try {
        const ids = JSON.parse(row.habits_order || '[]');
        if (Array.isArray(ids)) morningSequences.push(ids);
      } catch { /* ignore invalid legacy JSON */ }
    }

    for (const habitIds of morningSequences) {
      if (habitIds.length === 0) continue;
      const allDates = db.prepare(
        `SELECT DISTINCT date FROM habit_logs WHERE habit_id IN (${habitIds.map(() => '?').join(',')}) AND completed = 1`,
      ).all(...habitIds);
      let ritualCompleteDays = 0;
      for (const row of allDates) {
        const done = db.prepare(
          `SELECT COUNT(*) as c FROM habit_logs WHERE habit_id IN (${habitIds.map(() => '?').join(',')}) AND date = ? AND completed = 1`,
        ).all(...habitIds, row.date)[0].c;
        if (done === habitIds.length) ritualCompleteDays++;
      }
      if (ritualCompleteDays >= 5) {
        db.prepare("UPDATE achievements SET unlocked_date = ? WHERE id = 'early_bird'").run(today);
        newlyUnlocked.push(earlyBird.id);
        break;
      }
    }
  }

  const balanced = db.prepare("SELECT id, unlocked_date FROM achievements WHERE id = 'balanced'").get();
  if (balanced && !balanced.unlocked_date) {
    const wellnessDates = db.prepare("SELECT DISTINCT date FROM wellness_checks ORDER BY date DESC").all().map(r => r.date);
    if (wellnessDates.length >= 7) {
      let streak = 1;
      for (let i = 1; i < wellnessDates.length; i++) {
        const prev = new Date(wellnessDates[i - 1] + 'T00:00:00');
        const curr = new Date(wellnessDates[i] + 'T00:00:00');
        const diff = Math.round((prev - curr) / (1000 * 60 * 60 * 24));
        if (diff === 1) {
          streak++;
          if (streak >= 7) break;
        } else {
          streak = 1;
        }
      }
      if (streak >= 7) {
        db.prepare("UPDATE achievements SET unlocked_date = ? WHERE id = 'balanced'").run(today);
        newlyUnlocked.push(balanced.id);
      }
    }
  }

  const creator = db.prepare("SELECT id, unlocked_date FROM achievements WHERE id = 'creator'").get();
  if (creator && !creator.unlocked_date) {
    const jotavCount = db.prepare("SELECT COUNT(*) as c FROM tasks WHERE category = 'jotav_fit'").get().c;
    if (jotavCount >= 10) {
      db.prepare("UPDATE achievements SET unlocked_date = ? WHERE id = 'creator'").run(today);
      newlyUnlocked.push(creator.id);
    }
  }

  if (newlyUnlocked.length === 0) return [];
  return db.prepare(
    `SELECT * FROM achievements WHERE id IN (${newlyUnlocked.map(() => '?').join(',')})`,
  ).all(...newlyUnlocked);
}

/** Id de hábito de uma sequência (rituais antigos em JSON): texto ou nulo; o resto o SQLite converteria. */
function sequenceIds(ids) {
  for (const id of ids) {
    if (id !== null && typeof id !== 'string') {
      throw new StorageError('sqlite_coercion_unsupported', `sqlite_coercion_unsupported: id ${typeof id} em habits_order`);
    }
  }
  return ids;
}

/**
 * Decide quais conquistas desbloquear, na mesma ordem e com as mesmas regras de checkAchievements,
 * a partir de fatos já lidos (sem banco). Pura.
 *
 * - `facts`: o que storage.achievementFacts.load() devolve (contagens, hábitos simples ativos com seus
 *   registros, sequências matinais, registros concluídos, datas de bem-estar).
 * - `achievements`: linhas da tabela; só conta quem existe e ainda não tem `unlocked_date`.
 * Devolve os ids na ordem em que a regra antiga os desbloqueava.
 *
 * Diferença intencional: `habits_order` de ritual antigo com id que não seja texto (número, objeto) vira
 * `sqlite_coercion_unsupported`; nenhum dado real guarda isso.
 */
export function pendingAchievements(facts, achievements, { getLocalDateString }) {
  const byId = new Map(achievements.map((a) => [a.id, a]));
  const locked = (id) => { const a = byId.get(id); return Boolean(a) && !a.unlocked_date; };
  const found = [];

  if (locked('first_task') && facts.completedTasks >= 1) found.push('first_task');
  if (locked('centurion') && facts.completedTasks >= 100) found.push('centurion');

  const streakOf = (habit) => streaksFromLogs(habit.logs, getLocalDateString).current_streak;
  for (const [id, days] of [['on_fire', 7], ['diamond', 30]]) {
    if (locked(id) && facts.activeSimpleHabits.some((habit) => streakOf(habit) >= days)) found.push(id);
  }

  if (locked('focus_master') && facts.focusTotal >= 36000) found.push('focus_master');

  if (locked('early_bird')) {
    const sequences = facts.morningCompounds.map((compound) => compound.childIds);
    for (const raw of facts.legacyMorningOrders) {
      try {
        const ids = JSON.parse(raw || '[]');
        if (Array.isArray(ids)) sequences.push(ids);
      } catch { /* ignore invalid legacy JSON */ }
    }
    const completedOn = (habitIds) => {
      const members = new Set(habitIds), perDate = new Map();
      for (const log of facts.completedLogs) if (members.has(log.habit_id)) perDate.set(log.date, (perDate.get(log.date) || 0) + 1);
      return perDate;
    };
    for (const habitIds of sequences) {
      if (habitIds.length === 0) continue;
      let ritualCompleteDays = 0;
      for (const done of completedOn(sequenceIds(habitIds)).values()) if (done === habitIds.length) ritualCompleteDays += 1;
      if (ritualCompleteDays >= 5) { found.push('early_bird'); break; }
    }
  }

  if (locked('balanced')) {
    const dates = facts.wellnessDates;
    if (dates.length >= 7) {
      let streak = 1;
      for (let i = 1; i < dates.length; i += 1) {
        const prev = new Date(`${dates[i - 1]}T00:00:00`);
        const curr = new Date(`${dates[i]}T00:00:00`);
        const diff = Math.round((prev - curr) / (1000 * 60 * 60 * 24));
        if (diff === 1) {
          streak += 1;
          if (streak >= 7) break;
        } else {
          streak = 1;
        }
      }
      if (streak >= 7) found.push('balanced');
    }
  }

  if (locked('creator') && facts.jotavTasks >= 10) found.push('creator');
  return found;
}
