/**
 * Limite em memória por chave arbitrária (uid do Firebase, conta), janela deslizante.
 * check() só olha; hit() registra; consume() faz os dois quando cabe; release() devolve a reserva mais nova
 * (reautenticação reserva a tentativa antes do bcrypt e devolve na senha certa, QA r1 Q2).
 * Usado pelo login Firebase (10 por uid, FROZEN 5.2) e pela reautenticação (5 erros por conta, 5.9 e 12.3).
 */
export function createKeyedRateLimiter({ windowMs, max, maxTrackedKeys = 5000, now = () => Date.now() }) {
  const hits = new Map();

  function bucketFor(key, cutoff) {
    const list = hits.get(key);
    if (!list) return null;
    while (list.length && list[0] <= cutoff) list.shift();
    if (list.length === 0) {
      hits.delete(key);
      return null;
    }
    return list;
  }

  function check(key) {
    const current = now();
    const list = bucketFor(String(key), current - windowMs);
    if (list && list.length >= max) {
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((list[0] + windowMs - current) / 1000)) };
    }
    return { allowed: true };
  }

  function hit(key) {
    const current = now();
    const cutoff = current - windowMs;
    const name = String(key);
    let list = bucketFor(name, cutoff);
    if (!list) {
      if (hits.size >= maxTrackedKeys) {
        for (const [other] of hits) {
          bucketFor(other, cutoff);
          if (hits.size < maxTrackedKeys) break;
        }
        // Ainda cheio: descarta a chave mais antiga (o teto global de cada rota segue valendo).
        if (hits.size >= maxTrackedKeys) hits.delete(hits.keys().next().value);
      }
      list = [];
      hits.set(name, list);
    }
    list.push(current);
  }

  function consume(key) {
    const result = check(key);
    if (result.allowed) hit(key);
    return result;
  }

  function release(key) {
    const name = String(key);
    const list = hits.get(name);
    if (!list) return;
    list.pop();
    if (list.length === 0) hits.delete(name);
  }

  return { check, hit, consume, release, reset: () => hits.clear() };
}
