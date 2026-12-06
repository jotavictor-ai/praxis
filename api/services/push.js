import { randomUUID } from 'node:crypto';
import { sendWebPush, subscriptionKeys } from '../lib/webPush.js';
import { PUSH_TIME } from '../lib/pushReminders.js';
import { DEFAULT_PUSH_ROW, subscriptionId } from '../storage/domains/push.js';

const flags = ['tasks_enabled', 'habits_enabled', 'closing_enabled'];
const times = ['closing_time', 'quiet_start', 'quiet_end'];
const testMessage = { title: 'Praxis', body: 'O aviso de teste chegou a este aparelho.', url: '/configuracoes', tag: 'praxis-teste' };

// A URL vem do navegador. Só serviços de entrega conhecidos podem receber um POST do servidor.
const providers = ['fcm.googleapis.com', 'push.services.mozilla.com', 'push.apple.com', 'notify.windows.com'];
export function validEndpoint(value) {
  if (typeof value !== 'string' || value.length > 4096 || /[\s\\#]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
    if (!providers.some(host => url.hostname === host || url.hostname.endsWith('.' + host))) return null;
    return url.href;
  } catch { return null; }
}

function deviceLabel(agent) {
  const os = ['iPhone', 'iPad', 'Android', 'Windows', 'Mac', 'Linux'].find(name => agent.includes(name));
  const browser = /Edg\//.test(agent) ? 'Edge' : ['Firefox', 'Chrome', 'Safari'].find(name => agent.includes(name));
  return [os, browser].filter(Boolean).join(' · ') || 'Navegador';
}

export function parseSubscription(body, agent) {
  const endpoint = validEndpoint(body?.endpoint);
  if (!endpoint || !body.keys) return null;
  try {
    subscriptionKeys(body.keys);
    const { auth, p256dh } = body.keys;
    return { endpoint, auth, p256dh, device_label: deviceLabel(agent || '') };
  } catch { return null; }
}

export function parsePreferences(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const fields = {};
  for (const [field, value] of Object.entries(body)) {
    if (flags.includes(field) && typeof value === 'boolean') fields[field] = Number(value);
    else if (field === 'lead_minutes' && [0, 5, 10, 15].includes(value)) fields[field] = value;
    else if (times.includes(field) && typeof value === 'string' && PUSH_TIME.test(value)) fields[field] = value;
    else return null;
  }
  return fields;
}

export function publicPreferences(row = DEFAULT_PUSH_ROW) {
  const { id, last_test_at, ...prefs } = row;
  for (const key of flags) prefs[key] = Boolean(prefs[key]);
  return prefs;
}

export function createPushService({ storage, config, now = () => new Date(), send = sendWebPush }) {
  const activeDevices = async () => (await storage.pushSubscriptions.list()).filter(row => !row.disabled_at);
  const preferences = async () => publicPreferences(await storage.pushPreferences.get() ?? DEFAULT_PUSH_ROW);

  async function status(endpoint) {
    const devices = await activeDevices();
    return { preferences: await preferences(), activeDevices: devices.length, subscribed: devices.some(row => row.endpoint === endpoint) };
  }

  async function subscribe(input) {
    const id = subscriptionId(input.endpoint);
    return storage.transaction(async tx => {
      const old = await tx.pushSubscriptions.get(id);
      const same = old && !old.disabled_at && old.p256dh === input.p256dh && old.auth === input.auth;
      const row = { id, ...input, created_at: old?.created_at ?? now().toISOString(),
        generation: same ? old.generation : randomUUID(), failure_count: same ? old.failure_count : 0,
        last_success_at: old?.last_success_at ?? null, disabled_at: null };
      await tx.pushSubscriptions.save(row);
      return { id, device_label: row.device_label };
    });
  }

  const unsubscribe = endpoint => storage.pushSubscriptions.remove(subscriptionId(endpoint));
  async function updatePreferences(fields) {
    return storage.transaction(async tx => {
      const row = { ...(await tx.pushPreferences.get() ?? DEFAULT_PUSH_ROW), ...fields };
      await tx.pushPreferences.save(row);
      return publicPreferences(row);
    });
  }

  async function deliver(device, payload, options = {}) {
    const active = await storage.pushSubscriptions.get(device.id);
    if (!active || active.disabled_at || active.generation !== device.generation) return { result: 'inactive' };
    const topic = /^[\w-]{1,32}$/.test(payload.tag) ? payload.tag : subscriptionId(payload.tag).slice(0, 32);
    const answer = await send(config, device, payload, { ...options, topic });
    await storage.transaction(async tx => {
      const current = await tx.pushSubscriptions.get(device.id);
      // Uma resposta antiga não pode apagar uma inscrição recriada enquanto a rede respondia.
      if (!current || current.generation !== device.generation) return;
      if (answer.result === 'gone') return tx.pushSubscriptions.remove(device.id);
      if (current.disabled_at) return;
      const stamp = now().toISOString();
      const success = answer.result === 'delivered';
      const failures = success ? 0 : current.failure_count + 1;
      await tx.pushSubscriptions.save({ ...current, failure_count: failures,
        last_success_at: success ? stamp : current.last_success_at,
        disabled_at: failures >= 5 ? current.disabled_at ?? stamp : null });
    });
    return answer;
  }

  async function test() {
    const wait = await storage.transaction(async tx => {
      const row = await tx.pushPreferences.get() ?? DEFAULT_PUSH_ROW;
      const stamp = now();
      const remaining = Date.parse(row.last_test_at) + 30000 - stamp.getTime();
      if (remaining > 0) return Math.ceil(remaining / 1000);
      await tx.pushPreferences.save({ ...row, last_test_at: stamp.toISOString() });
      return 0;
    });
    if (wait) return { wait };
    const devices = await activeDevices();
    const results = await Promise.all(devices.map(device => deliver(device, testMessage)));
    const delivered = results.filter(r => r.result === 'delivered').length;
    return { delivered, failed: results.length - delivered };
  }

  return { publicKey: config?.publicKey, status, subscribe, unsubscribe, preferences, updatePreferences, activeDevices, deliver, test };
}
