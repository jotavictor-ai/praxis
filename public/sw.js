function praxisUrl(value) {
  const home = self.location.origin + '/';
  try {
    const url = new URL(value || '/', home);
    return url.origin === self.location.origin ? url.href : home;
  } catch { return home; }
}

self.addEventListener('push', event => {
  let message;
  try { message = event.data?.json(); } catch { /* Usa o aviso simples da Praxis. */ }
  event.waitUntil(self.registration.showNotification(message?.title || 'Praxis', {
    body: message?.body || 'Abra a Praxis para ver seu dia.',
    icon: '/icon-192.png', badge: '/favicon-32.png', tag: message?.tag || 'praxis',
    data: { url: praxisUrl(message?.url) },
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = praxisUrl(event.notification.data?.url);
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = windows.find(w => w.url === url) || windows.find(w => new URL(w.url).origin === self.location.origin);
    if (client) {
      try {
        const target = client.url === url ? client : await client.navigate(url);
        if (target) return await target.focus();
      } catch { /* A janela pode ter sido fechada durante o clique. */ }
    }
    return self.clients.openWindow(url);
  })());
});
