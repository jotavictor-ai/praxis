/**
 * Foco e bem-estar sobre a camada assíncrona, com o comportamento das rotas antigas (oráculos em
 * test-support/oracles/focus.bcbadad.js e wellness.bcbadad.js):
 *
 * - foco, lista: `date` = igualdade, ordem `created_date DESC`, 50 linhas;
 * - foco, criar: segundos inteiros, até 12 h por sessão e 24 h por dia civil de Fortaleza;
 *   saldo e inserção ficam na mesma transação da conta;
 * - foco, estatística: corte `now - days` (dias locais) comparado como TEXTO com `created_date`
 *   (ISO com `T` contra carimbo com espaço, igual à antiga), agrupado por tarefa e título, 20 linhas;
 * - bem-estar, lista: `date` = igualdade, ordem `date DESC`, 30 linhas;
 * - bem-estar, gravar: upsert pelo primeiro registro do dia (ordem de inserção); campos ausentes
 *   voltam ao padrão (7, 3, 3, 3, ''); 200 ao atualizar, 201 ao criar. Busca e gravação na MESMA
 *   transação: dois envios do mesmo dia não criam dois registros.
 *
 * Diferenças intencionais (nenhum consumidor manda; tela e Alfred mandam número inteiro/real):
 * Duração inválida retorna 400. Bem-estar preserva a afinidade legada dos campos.
 */
import { randomUUID } from 'node:crypto';
import { bindPositional, applyAffinity } from '../../storage/sqliteSemantics.js';
import { bindRow, unsupported, sqliteError, sqlStamp } from './affinity.js';
import { fortalezaDay, isDateKey, shiftDay } from '../../lib/dayStreak.js';
import { MAX_DAY_SECONDS, MAX_SESSION_SECONDS } from '../../lib/focusLimits.js';
import { focusXpForDuration } from '../../lib/xpRules.js';
import { recordId } from '../../storage/contract.js';
import { planXp, applyXp } from './xp.js';

function invalidFocus(message) { return Object.assign(new Error(message), { status: 400 }); }

const FOCUS_INSERT = [['id', 'TEXT'], ['task_id', 'TEXT'], ['task_title', 'TEXT'], ['date', 'TEXT'], ['duration_seconds', 'INTEGER']];
const WELLNESS_VALUES = [['sleep_hours', 'REAL'], ['sleep_quality', 'INTEGER'], ['mood', 'INTEGER'], ['productivity', 'INTEGER'], ['note', 'TEXT']];
const WELLNESS_INSERT = [['id', 'TEXT'], ['date', 'TEXT'], ...WELLNESS_VALUES];

/** `WHERE date = ?` só quando `date` veio: mesma montagem de parâmetros da consulta antiga. */
function dateFilter(date) {
  if (!date) return null;
  const [bound] = bindPositional([date], 1);
  if (typeof bound !== 'string') throw unsupported('filtro de data sem texto');
  return bound;
}

export function createFocusService({ storage, getLocalDateString, now = () => new Date(), newId = randomUUID, dailyCap, onProgressChange = null }) {
  if (!storage?.focusSessions) throw new TypeError('focus service requires storage');
  const todayOf = () => (typeof getLocalDateString === 'function' ? getLocalDateString() : fortalezaDay(now()));
  const xpDeps = { now, newId, getLocalDateString: todayOf, dailyCap };
  const hasXpStorage = Boolean(storage?.xpEvents && storage?.gamification);
  const validId = (id) => { try { recordId(id); return true; } catch { return false; } };
  const notifyProgress = async (xpSync) => {
    if (!xpSync || typeof onProgressChange !== 'function') return;
    try { await onProgressChange(); } catch { /* melhor esforço */ }
  };
  return Object.freeze({
    list: ({ date } = {}) => storage.focusSessions.list({ date: dateFilter(date), limit: 50 }),
    daily: (date) => date == null
      ? storage.insightsRead.focusDays('0001-01-01', '9999-12-31')
      : storage.insightsRead.focusDays(date, date),
    async create(body) {
      const { task_id, task_title, date, duration_seconds } = body;
      if (!Number.isInteger(duration_seconds) || duration_seconds < 1 || duration_seconds > MAX_SESSION_SECONDS) {
        throw invalidFocus('A duração precisa ser um número inteiro entre 1 e 43.200 segundos (12 h).');
      }
      const instant = now();
      const day = date ?? fortalezaDay(instant);
      if (!isDateKey(day)) throw invalidFocus('Informe a data da sessão no formato AAAA-MM-DD.');
      const row = bindRow(FOCUS_INSERT, [newId(), task_id || null, task_title || null, day, duration_seconds]);
      const xpAmount = focusXpForDuration(duration_seconds);
      const res = await storage.transaction(async tx => {
        const total = await tx.insightsRead.focusTotals(day, day);
        const available = Math.floor(MAX_DAY_SECONDS - total.total_seconds);
        if (duration_seconds > available) {
          const balance = available === 1 ? '1 segundo disponível' : `${available.toLocaleString('pt-BR')} segundos disponíveis`;
          throw invalidFocus(`O limite é de 24 h de foco por dia. Você tem ${balance} nessa data.`);
        }
        const xpPlan = hasXpStorage && xpAmount > 0
          ? await planXp(tx, {
            awards: [{ sourceType: 'focus', sourceId: row.id, amount: xpAmount, reason: 'Sessão de foco concluída', eventDate: day, allowFuture: false }],
          }, { today: todayOf(), dailyCap })
          : null;
        const created = await tx.focusSessions.create({ ...row, created_date: sqlStamp(instant) });
        let xpSync = null;
        if (xpPlan) {
          const out = await applyXp(tx, xpPlan, xpDeps);
          const awarded = out.results[0].awarded;
          if (awarded > 0) xpSync = { awarded, reason: 'Sessão de foco concluída', xp_total: out.xp_total, level: out.level, leveled_up: out.leveled_up };
        }
        return { ...created, ...(xpSync ? { xp_sync: xpSync } : {}) };
      });
      await notifyProgress(res.xp_sync);
      return res;
    },
    async remove(id) {
      if (!validId(id)) return { status: 404, body: { error: 'Sessão de foco não encontrada.' } };
      const res = await storage.transaction(async (tx) => {
        const existing = await tx.focusSessions.get(id);
        if (!existing) return { status: 404, body: { error: 'Sessão de foco não encontrada.' } };
        const xpPlan = hasXpStorage
          ? await planXp(tx, { reverses: [{ sourceType: 'focus', sourceId: id }] }, { today: todayOf(), dailyCap })
          : null;
        await tx.focusSessions.remove(id);
        let xpSync = null;
        if (xpPlan) {
          const out = await applyXp(tx, xpPlan, xpDeps);
          const reversed = out.results[0].reversed;
          if (reversed > 0) xpSync = { awarded: -reversed, reason: 'Sessão de foco removida', xp_total: out.xp_total, level: out.level };
        }
        return { status: 200, body: { success: true, ...(xpSync ? { xp_sync: xpSync } : {}) } };
      });
      if (res?.body?.xp_sync) await notifyProgress(res.body.xp_sync);
      return res;
    },
    async stats(daysParam) {
      const days = Number(daysParam) || 30;
      const cutoff = new Date(now());
      cutoff.setDate(cutoff.getDate() - days);
      const rows = await storage.focusSessions.stats({ since: cutoff.toISOString(), limit: 20 });
      return rows.map((r) => ({
        task_id: r.task_id,
        task_title: r.task_title,
        total_seconds: r.total_seconds || 0,
        total_minutes: Math.round((r.total_seconds || 0) / 60),
        sessions: r.sessions,
      }));
    },
  });
}

export function createWellnessService({ storage, now = () => new Date(), newId = randomUUID }) {
  if (!storage?.wellnessChecks || typeof storage.transaction !== 'function') throw new TypeError('wellness service requires storage');
  return Object.freeze({
    list: ({ date, from, to } = {}) => {
      if (from !== undefined || to !== undefined) {
        if (date || !isDateKey(from) || !isDateKey(to) || from > to || shiftDay(from, 89) < to) {
          throw invalidFocus('Informe um período de bem-estar válido de até 90 dias.');
        }
        return storage.insightsRead.wellnessBetween(from, to);
      }
      return storage.wellnessChecks.list({ date: dateFilter(date), limit: 30 });
    },
    /** `{ created, row }`; o chamador já recusou `date` vazio (400). */
    async upsert(body) {
      const id = newId();
      const { date, sleep_hours = 7, sleep_quality = 3, mood = 3, productivity = 3, note = '' } = body;
      // `date = ?` com coluna TEXT: o parâmetro ganha a afinidade TEXT antes de comparar (5 -> '5.0').
      const [bound] = bindPositional([date], 1);
      const key = bound === null ? null : applyAffinity(bound, 'TEXT');
      return storage.transaction(async (tx) => {
        const existing = key === null ? null : await tx.wellnessChecks.findByDate(key);
        if (existing) {
          const fields = bindRow([...WELLNESS_VALUES, ['id', 'TEXT']], [sleep_hours, sleep_quality, mood, productivity, note, existing.id]);
          delete fields.id;
          if (body.water_ml !== undefined) fields.water_ml = body.water_ml;
          await tx.wellnessChecks.patch(existing.id, fields);
          return { created: false, row: { ...existing, ...fields } };
        }
        const row = bindRow(WELLNESS_INSERT, [id, date, sleep_hours, sleep_quality, mood, productivity, note]);
        if (row.date === null) throw sqliteError('SQLITE_CONSTRAINT_NOTNULL', 'NOT NULL constraint failed: wellness_checks.date');
        return { created: true, row: await tx.wellnessChecks.create({ ...row, created_date: sqlStamp(now()), water_ml: body.water_ml ?? null }) };
      });
    },
  });
}
