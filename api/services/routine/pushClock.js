import { fortalezaDay } from '../../lib/dayStreak.js';
import { groupReminders, selectReminders } from '../../lib/pushReminders.js';
import { deliveryId } from '../../storage/domains/push.js';

const chunkSize = 200; // Abaixo do limite de gravações por transação do Firestore.
const totals = () => ({ delivered: 0, failed: 0, hosts: [] });

function summary(states) {
  const results = new Set(Object.values(states).map(entry => entry.result));
  return results.size === 1 ? [...results][0] : 'mixed';
}

// A transação pode ser repetida pelo Firestore. Só devolve trabalho depois de confirmar
// a reserva no banco. Uma reserva sem resposta permanece consumida, mesmo após reinício.
async function reserve(storage, items, devices, now) {
  return storage.transaction(async tx => {
    const rows = await Promise.all(items.map(i => tx.pushDeliveries.get(deliveryId(i))));
    const work = [];
    for (const [index, item] of items.entries()) {
      const old = rows[index];
      const states = old ? JSON.parse(old.devices_json) : {};
      const targets = devices.filter(dev => {
        const entry = states[dev.id];
        return !old || (entry?.result === 'retry' && entry.generation === dev.generation && entry.after <= now.getTime());
      });
      if (!targets.length) continue;
      for (const dev of targets) states[dev.id] = { result: 'reserved', generation: dev.generation };
      const { kind, item_id, local_date, item_time } = item;
      await tx.pushDeliveries.save({
        id: deliveryId(item), kind, item_id, local_date, item_time, sent_at: now.toISOString(),
        result: summary(states), devices_json: JSON.stringify(states),
      });
      work.push({ item, targets });
    }
    return work;
  });
}

async function record(storage, items, device, answer, now) {
  await storage.transaction(async tx => {
    const marks = await Promise.all(items.map(item => tx.pushDeliveries.get(deliveryId(item))));
    for (const mark of marks) {
      if (!mark) continue;
      const states = JSON.parse(mark.devices_json);
      const entry = states[device.id];
      if (entry?.generation !== device.generation || entry.result !== 'reserved') continue;
      entry.result = answer.result;
      if (answer.result === 'retry') entry.after = now.getTime() + (answer.retryAfterMs ?? 60000);
      await tx.pushDeliveries.save({ ...mark, result: summary(states), devices_json: JSON.stringify(states) });
    }
  });
}

export function createReminderRunner({ storage, push, now = () => new Date() }) {
  return async function runOwner(signal) {
    const result = totals();
    if (!push.publicKey || signal?.aborted) return result;
    const devices = await push.activeDevices();
    if (!devices.length) return result;
    const stamp = now();
    const date = fortalezaDay(stamp);
    const preferences = await push.preferences();
    if (!preferences.tasks_enabled && !preferences.habits_enabled && !preferences.closing_enabled) return result;
    const [tasks, habits, logs] = await Promise.all([
      storage.tasks.search({ date, limit: Number.MAX_SAFE_INTEGER, offset: 0 }),
      storage.habits.list({ status: 'active' }), storage.habitLogs.list({ date }),
    ]);
    const inputs = { tasks, habits, logs, preferences };
    const due = selectReminders({ ...inputs, now: stamp });
    const byDevice = new Map();
    for (let offset = 0; offset < due.length; offset += chunkSize) {
      const work = await reserve(storage, due.slice(offset, offset + chunkSize), devices, stamp);
      for (const { item, targets } of work) for (const device of targets) {
        if (!byDevice.has(device.id)) byDevice.set(device.id, []);
        byDevice.get(device.id).push(item);
      }
    }
    const hosts = new Set();
    for (const device of devices) {
      const planned = byDevice.get(device.id) ?? [];
      for (const batch of groupReminders(planned)) {
        if (signal?.aborted) break;
        // Uma rede lenta pode atravessar o início do silêncio ou o fim da janela.
        const instant = now();
        let items = batch.items;
        if (Math.floor(instant.getTime() / 60000) !== Math.floor(stamp.getTime() / 60000)) {
          const live = new Map(selectReminders({ ...inputs, now: instant }).map(i => [deliveryId(i), i]));
          items = items.map(i => live.get(deliveryId(i))).filter(Boolean);
        }
        for (const group of groupReminders(items)) {
          const answer = await push.deliver(device, group.payload, { signal });
          if (answer.result === 'inactive') continue;
          hosts.add(new URL(device.endpoint).hostname);
          if (answer.result === 'delivered') result.delivered++;
          else result.failed++;
          for (let offset = 0; offset < group.items.length; offset += chunkSize) {
            await record(storage, group.items.slice(offset, offset + chunkSize), device, answer, now());
          }
        }
      }
    }
    return { ...result, hosts: [...hosts] };
  };
}

export function createPushClock({ forEachOwnerAsync, runOwner, log = console.log }) {
  let timer, pending, controller;
  async function pass() {
    const counts = totals(), hosts = new Set();
    await forEachOwnerAsync('lembretes', async () => {
      const result = await runOwner(controller.signal);
      counts.delivered += result.delivered;
      counts.failed += result.failed;
      for (const host of result.hosts) hosts.add(host);
    });
    if (counts.delivered || counts.failed) log('[push] entregues=' + counts.delivered + ' falhas=' + counts.failed + ' serviços=' + [...hosts].sort().join(','));
  }
  function tick() {
    if (!controller || controller.signal.aborted) return;
    pending ??= pass().catch(() => log('[push] Não foi possível conferir os lembretes.')).finally(() => { pending = null; });
    return pending;
  }
  return {
    tick,
    start() {
      if (timer) return;
      controller = new AbortController();
      timer = setInterval(tick, 60000).unref();
      void tick();
    },
    async stop() {
      clearInterval(timer);
      timer = null;
      controller?.abort();
      await pending;
    },
  };
}
