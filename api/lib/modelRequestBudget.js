import { aiUsageFor, dailyLimitFor, ownerRefOf } from './aiUsage.js';

const budgets = new WeakMap();
const dailyQuotas = new WeakMap();
const WINDOW_MS = 60_000;
const MAX_CALLS = 20;
const MAX_ACTIVE = 2;
const LEGACY = 'legacy';
const DAY_MS = 24 * 60 * 60 * 1000;
/** America/Fortaleza não tem horário de verão: o dia da cota vira à meia-noite de UTC-3. */
const QUOTA_DAY_OFFSET_MS = -3 * 60 * 60 * 1000;
export const DEFAULT_DAILY_QUOTAS = Object.freeze({ model: 60, transcribe: 20 });

/** FORJA_MAX_ACTIVE_TRANSCRIPTIONS aceita 0 (desliga a transcrição das outras contas), como antes. */
function nonNegativeInt(raw, fallback) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 ? value : fallback;
}
/** Sem dono verificado no pedido, nada de isenção: cai na cota e no pool como uma conta comum. */
const UNKNOWN_OWNER = 'sem-dono';

/**
 * PRAXIS_MODEL_DAILY_QUOTA e PRAXIS_TRANSCRIBE_DAILY_QUOTA (cada chamada real ao transcritor). 0 fecha (QA r1 Q6);
 * vazio, negativo ou inválido volta ao padrão. Desde a Fase 5 a cota do modelo é lida do banco (aiUsage.js,
 * reserveModelRequest); a cota em memória abaixo segue só para a transcrição.
 */
export function dailyQuotaLimits(env = process.env) {
  return {
    model: nonNegativeInt(env.PRAXIS_MODEL_DAILY_QUOTA, DEFAULT_DAILY_QUOTAS.model),
    transcribe: nonNegativeInt(env.PRAXIS_TRANSCRIBE_DAILY_QUOTA, DEFAULT_DAILY_QUOTAS.transcribe),
  };
}

/**
 * M2 (FROZEN 6 e 12.12): cota diária por conta não titular. Em memória, zera no restart (docs/ACESSO.md).
 * O titular ('legacy', sessão dele ou chave dos agentes) não tem cota diária.
 */
export function createDailyQuota({ now = () => Date.now(), limits = dailyQuotaLimits() } = {}) {
  const used = new Map();
  let currentDay = null;
  return {
    /** limit (opcional): teto do plano para esta chamada (FROZEN LF2/3 5); sem ele vale o de env. */
    consume(rawOwner, kind, limit) {
      if (rawOwner === LEGACY) return { allowed: true };
      const owner = rawOwner || UNKNOWN_OWNER;
      const at = now();
      const day = Math.floor((at + QUOTA_DAY_OFFSET_MS) / DAY_MS);
      if (day !== currentDay) {
        used.clear();
        currentDay = day;
      }
      const key = `${kind}:${owner}`;
      const count = used.get(key) || 0;
      const ceiling = Number.isInteger(limit) && limit >= 0 ? limit : (limits[kind] ?? 0);
      if (count >= ceiling) {
        const nextDayAt = (day + 1) * DAY_MS - QUOTA_DAY_OFFSET_MS;
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((nextDayAt - at) / 1000)) };
      }
      used.set(key, count + 1);
      return { allowed: true };
    },
  };
}

export function dailyQuotaFor(app) {
  if (!dailyQuotas.has(app)) dailyQuotas.set(app, createDailyQuota());
  return dailyQuotas.get(app);
}

function ownerOf(req) {
  return req.praxisOwner ?? req.praxisAuth?.user?.id ?? null;
}

export function sendQuotaExceeded(res, retryAfterSeconds) {
  res.set('Retry-After', String(retryAfterSeconds));
  res.status(429).json({
    error: 'A cota de hoje da IA acabou. Ela volta amanhã.',
    code: 'model_rate_limited',
    retry_after: retryAfterSeconds,
  });
}

/** Gasta uma unidade da cota diária sem responder; devolve { allowed, retryAfterSeconds }. */
export function tryDailyQuota(app, req, kind) {
  return dailyQuotaFor(app).consume(ownerOf(req), kind);
}

/** Gasta uma unidade da cota diária; sem cota, responde 429 model_rate_limited e devolve false. */
export function consumeDailyQuota(app, req, res, kind) {
  const result = dailyQuotaFor(app).consume(ownerOf(req), kind);
  if (result.allowed) return true;
  sendQuotaExceeded(res, result.retryAfterSeconds);
  return false;
}

/**
 * Vagas de transcrição (M2 e 12.12): uma só do titular, que nenhuma outra conta ocupa, mais o pool comum
 * (FORJA_MAX_ACTIVE_TRANSCRIPTIONS) com no máximo uma ativa por conta. acquire devolve release ou null.
 */
export function createTranscriptionSlots({ poolSize = nonNegativeInt(process.env.FORJA_MAX_ACTIVE_TRANSCRIPTIONS, 1) } = {}) {
  let ownerBusy = false;
  const active = new Set();
  return {
    acquire(rawOwner) {
      const owner = rawOwner || UNKNOWN_OWNER;
      if (owner === LEGACY) {
        if (ownerBusy) return null;
        ownerBusy = true;
        let released = false;
        return () => { if (!released) { released = true; ownerBusy = false; } };
      }
      if (active.has(owner) || active.size >= poolSize) return null;
      active.add(owner);
      let released = false;
      return () => { if (!released) { released = true; active.delete(owner); } };
    },
  };
}

/** Cota de chamadas ao modelo por dono verificado, compartilhada entre voz e confronto nesta aplicação. */
export function modelRequestBudgetFor(app, now = Date.now) {
  if (budgets.has(app)) return budgets.get(app);
  const owners = new Map();
  const budget = {
    acquire(owner) {
      const at = now();
      for (const [key, value] of owners) if (at - value.started >= WINDOW_MS && value.active === 0) owners.delete(key);
      const key = owner || 'legacy';
      let entry = owners.get(key);
      if (!entry) {
        entry = { started: at, used: 0, active: 0 };
        owners.set(key, entry);
      } else if (at - entry.started >= WINDOW_MS) {
        entry.started = at;
        entry.used = 0;
      }
      if (entry.used >= MAX_CALLS || entry.active >= MAX_ACTIVE) {
        return { retryAfter: Math.max(1, Math.ceil((entry.started + WINDOW_MS - at) / 1000)) };
      }
      entry.used++;
      entry.active++;
      let released = false;
      return { release() { if (!released) { entry.active--; released = true; } } };
    },
  };
  budgets.set(app, budget);
  return budget;
}

/**
 * Reserva um pedido ao modelo (Fase 5, 8.5): limite por minuto em memória (20, 2 ativas) e a franquia do dia
 * lida do banco (praxis_ai_usage, api/lib/aiUsage.js), um contador só para chat, ask, confront e parse-voice.
 * Titular e chave dos agentes: teto de segurança PRAXIS_OWNER_AI_DAILY_CAP. A franquia só é gasta quando a
 * reserva por minuto passa. Devolve { ok: true, release, record } ou { ok: false, reason, retryAfterSeconds, resets_at }.
 * record(model, usage) grava os tokens de UMA chamada (formato OpenAI: prompt_tokens, completion_tokens).
 */
export function reserveModelRequest(app, req, { route = 'model', model = '' } = {}) {
  const reservation = modelRequestBudgetFor(app).acquire(ownerOf(req));
  if (!reservation.release) return { ok: false, reason: 'minute', retryAfterSeconds: reservation.retryAfter };
  const usage = aiUsageFor(app);
  const ownerRef = ownerRefOf(req);
  const daily = usage.reserve(ownerRef, { route, model, limit: dailyLimitFor(req).limit });
  if (!daily.allowed) {
    reservation.release();
    return { ok: false, reason: 'daily', retryAfterSeconds: daily.retryAfterSeconds, resets_at: daily.resets_at, used: daily.used, limit: daily.limit };
  }
  const record = (usedModel, tokens) => usage.record(ownerRef, {
    route, model: usedModel || model, input_tokens: tokens?.prompt_tokens, output_tokens: tokens?.completion_tokens,
  });
  return { ok: true, release: reservation.release, record };
}

/**
 * Reserva para as rotas antigas (ask, confront, parse-voice): sem vaga, responde 429 model_rate_limited e devolve
 * null; com vaga, devolve release (com release.record(model, usage) para o medidor).
 */
export function reserveModelCall(app, req, res, options = {}) {
  const reserved = reserveModelRequest(app, req, options);
  if (!reserved.ok) {
    if (reserved.reason === 'daily') {
      sendQuotaExceeded(res, reserved.retryAfterSeconds);
    } else {
      res.set('Retry-After', String(reserved.retryAfterSeconds));
      res.status(429).json({ error: 'model_rate_limited', code: 'model_rate_limited', retry_after: reserved.retryAfterSeconds });
    }
    return null;
  }
  const release = () => reserved.release();
  release.record = reserved.record;
  return release;
}
