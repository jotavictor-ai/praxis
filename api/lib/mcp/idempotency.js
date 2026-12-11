/**
 * Janela de repetição (idempotência) de 120 s em memória para as 4 escritas (FROZEN §8 e §11.8):
 * captures.add_text, purchases.add, business.events.create e tasks.create.
 * Chave: (conta, cliente, ferramenta, SHA-256 da entrada normalizada).
 * Teto por conta (500) além do teto total (5000): uma conta nunca expulsa entrada de outra.
 */
import { createHash } from 'node:crypto';

export const DEFAULT_IDEMPOTENCY_TTL_MS = 120_000;
export const DEFAULT_MAX_IDEMPOTENCY_ENTRIES = 5000;
export const DEFAULT_MAX_IDEMPOTENCY_ENTRIES_PER_ACCOUNT = 500;

export const IDEMPOTENT_TOOL_NAMES = Object.freeze(new Set([
  'praxis.captures.add_text',
  'praxis.purchases.add',
  'praxis.business.events.create',
  'praxis.tasks.create',
]));

export function canonicalizeValue(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(canonicalizeValue);
  const out = {};
  for (const key of Object.keys(value).sort()) {
    const inner = value[key];
    if (inner === undefined) continue;
    out[key] = canonicalizeValue(inner);
  }
  return out;
}

export function hashNormalizedInput(input) {
  const canonical = JSON.stringify(canonicalizeValue(input ?? {}));
  return createHash('sha256').update(canonical).digest('hex');
}

export function createMcpIdempotencyStore({
  ttlMs = DEFAULT_IDEMPOTENCY_TTL_MS,
  maxEntries = DEFAULT_MAX_IDEMPOTENCY_ENTRIES,
  maxEntriesPerAccount = DEFAULT_MAX_IDEMPOTENCY_ENTRIES_PER_ACCOUNT,
  now = () => Date.now(),
} = {}) {
  const accounts = new Map();
  const inFlight = new Map();
  let totalCompleted = 0;

  function accountKeyOf(userId) {
    return String(userId ?? '');
  }

  function deleteEntry(acctKey, acctMap, key) {
    if (!acctMap || !acctMap.delete(key)) return false;
    totalCompleted -= 1;
    if (acctMap.size === 0) accounts.delete(acctKey);
    return true;
  }

  function sweepAccountExpired(acctKey, currentNow) {
    const acctMap = accounts.get(acctKey);
    if (!acctMap) return;
    for (const [key, entry] of acctMap) {
      if (currentNow - entry.createdAt >= ttlMs) {
        acctMap.delete(key);
        totalCompleted -= 1;
      }
    }
    if (acctMap.size === 0) accounts.delete(acctKey);
  }

  function sweepAllExpired(currentNow) {
    for (const acctKey of [...accounts.keys()]) {
      sweepAccountExpired(acctKey, currentNow);
    }
  }

  function evictOldestFromAccount(acctKey) {
    const acctMap = accounts.get(acctKey);
    if (!acctMap || acctMap.size === 0) return false;
    const oldestKey = acctMap.keys().next().value;
    if (oldestKey === undefined) return false;
    return deleteEntry(acctKey, acctMap, oldestKey);
  }

  function ensureCapacityFor(acctKey, currentNow) {
    const acctMap = accounts.get(acctKey);
    if (acctMap && acctMap.size >= maxEntriesPerAccount) {
      sweepAccountExpired(acctKey, currentNow);
      while ((accounts.get(acctKey)?.size ?? 0) >= maxEntriesPerAccount) {
        if (!evictOldestFromAccount(acctKey)) break;
      }
    }

    if (totalCompleted >= maxEntries) {
      sweepAllExpired(currentNow);
    }

    // Se ainda atingir o teto global, expulsa primeiro da própria conta (nunca da vizinha).
    while (totalCompleted >= maxEntries && (accounts.get(acctKey)?.size ?? 0) > 0) {
      if (!evictOldestFromAccount(acctKey)) break;
    }

    // Se a própria conta está vazia e o teto global está cheio com outras contas, não expulsa outra conta.
    return totalCompleted < maxEntries;
  }

  function makeKey({ userId, clientId, toolName, input }) {
    return `${userId}::${clientId}::${toolName}::${hashNormalizedInput(input)}`;
  }

  async function run({ userId, clientId, toolName, input }, execute) {
    const currentNow = now();
    const acctKey = accountKeyOf(userId);
    const key = makeKey({ userId, clientId, toolName, input });

    const acctMap = accounts.get(acctKey);
    const existing = acctMap?.get(key);
    if (existing) {
      if (currentNow - existing.createdAt < ttlMs) {
        return { result: existing.result, replayed: true };
      }
      deleteEntry(acctKey, acctMap, key);
    }

    const pending = inFlight.get(key);
    if (pending) {
      const result = await pending;
      return { result, replayed: true };
    }

    const promise = Promise.resolve().then(() => execute());
    inFlight.set(key, promise);
    try {
      const result = await promise;
      if (result && !result.isError) {
        const storedAt = now();
        const existingBeforeStore = accounts.get(acctKey)?.get(key);
        if (existingBeforeStore) {
          accounts.get(acctKey).set(key, { createdAt: storedAt, result });
        } else if (ensureCapacityFor(acctKey, storedAt)) {
          let targetMap = accounts.get(acctKey);
          if (!targetMap) {
            targetMap = new Map();
            accounts.set(acctKey, targetMap);
          }
          targetMap.set(key, { createdAt: storedAt, result });
          totalCompleted += 1;
        }
      }
      return { result, replayed: false };
    } finally {
      inFlight.delete(key);
    }
  }

  function sizeForAccount(userId) {
    return accounts.get(accountKeyOf(userId))?.size ?? 0;
  }

  function size() {
    return totalCompleted;
  }

  function clear() {
    accounts.clear();
    inFlight.clear();
    totalCompleted = 0;
  }

  return { run, clear, makeKey, sizeForAccount, size };
}
