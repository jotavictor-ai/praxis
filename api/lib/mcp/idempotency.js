/**
 * Janela de repetição (idempotência) de 120 s em memória para as 4 escritas (FROZEN §8):
 * captures.add_text, purchases.add, business.events.create e tasks.create.
 * Chave: (conta, cliente, ferramenta, SHA-256 da entrada normalizada).
 */
import { createHash } from 'node:crypto';

export const DEFAULT_IDEMPOTENCY_TTL_MS = 120_000;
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
  maxEntries = 5000,
  now = () => Date.now(),
} = {}) {
  const completed = new Map();
  const inFlight = new Map();

  function sweep(currentNow) {
    for (const [key, entry] of completed) {
      if (currentNow - entry.createdAt >= ttlMs) {
        completed.delete(key);
      }
    }
    while (completed.size >= maxEntries) {
      const oldestKey = completed.keys().next().value;
      if (oldestKey === undefined) break;
      completed.delete(oldestKey);
    }
  }

  function makeKey({ userId, clientId, toolName, input }) {
    return `${userId}::${clientId}::${toolName}::${hashNormalizedInput(input)}`;
  }

  async function run({ userId, clientId, toolName, input }, execute) {
    const currentNow = now();
    const key = makeKey({ userId, clientId, toolName, input });

    const existing = completed.get(key);
    if (existing) {
      if (currentNow - existing.createdAt < ttlMs) {
        return { result: existing.result, replayed: true };
      }
      completed.delete(key);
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
        if (completed.size >= maxEntries) sweep(storedAt);
        completed.set(key, { createdAt: storedAt, result });
      }
      return { result, replayed: false };
    } finally {
      inFlight.delete(key);
    }
  }

  function clear() {
    completed.clear();
    inFlight.clear();
  }

  return { run, clear, makeKey };
}
