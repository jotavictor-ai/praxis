const budgets = new WeakMap();
const WINDOW_MS = 60_000;
const MAX_CALLS = 20;
const MAX_ACTIVE = 2;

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

export function reserveModelCall(app, req, res) {
  const reservation = modelRequestBudgetFor(app).acquire(req.praxisOwner ?? req.praxisAuth?.user?.id);
  if (reservation.release) return reservation.release;
  res.set('Retry-After', String(reservation.retryAfter));
  res.status(429).json({ error: 'model_rate_limited' });
  return null;
}
