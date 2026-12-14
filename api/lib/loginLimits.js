/**
 * M1 (FROZEN 6) e 12.5: limites do login por senha, por falha, numa janela de 15 min.
 *   conta+cliente 10 · conta 100 · cliente entre contas 30 · global 600.
 * O global conta e recusa só nome inexistente (chave nome:*, N1 do Argos): conta existente, comum ou
 * titular, nunca é trancada por ele (um ataque espalhado em nomes aleatórios não tranca ninguém). Aparelho conhecido (praxis_dev válido da própria conta) só responde ao balde
 * conta+cliente (12.5 na decisão da A.N.A., QA r1 Q3): erros alheios pelo mesmo cliente (NAT, XFF forjado)
 * não trancam quem já entrou neste aparelho. Pedido recusado por limite não conta como falha nova.
 * Em memória, por processo (zera no restart, como os outros limites da porta).
 */
import { createKeyedRateLimiter } from './keyedLimiter.js';

export const LOGIN_WINDOW_MS = 15 * 60 * 1000;

export function createLoginLimiter({
  now = () => Date.now(),
  windowMs = LOGIN_WINDOW_MS,
  accountClientMax = 10,
  accountMax = 100,
  clientMax = 30,
  globalMax = 600,
} = {}) {
  const make = (max) => createKeyedRateLimiter({ windowMs, max, now, maxTrackedKeys: 20_000 });
  const buckets = {
    accountClient: make(accountClientMax),
    account: make(accountMax),
    client: make(clientMax),
    global: make(globalMax),
  };

  /** Baldes que valem para este pedido, com a chave de cada um. */
  function applicable({ account, client, owner = false, knownDevice = false }) {
    const list = [[buckets.accountClient, `${account}|${client}`]];
    if (knownDevice) return list;
    list.push([buckets.client, client], [buckets.account, account]);
    if (!owner && String(account).startsWith('nome:')) list.push([buckets.global, 'global']);
    return list;
  }

  return {
    check(request) {
      let retryAfterSeconds = 0;
      for (const [bucket, key] of applicable(request)) {
        const result = bucket.check(key);
        if (!result.allowed) retryAfterSeconds = Math.max(retryAfterSeconds, result.retryAfterSeconds);
      }
      return retryAfterSeconds ? { allowed: false, retryAfterSeconds } : { allowed: true };
    },
    fail(request) {
      for (const [bucket, key] of applicable(request)) bucket.hit(key);
    },
    reset() {
      for (const bucket of Object.values(buckets)) bucket.reset();
    },
  };
}
