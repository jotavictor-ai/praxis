/**
 * Medidor e franquia da praxIA (FROZEN Fase 5, seção 3, com 8.5 e 8.11 do Argos).
 *
 * - Tabela de controle praxis_ai_usage: uma linha por (dono, dia, rota, modelo) com contagens e tokens. Nada de
 *   texto da conversa. owner_ref = id da conta ou 'legacy' (titular e chave dos agentes).
 * - A franquia do dia é a soma de `calls` do dono no dia, LIDA DO BANCO a cada reserva: sobrevive a reinício.
 *   Um pedido gasta 1 (reserve), mesmo que use várias chamadas ao modelo; os tokens de cada chamada entram depois
 *   (record) na linha do modelo usado, sem gastar outra unidade.
 * - chat, ask, confront e parse-voice dividem o mesmo contador (a soma ignora a rota).
 * - Teto do dia: titular e chave → PRAXIS_OWNER_AI_DAILY_CAP (500), com aviso no log a 80%; conta com o portão
 *   de plano ligado → praxIA/dia do plano; senão → PRAXIS_MODEL_DAILY_QUOTA (60; 0 fecha), como antes.
 * - O dia vira à meia-noite de Fortaleza (UTC-3, sem horário de verão), igual à cota antiga.
 */
import Database from 'better-sqlite3';
import { estimateCostMicros } from './aiPricing.js';
import { praxiaDailyLimit } from './plans.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_OFFSET_MS = -3 * 60 * 60 * 1000;
const LEGACY = 'legacy';
const UNKNOWN_OWNER = 'sem-dono';
export const DEFAULT_OWNER_AI_DAILY_CAP = 500;
const DEFAULT_MODEL_DAILY_QUOTA = 60;
const WARN_RATIO = 0.8;

function nonNegativeInt(raw, fallback) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 ? value : fallback;
}

/** Teto de segurança diário do titular e da chave dos agentes (8.5). */
export function ownerAiDailyCap(env = process.env) {
  return nonNegativeInt(env.PRAXIS_OWNER_AI_DAILY_CAP, DEFAULT_OWNER_AI_DAILY_CAP);
}

/** Cota de env das contas sem teto de plano (a mesma PRAXIS_MODEL_DAILY_QUOTA de antes). */
export function modelDailyQuota(env = process.env) {
  return nonNegativeInt(env.PRAXIS_MODEL_DAILY_QUOTA, DEFAULT_MODEL_DAILY_QUOTA);
}

export function usageDay(nowMs) {
  const day = Math.floor((nowMs + DAY_OFFSET_MS) / DAY_MS);
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

export function usageResetsAt(nowMs) {
  const day = Math.floor((nowMs + DAY_OFFSET_MS) / DAY_MS);
  return new Date((day + 1) * DAY_MS - DAY_OFFSET_MS).toISOString();
}

/** Dono verificado do pedido (o servidor decide; nunca vem do corpo). */
export function ownerRefOf(req) {
  return req?.praxisOwner ?? req?.praxisAuth?.user?.id ?? UNKNOWN_OWNER;
}

/** Teto do dia para o pedido: { limit, kind: 'owner' | 'plan' | 'env' }. */
export function dailyLimitFor(req, env = process.env) {
  if (ownerRefOf(req) === LEGACY) return { limit: ownerAiDailyCap(env), kind: 'owner' };
  const access = req?.praxisAccess;
  if (access?.enforced) {
    const plan = praxiaDailyLimit(access.effective_plan);
    if (Number.isInteger(plan) && plan >= 0) return { limit: plan, kind: 'plan' };
  }
  return { limit: modelDailyQuota(env), kind: 'env' };
}

export function initAiUsageSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS praxis_ai_usage (
      owner_ref TEXT NOT NULL,
      day TEXT NOT NULL,
      route TEXT NOT NULL,
      model TEXT NOT NULL,
      calls INTEGER NOT NULL DEFAULT 0,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      est_cost_micros INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (owner_ref, day, route, model)
    );
    CREATE INDEX IF NOT EXISTS idx_praxis_ai_usage_day ON praxis_ai_usage(day);
  `);
}

const tokenCount = (value) => (Number.isInteger(value) && value > 0 ? value : 0);

export function createAiUsage({ db, now = () => Date.now(), log = console }) {
  const sumDay = db.prepare('SELECT COALESCE(SUM(calls), 0) FROM praxis_ai_usage WHERE owner_ref = ? AND day = ?').pluck();
  const routesDay = db.prepare(`SELECT route, SUM(calls) AS calls FROM praxis_ai_usage WHERE owner_ref = ? AND day = ?
    GROUP BY route HAVING SUM(calls) > 0 ORDER BY route`);
  const addCall = db.prepare(`INSERT INTO praxis_ai_usage (owner_ref, day, route, model, calls) VALUES (?, ?, ?, ?, 1)
    ON CONFLICT(owner_ref, day, route, model) DO UPDATE SET calls = calls + 1`);
  const addTokens = db.prepare(`INSERT INTO praxis_ai_usage (owner_ref, day, route, model, calls, input_tokens, output_tokens, est_cost_micros)
    VALUES (?, ?, ?, ?, 0, ?, ?, ?)
    ON CONFLICT(owner_ref, day, route, model) DO UPDATE SET input_tokens = input_tokens + excluded.input_tokens,
      output_tokens = output_tokens + excluded.output_tokens, est_cost_micros = est_cost_micros + excluded.est_cost_micros`);
  const report = db.prepare(`SELECT owner_ref, day, model, SUM(calls) AS calls, SUM(input_tokens) AS input_tokens,
      SUM(output_tokens) AS output_tokens, SUM(est_cost_micros) AS est_cost_micros
    FROM praxis_ai_usage WHERE day >= ? AND day <= ? GROUP BY owner_ref, day, model ORDER BY day, owner_ref, model`);
  const ownRows = db.prepare('SELECT * FROM praxis_ai_usage WHERE owner_ref = ? ORDER BY day, route, model');
  const warned = new Set();

  /** Gasta 1 da franquia do dia se couber no teto. Checagem e gravação na mesma transação. */
  const reserveTx = db.transaction((owner, day, route, model, limit) => {
    const used = sumDay.get(owner, day);
    if (used >= limit) return { allowed: false, used };
    addCall.run(owner, day, route, model);
    return { allowed: true, used: used + 1 };
  });

  return {
    usedToday(ownerRef) {
      return sumDay.get(ownerRef || UNKNOWN_OWNER, usageDay(now()));
    },
    byRoute(ownerRef) {
      return Object.fromEntries(routesDay.all(ownerRef || UNKNOWN_OWNER, usageDay(now())).map((r) => [r.route, r.calls]));
    },
    reserve(ownerRef, { route, model, limit }) {
      const at = now();
      const owner = ownerRef || UNKNOWN_OWNER;
      const day = usageDay(at);
      // Teto inválido fecha (nunca libera sem limite por engano).
      const ceiling = Number.isInteger(limit) && limit >= 0 ? limit : 0;
      const result = reserveTx.immediate(owner, day, String(route), String(model || ''), ceiling);
      const resetsAt = usageResetsAt(at);
      if (result.allowed && owner === LEGACY && ceiling > 0 && result.used >= Math.ceil(ceiling * WARN_RATIO)
        && !warned.has(day)) {
        warned.add(day);
        log.warn(`[praxia] uso de IA do titular passou de 80% do teto de segurança do dia (${result.used}/${ceiling}).`);
      }
      return {
        ...result,
        limit: ceiling,
        resets_at: resetsAt,
        retryAfterSeconds: Math.max(1, Math.ceil((Date.parse(resetsAt) - at) / 1000)),
      };
    },
    record(ownerRef, { route, model, input_tokens, output_tokens }) {
      const input = tokenCount(input_tokens);
      const output = tokenCount(output_tokens);
      if (!input && !output) return;
      const name = String(model || '');
      addTokens.run(ownerRef || UNKNOWN_OWNER, usageDay(now()), String(route), name, input, output,
        estimateCostMicros(name, { input_tokens: input, output_tokens: output }));
    },
    ownersReport({ from, to }) {
      return report.all(from, to);
    },
    exportRows(ownerRef) {
      return ownRows.all(ownerRef);
    },
  };
}

const stores = new WeakMap();

/** Liga o medidor do banco de controle à aplicação (server.js). */
export function setAiUsage(app, usage) {
  stores.set(app, usage);
}

/** Medidor da aplicação; sem um ligado (apps de teste), um banco em memória próprio da aplicação. */
export function aiUsageFor(app) {
  if (!stores.has(app)) {
    const db = new Database(':memory:');
    initAiUsageSchema(db);
    stores.set(app, createAiUsage({ db }));
  }
  return stores.get(app);
}
