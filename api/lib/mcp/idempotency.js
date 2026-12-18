/**
 * Janela de repetição (idempotência) de 120 s em memória para as 4 escritas (FROZEN §8 e §11.8):
 * captures.add_text, purchases.add, business.events.create e tasks.create.
 * Chave: (conta, cliente, ferramenta, SHA-256 da entrada normalizada).
 * Teto por conta (500) além do teto total (5000): uma conta nunca expulsa entrada de outra.
 * I-3 (reteste 2): vaga mínima por conta. Com o total cheio, a conta com menos entradas que a vaga mínima ainda
 * guarda a sua (o total passa do teto por no máximo vaga × contas liberadas); passou da vaga, troca a própria.
 */
import { createHash } from 'node:crypto';

export const DEFAULT_IDEMPOTENCY_TTL_MS = 120_000;
export const DEFAULT_MAX_IDEMPOTENCY_ENTRIES = 5000;
export const DEFAULT_MAX_IDEMPOTENCY_ENTRIES_PER_ACCOUNT = 500;
export const DEFAULT_RESERVED_IDEMPOTENCY_ENTRIES_PER_ACCOUNT = 10;

export const IDEMPOTENT_TOOL_NAMES = Object.freeze(new Set([
  'praxis.captures.add_text',
  'praxis.purchases.add',
  'praxis.business.events.create',
  'praxis.tasks.create',
  'praxis.habits.create',
  'praxis.focus.log',
  'praxis.goals.create',
  'praxis.ideas.add',
  'praxis.finance.transactions.create',
  'praxis.content.create',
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
  reservedPerAccount = DEFAULT_RESERVED_IDEMPOTENCY_ENTRIES_PER_ACCOUNT,
  accountCount = null,
  now = () => Date.now(),
} = {}) {
  const reserved = Math.max(0, Math.min(Number(reservedPerAccount) || 0, maxEntriesPerAccount));
  const accounts = new Map();
  const inFlight = new Map();
  const inFlightByAccount = new Map();
  let totalCompleted = 0;

  // I-3 (reteste 2): além da vaga mínima por conta, limita cada conta a <= total/(contas+1)
  // quando o número de contas liberadas é conhecido.
  function effectivePerAccountLimit() {
    if (accountCount === null || accountCount === undefined) return maxEntriesPerAccount;
    const raw = typeof accountCount === 'function' ? accountCount() : accountCount;
    const count = Number.isFinite(Number(raw)) && Number(raw) >= 0 ? Math.floor(Number(raw)) : 0;
    const fairCap = Math.floor(maxEntries / (count + 1));
    const floor = reserved > 0 ? Math.min(reserved, maxEntriesPerAccount) : 0;
    if (fairCap >= floor) return Math.min(maxEntriesPerAccount, fairCap);
    return floor;
  }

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
    const perAccountCap = effectivePerAccountLimit();
    if (maxEntries <= 0 || perAccountCap <= 0) return false;

    const acctMap = accounts.get(acctKey);
    if (acctMap && acctMap.size >= perAccountCap) {
      sweepAccountExpired(acctKey, currentNow);
      while ((accounts.get(acctKey)?.size ?? 0) >= perAccountCap) {
        if (!evictOldestFromAccount(acctKey)) break;
      }
    }

    if (totalCompleted >= maxEntries) {
      sweepAllExpired(currentNow);
    }

    // Se ainda atingir o teto global, expulsa primeiro da própria conta (nunca da vizinha), só acima da vaga mínima.
    while (totalCompleted >= maxEntries && (accounts.get(acctKey)?.size ?? 0) >= Math.max(1, reserved)) {
      if (!evictOldestFromAccount(acctKey)) break;
    }

    // Teto global cheio com outras contas: não expulsa outra conta; dentro da vaga mínima, guarda mesmo assim.
    return totalCompleted < maxEntries || (accounts.get(acctKey)?.size ?? 0) < reserved;
  }

  function canAccept(acctKey, currentNow) {
    if (maxEntries <= 0 || maxEntriesPerAccount <= 0) return false;
    if (totalCompleted + inFlight.size < maxEntries) return true;
    sweepAllExpired(currentNow);
    if (totalCompleted + inFlight.size < maxEntries) return true;
    const ownCompleted = accounts.get(acctKey)?.size ?? 0;
    const ownInFlight = inFlightByAccount.get(acctKey) ?? 0;
    return ownCompleted > ownInFlight || ownCompleted + ownInFlight < reserved;
  }

  function retryAfterCapacity(currentNow) {
    let earliestFreeMs = Infinity;
    for (const acctMap of accounts.values()) {
      for (const entry of acctMap.values()) {
        const freeAt = entry.createdAt + ttlMs;
        if (freeAt < earliestFreeMs) earliestFreeMs = freeAt;
      }
    }
    if (!Number.isFinite(earliestFreeMs)) {
      return Math.max(1, Math.ceil(ttlMs / 1000));
    }
    return Math.max(1, Math.ceil((earliestFreeMs - currentNow) / 1000));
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

    // FROZEN 12.9 (N9): com o total cheio e a conta sem entrada própria para liberar vaga,
    // a escrita idempotente não executa e devolve 429 rate_limited (retryable: true).
    if (!canAccept(acctKey, currentNow)) {
      const retryAfterSeconds = retryAfterCapacity(currentNow);
      const errorPayload = {
        code: 'rate_limited',
        message: 'Limite temporário de memória MCP atingido. Tente novamente em instantes.',
        retryable: true,
      };
      return {
        result: {
          content: [{ type: 'text', text: JSON.stringify({ error: errorPayload }) }],
          isError: true,
        },
        replayed: false,
        rejected: true,
        status: 429,
        error: errorPayload,
        retryAfterSeconds,
      };
    }

    const promise = Promise.resolve().then(() => execute());
    inFlight.set(key, promise);
    inFlightByAccount.set(acctKey, (inFlightByAccount.get(acctKey) ?? 0) + 1);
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
      const remainingInFlight = (inFlightByAccount.get(acctKey) ?? 1) - 1;
      if (remainingInFlight <= 0) inFlightByAccount.delete(acctKey);
      else inFlightByAccount.set(acctKey, remainingInFlight);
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
    inFlightByAccount.clear();
    totalCompleted = 0;
  }

  return { run, clear, makeKey, sizeForAccount, size, effectivePerAccountLimit };
}
