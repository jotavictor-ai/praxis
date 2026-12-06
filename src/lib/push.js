export function browserPushEnvironment() {
  return {
    secure: window.isSecureContext, serviceWorker: navigator.serviceWorker, PushManager: window.PushManager,
    Notification: window.Notification, userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints,
    standalone: navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches,
  };
}

export function deviceCapabilities(env) {
  const ios = /iPhone|iPad|iPod/i.test(env.userAgent) || (/Macintosh/i.test(env.userAgent) && env.maxTouchPoints > 1);
  return { needsInstall: ios && !env.standalone, supported: Boolean(env.secure && env.serviceWorker && env.PushManager && env.Notification),
    permission: env.Notification?.permission ?? 'default' };
}

export function deviceState(capabilities, subscribed) {
  if (capabilities.needsInstall) return 'install';
  if (!capabilities.supported) return 'unsupported';
  if (capabilities.permission === 'denied') return 'blocked';
  if (capabilities.permission === 'granted' && subscribed) return 'active';
  return 'ready';
}

export async function currentSubscription(env = browserPushEnvironment()) {
  if (!deviceCapabilities(env).supported) return null;
  const registration = await env.serviceWorker.getRegistration('/');
  return await registration?.pushManager?.getSubscription() ?? null;
}

function keyBytes(value) {
  const raw = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}

export async function enablePush(api, env = browserPushEnvironment()) {
  const cap = deviceCapabilities(env);
  if (!cap.supported || cap.needsInstall) throw new Error('Este navegador precisa de suporte a notificações.');
  // No iPhone, o pedido tem que acontecer no gesto do toque, antes da primeira chamada de rede.
  const permission = cap.permission === 'default' ? await env.Notification.requestPermission() : cap.permission;
  if (permission !== 'granted') throw new Error('A permissão para enviar notificações não foi concedida.');
  const { publicKey } = await api.publicKey();
  const key = keyBytes(publicKey);
  await env.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
  const registration = await env.serviceWorker.ready;
  let sub = await registration.pushManager.getSubscription();
  const old = sub?.options?.applicationServerKey;
  if (old && (old.byteLength !== key.length || !new Uint8Array(old).every((v, i) => v === key[i]))) {
    await api.unsubscribe(sub.endpoint);
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await api.subscribe(sub.toJSON());
}

export async function disablePush(api, env = browserPushEnvironment()) {
  const sub = await currentSubscription(env);
  if (!sub) return;
  await api.unsubscribe(sub.endpoint);
  await sub.unsubscribe();
}
