/**
 * Temporada mensal com ranking opt-in (Fase E, Unidade 5).
 *
 * - Temporada = mês do calendário em America/Fortaleza (UTC-3, sem horário de verão).
 * - Só aparece quem entrou explicitamente (`join`); sair apaga a linha e libera o apelido.
 * - Tabela de controle `praxis_ranking_entries` guarda apenas a projeção pública mínima:
 *   apelido, nível, moldura e XP da temporada. Nenhuma outra conta lê o banco de terceiros.
 */
import { fortalezaDay, isDateKey } from './dayStreak.js';
import { getLevel } from './gamification.js';
import { DEFAULT_EQUIPPED, getShopItem } from './shopCatalog.js';
import { resolveXpDailyCap } from './xpRules.js';

const MONTHS_PT = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

const NICKNAME_MIN = 3;
const NICKNAME_MAX = 20;
// PCE-1 (Argos): só letras latinas (com acento), 0-9, espaço e . _ ' -. Bloqueia caracteres invisíveis
// (U+3164 e afins) e letras de outros alfabetos que imitam as latinas (o cirílico).
const NICKNAME_ALLOWED = /^[\p{Script=Latin}0-9 ._'-]+$/u;
const INVISIBLE = /[\p{Cf}\p{Zl}\p{Zp}\u115F\u1160\u3164\uFFA0\u2800]/u;

/** Forma de comparação: sem acento e sem diferença de maiúscula ("João" = "joao"). */
export function nicknameNorm(clean) {
  return clean.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');
}
const TOP_LIMIT = 20;

export function seasonKeyOf(localYmd) {
  if (!isDateKey(localYmd)) return null;
  return localYmd.slice(0, 7);
}

export function seasonLabelPt(seasonKey) {
  const match = String(seasonKey || '').match(/^(\d{4})-(\d{2})$/);
  if (!match) return String(seasonKey || '');
  const year = Number(match[1]);
  const monthIdx = Number(match[2]) - 1;
  const monthName = MONTHS_PT[monthIdx] || match[2];
  return `${monthName} de ${year}`;
}

/** Limites UTC ('YYYY-MM-DD HH:MM:SS') do mês civil em America/Fortaleza. */
export function seasonBoundsUtc(seasonKey) {
  const match = String(seasonKey || '').match(/^(\d{4})-(\d{2})$/);
  if (!match) throw new Error(`Temporada inválida: ${seasonKey}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const pad2 = (n) => String(n).padStart(2, '0');
  return {
    start: `${year}-${pad2(month)}-01 03:00:00`,
    end: `${nextYear}-${pad2(nextMonth)}-01 03:00:00`,
  };
}

/**
 * Soma de XP ativo da temporada (excluindo baseline), aplicando o teto diário por dia civil de Fortaleza
 * como segunda linha de defesa.
 */
export function seasonXpFromEvents(events, seasonKey, dailyCap = resolveXpDailyCap()) {
  if (!Array.isArray(events) || !seasonKey) return 0;
  const { start, end } = seasonBoundsUtc(seasonKey);
  const cap = Number.isInteger(dailyCap) && dailyCap >= 0 ? dailyCap : resolveXpDailyCap();
  const byDay = new Map();
  for (const row of events) {
    if (!row || (row.reversed_date !== null && row.reversed_date !== undefined)) continue;
    // PCE-3 (Argos): XP manual não vale ponto de ranking (não é atividade).
    if (row.source_type === 'baseline' || row.source_type === 'manual') continue;
    if (typeof row.created_date !== 'string') continue;
    if (row.created_date < start || row.created_date >= end) continue;
    const parsed = new Date(`${row.created_date.replace(' ', 'T')}Z`);
    if (Number.isNaN(parsed.getTime())) continue;
    const day = fortalezaDay(parsed);
    byDay.set(day, (byDay.get(day) || 0) + (Number(row.amount) || 0));
  }
  let total = 0;
  for (const rawDayXp of byDay.values()) {
    total += Math.min(cap, Math.max(0, rawDayXp));
  }
  return total;
}

export function validateRankingNickname(raw) {
  if (typeof raw !== 'string') {
    return { ok: false, code: 'nickname_invalid', error: 'Escolha um apelido entre 3 e 20 caracteres.' };
  }
  if (INVISIBLE.test(raw)) {
    return { ok: false, code: 'nickname_invalid_chars', error: 'Use apenas letras, números, espaços ou hífen no apelido.' };
  }
  const clean = raw.normalize('NFKC').trim().replace(/\s+/g, ' ');
  if (clean.includes('@')) {
    return { ok: false, code: 'nickname_email_forbidden', error: 'Não use e-mail como apelido no ranking.' };
  }
  if (clean.length < NICKNAME_MIN) {
    return { ok: false, code: 'nickname_too_short', error: `O apelido precisa ter pelo menos ${NICKNAME_MIN} caracteres.` };
  }
  if (clean.length > NICKNAME_MAX) {
    return { ok: false, code: 'nickname_too_long', error: `O apelido pode ter no máximo ${NICKNAME_MAX} caracteres.` };
  }
  if (!NICKNAME_ALLOWED.test(clean)) {
    return { ok: false, code: 'nickname_invalid_chars', error: 'Use apenas letras, números, espaços ou hífen no apelido.' };
  }
  if (!/\p{Script=Latin}/u.test(clean)) {
    return { ok: false, code: 'nickname_invalid_chars', error: 'O apelido precisa ter pelo menos uma letra.' };
  }
  return { ok: true, nickname: clean, norm: nicknameNorm(clean) };
}

export function initRankingSchema(controlDb) {
  controlDb.exec(`
    CREATE TABLE IF NOT EXISTS praxis_ranking_entries (
      owner_ref TEXT PRIMARY KEY NOT NULL,
      nickname TEXT NOT NULL,
      nickname_norm TEXT NOT NULL UNIQUE,
      season_key TEXT NOT NULL,
      season_xp INTEGER NOT NULL DEFAULT 0,
      level INTEGER NOT NULL DEFAULT 1,
      frame_id TEXT NOT NULL DEFAULT 'frame_none',
      joined_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_praxis_ranking_season_xp ON praxis_ranking_entries(season_key, season_xp DESC);
  `);
}

function safeFrameId(raw) {
  const item = getShopItem(raw);
  return item && item.category === 'frame' ? item.id : DEFAULT_EQUIPPED.frame;
}

export function createRankingService({
  controlDb,
  storage,
  getLocalDateString,
  now = () => new Date(),
  dailyCap,
}) {
  if (!controlDb) throw new TypeError('ranking service requires controlDb');
  if (!storage?.xpEvents) throw new TypeError('ranking service requires storage');
  if (typeof getLocalDateString !== 'function') throw new TypeError('ranking service requires getLocalDateString');

  const effectiveCap = () => (Number.isInteger(dailyCap) && dailyCap >= 0 ? dailyCap : resolveXpDailyCap());

  const findByOwner = controlDb.prepare('SELECT * FROM praxis_ranking_entries WHERE owner_ref = ?');
  const findByNorm = controlDb.prepare('SELECT owner_ref FROM praxis_ranking_entries WHERE nickname_norm = ?');
  const listAll = controlDb.prepare('SELECT * FROM praxis_ranking_entries');
  const upsertEntry = controlDb.prepare(`
    INSERT INTO praxis_ranking_entries (owner_ref, nickname, nickname_norm, season_key, season_xp, level, frame_id, joined_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(owner_ref) DO UPDATE SET
      nickname = excluded.nickname,
      nickname_norm = excluded.nickname_norm,
      season_key = excluded.season_key,
      season_xp = excluded.season_xp,
      level = excluded.level,
      frame_id = excluded.frame_id,
      updated_at = excluded.updated_at
  `);
  const updateStats = controlDb.prepare(`
    UPDATE praxis_ranking_entries
    SET season_key = ?, season_xp = ?, level = ?, frame_id = ?, updated_at = ?
    WHERE owner_ref = ?
  `);
  const deleteByOwner = controlDb.prepare('DELETE FROM praxis_ranking_entries WHERE owner_ref = ?');

  async function readOwnStats() {
    const today = getLocalDateString();
    const seasonKey = seasonKeyOf(today);
    const { rawXp, events, profile } = await storage.transaction(async (tx) => ({
      rawXp: await tx.xpEvents.activeTotal(),
      events: await tx.xpEvents.list(),
      profile: tx.gamificationProfile ? await tx.gamificationProfile.get() : null,
    }));
    const xpTotal = Math.max(0, Number(rawXp) || 0);
    const level = getLevel(xpTotal).level;
    const seasonXp = seasonXpFromEvents(events, seasonKey, effectiveCap());
    const frameId = safeFrameId(profile?.equipped_frame);
    return { seasonKey, seasonXp, level, frameId };
  }

  /** Só atualiza se a conta JÁ entrou no ranking. Nunca inscreve ninguém automaticamente. */
  async function syncIfOptedIn(ownerRef) {
    if (!ownerRef) return false;
    const existing = findByOwner.get(ownerRef);
    if (!existing) return false;
    const stats = await readOwnStats();
    updateStats.run(stats.seasonKey, stats.seasonXp, stats.level, stats.frameId, now().toISOString(), ownerRef);
    return true;
  }

  function buildBoard(ownerRef, ownStats) {
    const currentSeasonKey = ownStats.seasonKey;
    const rows = listAll.all();
    const ranked = rows.map((row) => ({
      owner_ref: row.owner_ref,
      nickname: row.nickname,
      nickname_norm: row.nickname_norm,
      level: Math.max(1, Number(row.level) || 1),
      frame_id: safeFrameId(row.frame_id),
      season_xp: row.season_key === currentSeasonKey ? Math.max(0, Number(row.season_xp) || 0) : 0,
      joined_at: row.joined_at,
    }));

    ranked.sort((a, b) => (
      (b.season_xp - a.season_xp)
      || (b.level - a.level)
      || String(a.joined_at).localeCompare(String(b.joined_at))
      || String(a.nickname_norm).localeCompare(String(b.nickname_norm))
    ));

    let myEntry = null;
    const publicList = ranked.map((entry, index) => {
      const item = {
        position: index + 1,
        nickname: entry.nickname,
        level: entry.level,
        frame_id: entry.frame_id,
        season_xp: entry.season_xp,
        is_me: entry.owner_ref === ownerRef,
      };
      if (item.is_me) myEntry = item;
      return item;
    });

    return {
      season: {
        key: currentSeasonKey,
        label: seasonLabelPt(currentSeasonKey),
      },
      total_participants: publicList.length,
      top: publicList.slice(0, TOP_LIMIT),
      me: myEntry
        ? {
          opted_in: true,
          position: myEntry.position,
          nickname: myEntry.nickname,
          level: myEntry.level,
          frame_id: myEntry.frame_id,
          season_xp: myEntry.season_xp,
        }
        : {
          opted_in: false,
          position: null,
          nickname: null,
          level: ownStats.level,
          frame_id: ownStats.frameId,
          season_xp: ownStats.seasonXp,
        },
    };
  }

  async function getBoard(ownerRef) {
    const stats = await readOwnStats();
    const existing = ownerRef ? findByOwner.get(ownerRef) : null;
    if (existing) {
      updateStats.run(stats.seasonKey, stats.seasonXp, stats.level, stats.frameId, now().toISOString(), ownerRef);
    }
    return buildBoard(ownerRef, stats);
  }

  async function join(ownerRef, rawNickname) {
    if (!ownerRef) return { status: 401, body: { error: 'Entre na sua conta para participar do ranking.' } };
    const check = validateRankingNickname(rawNickname);
    if (!check.ok) return { status: 400, body: { error: check.error, code: check.code } };

    const stats = await readOwnStats();
    const stamp = now().toISOString();
    try {
      const outcome = controlDb.transaction(() => {
        const taken = findByNorm.get(check.norm);
        if (taken && taken.owner_ref !== ownerRef) {
          return { conflict: true };
        }
        const current = findByOwner.get(ownerRef);
        upsertEntry.run(
          ownerRef,
          check.nickname,
          check.norm,
          stats.seasonKey,
          stats.seasonXp,
          stats.level,
          stats.frameId,
          current?.joined_at || stamp,
          stamp,
        );
        return { conflict: false };
      }).immediate();
      if (outcome.conflict) {
        return {
          status: 409,
          body: { error: 'Esse apelido já está em uso. Escolha outro.', code: 'nickname_taken' },
        };
      }
    } catch (error) {
      if (String(error?.code || '').startsWith('SQLITE_CONSTRAINT')) {
        return {
          status: 409,
          body: { error: 'Esse apelido já está em uso. Escolha outro.', code: 'nickname_taken' },
        };
      }
      throw error;
    }

    return { status: 200, body: buildBoard(ownerRef, stats) };
  }

  async function leave(ownerRef) {
    if (!ownerRef) return { status: 401, body: { error: 'Entre na sua conta para sair do ranking.' } };
    const res = deleteByOwner.run(ownerRef);
    return { status: 200, body: { opted_in: false, removed: res.changes > 0 } };
  }

  function exportRow(ownerRef) {
    if (!ownerRef) return null;
    const row = findByOwner.get(ownerRef);
    if (!row) return null;
    return {
      nickname: row.nickname,
      season_key: row.season_key,
      season_xp: row.season_xp,
      level: row.level,
      frame_id: row.frame_id,
      joined_at: row.joined_at,
      updated_at: row.updated_at,
    };
  }

  return Object.freeze({ getBoard, join, leave, syncIfOptedIn, exportRow });
}
