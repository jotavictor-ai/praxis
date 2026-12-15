/**
 * Chaves de ambiente das Fases 2 e 3 (FROZEN LF2/3 seção 3). Só process.env, lidas a cada chamada
 * (funcionam com PRAXIS_ENV_ONLY=1). Nenhum valor de chave sai daqui para log ou resposta.
 */
import { DEFAULT_GRACE_DAYS } from '../entitlements.js';

export const ASAAS_BASE_URLS = Object.freeze({
  sandbox: 'https://api-sandbox.asaas.com/v3',
  production: 'https://api.asaas.com/v3',
});

const on = (value) => String(value ?? '').trim() === '1';

/** PRAXIS_PLAN_ENFORCEMENT=1 liga os portões de plano. Ausente = desligado. */
export function planEnforcementEnabled(env = process.env) {
  return on(env.PRAXIS_PLAN_ENFORCEMENT);
}

/** PRAXIS_BILLING_GRACE_DAYS: inteiro >= 0; vazio ou inválido = 7. */
export function graceDaysFrom(env = process.env) {
  const raw = env.PRAXIS_BILLING_GRACE_DAYS;
  if (raw === undefined || raw === null || String(raw).trim() === '') return DEFAULT_GRACE_DAYS;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 ? value : DEFAULT_GRACE_DAYS;
}

/** sandbox (padrão) ou production; qualquer outro valor cai no sandbox. */
export function asaasEnvFrom(env = process.env) {
  return String(env.PRAXIS_ASAAS_ENV ?? '').trim().toLowerCase() === 'production' ? 'production' : 'sandbox';
}

/**
 * billingEnabled = PRAXIS_BILLING=1 && PRAXIS_ASAAS_API_KEY && PRAXIS_ASAAS_WEBHOOK_TOKEN.
 * As chaves voltam só para quem fala com o Asaas; nunca vão para log nem resposta.
 */
export function billingConfig(env = process.env) {
  const apiKey = String(env.PRAXIS_ASAAS_API_KEY ?? '').trim();
  const webhookToken = String(env.PRAXIS_ASAAS_WEBHOOK_TOKEN ?? '').trim();
  const asaasEnv = asaasEnvFrom(env);
  return {
    enabled: on(env.PRAXIS_BILLING) && Boolean(apiKey) && Boolean(webhookToken),
    asaasEnv,
    baseUrl: ASAAS_BASE_URLS[asaasEnv],
    apiKey,
    webhookToken,
    graceDays: graceDaysFrom(env),
    pricesConfirmed: on(env.PRAXIS_PRICES_CONFIRMED),
  };
}
