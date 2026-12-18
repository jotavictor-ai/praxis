/**
 * Registro de XP por origem sobre a camada assíncrona: mesmas contas de lib/xpEvents.js, em duas
 * fases porque o Firestore exige ler tudo antes de gravar:
 *
 *   plan  = leituras (soma ativa, eventos para teto diário e origens ativas, linha 'main');
 *   apply = escritas puras (eventos novos, estorno com reverseActive, espelho em `gamification`).
 *
 * Travas anti-trapaça (Fase E):
 * - Teto diário por conta (`PRAXIS_XP_DAILY_CAP`, padrão 300 XP/dia em America/Fortaleza);
 *   o excedente vira 0 sem erro.
 * - Janela real de data: eventos com data anterior a 2 dias não pontuam, sem erro.
 * - Origem única ativa por (source_type, source_id) + estorno exato ao desmarcar/excluir.
 */
import { randomUUID } from 'node:crypto';
import { getLevel } from '../../lib/gamification.js';
import { fortalezaDay } from '../../lib/dayStreak.js';
import { applyDailyCap, dayBoundsUtc, earnedXpOnDay, isXpEventDateEligible, resolveXpDailyCap } from '../../lib/xpRules.js';
import { GAMIFICATION_ID } from '../../storage/domains/phase3.js';
import { unsupported, sqlStamp } from './affinity.js';
import { syncCoinsForXp } from './coins.js';
import { manualXpOf } from '../../lib/shopCatalog.js';

/** `getXpTotal` da antiga: nunca negativo, nunca NaN. */
export const clampTotal = (raw) => Math.max(0, Number(raw) || 0);

/** Leituras de um lote de prêmios (`awards`: { sourceType, sourceId, amount, reason, eventDate?, allowFuture? }) e/ou estornos. */
export async function planXp(tx, { awards = [], reverses = [] } = {}, { today, dailyCap } = {}) {
  const raw = await tx.xpEvents.activeTotal();
  const allEvents = await tx.xpEvents.list();
  const mirror = await tx.gamification.get(GAMIFICATION_ID);
  const coinRows = tx.coinEvents ? await tx.coinEvents.list() : null;
  const seen = new Set();
  const key = ({ sourceType, sourceId }) => JSON.stringify([sourceType, String(sourceId)]);
  const active = (spec) => {
    if (seen.has(key(spec))) throw new TypeError('planXp: origem repetida no mesmo lote');
    seen.add(key(spec));
    return allEvents.find((row) => row.source_type === spec.sourceType && row.source_id === String(spec.sourceId) && row.reversed_date === null) ?? null;
  };
  const items = [];
  for (const spec of awards) items.push({ kind: 'award', spec, existing: active(spec) });
  for (const spec of reverses) items.push({ kind: 'reverse', spec, existing: active(spec) });
  return { raw, allEvents, mirror, coinRows, items, today, dailyCap };
}

/**
 * Grava o plano (somente escritas puras) e devolve o resultado de cada item na mesma ordem,
 * mais o total e o nível finais.
 * award: { awarded, capped?, ineligible_date? } ; reverse: { reversed }.
 */
export async function applyXp(tx, plan, { now = () => new Date(), newId = randomUUID, getLocalDateString, dailyCap } = {}) {
  const instant = now();
  const stamp = sqlStamp(instant);
  const capDay = fortalezaDay(instant);
  const { start: capStart, end: capEnd } = dayBoundsUtc(capDay);
  const effectiveToday = plan.today ?? (typeof getLocalDateString === 'function' ? getLocalDateString(instant) : capDay);
  const configuredCap = plan.dailyCap !== undefined ? plan.dailyCap : dailyCap;
  const cap = Number.isInteger(configuredCap) && configuredCap >= 0 ? configuredCap : resolveXpDailyCap();

  const oldLevel = getLevel(clampTotal(plan.raw)).level;
  let raw = Number(plan.raw) || 0;
  let earnedToday = earnedXpOnDay(plan.allEvents || [], capDay);
  let manualNet = manualXpOf(plan.allEvents || []);
  const results = [];

  for (const { kind, spec, existing } of plan.items) {
    if (kind === 'award') {
      if (existing || !spec.amount) { results.push({ awarded: 0 }); continue; }
      const requested = Math.trunc(spec.amount);
      if (!Number.isSafeInteger(requested)) throw unsupported(`XP ${typeof spec.amount} ${spec.amount} não vira inteiro`);
      if (spec.eventDate !== undefined && !isXpEventDateEligible(spec.eventDate, effectiveToday, { allowFuture: Boolean(spec.allowFuture) })) {
        results.push({ awarded: 0, ineligible_date: true });
        continue;
      }
      let granted = requested;
      let capped = false;
      if (requested > 0 && spec.sourceType !== 'baseline') {
        const res = applyDailyCap(requested, earnedToday, cap);
        granted = res.granted;
        capped = res.capped;
        if (granted <= 0) {
          results.push({ awarded: 0, capped: true });
          continue;
        }
      }
      await tx.xpEvents.create({
        id: newId(), source_type: spec.sourceType, source_id: String(spec.sourceId), amount: granted,
        reason: spec.reason ?? null, created_date: stamp, reversed_date: null,
      });
      raw += granted;
      if (spec.sourceType === 'manual') manualNet += granted;
      if (granted > 0 && spec.sourceType !== 'baseline') earnedToday += granted;
      results.push({ awarded: granted, ...(capped ? { capped: true } : {}) });
    } else if (!existing) {
      results.push({ reversed: 0 });
    } else {
      await tx.xpEvents.reverseActive(existing.id, existing.source_type, existing.source_id, stamp);
      raw -= existing.amount;
      if (existing.source_type === 'manual') manualNet -= Number(existing.amount) || 0;
      if (existing.source_type !== 'baseline' && typeof existing.created_date === 'string' && existing.created_date >= capStart && existing.created_date < capEnd) {
        earnedToday = Math.max(0, earnedToday - (Number(existing.amount) || 0));
      }
      results.push({ reversed: existing.amount });
    }
  }
  const xp_total = clampTotal(raw);
  const level = getLevel(xp_total).level;
  if (plan.mirror) await tx.gamification.patch(GAMIFICATION_ID, { xp_total, level, updated_date: stamp });
  if (plan.coinRows !== null && plan.coinRows !== undefined) {
    await syncCoinsForXp(tx, { coinRows: plan.coinRows, xpTotal: Math.max(0, xp_total - manualNet), stamp, newId });
  }
  return { results, xp_total, level, leveled_up: level > oldLevel };
}

/** `awardXp` da antiga: { awarded, xp_total, level, leveled_up }. */
export async function awardXp(tx, spec, deps) {
  const plan = await planXp(tx, { awards: [spec] }, { today: deps?.today, dailyCap: deps?.dailyCap });
  const out = await applyXp(tx, plan, deps);
  const item = out.results[0];
  const awarded = item.awarded;
  return {
    awarded,
    xp_total: out.xp_total,
    level: out.level,
    leveled_up: awarded ? out.leveled_up : false,
    ...(item.capped ? { capped: true } : {}),
    ...(item.ineligible_date ? { ineligible_date: true } : {}),
  };
}

/** `reverseXp` da antiga: { reversed, xp_total, level }. */
export async function reverseXp(tx, spec, deps) {
  const plan = await planXp(tx, { reverses: [spec] }, { today: deps?.today, dailyCap: deps?.dailyCap });
  const out = await applyXp(tx, plan, deps);
  return { reversed: out.results[0].reversed, xp_total: out.xp_total, level: out.level };
}
