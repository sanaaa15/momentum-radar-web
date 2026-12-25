self.addEventListener('push', event => {
  event.waitUntil((async () => {
    let payload;
    try { payload = event.data?.json(); } catch { return; }
    if (!payload || typeof payload !== 'object') return;
    const { alertId, eventId, title, body, expiresAt } = payload;
    const safeId = value => typeof value === 'string' && /^[A-Za-z0-9:_-]{1,128}$/.test(value);
    const expiry = typeof expiresAt === 'string' ? Date.parse(expiresAt) : NaN;
    if (!safeId(alertId) || !safeId(eventId) || !Number.isFinite(expiry) || expiry <= Date.now() ||
        typeof title !== 'string' || !title.trim() || typeof body !== 'string' || !body.trim()) return;
    await self.registration.showNotification(title.slice(0, 120), {
      body: body.slice(0, 500), tag: eventId, icon: './radar128.png', silent: false,
      data: { path: './#' + encodeURIComponent(alertId) }
    });
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = new URL(event.notification.data?.path || './', self.registration.scope);
  if (target.origin !== self.location.origin) return;
  event.waitUntil((async () => {
    const windows = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find(client => new URL(client.url).pathname === target.pathname);
    if (!existing) return clients.openWindow(target.href);
    await existing.focus();
    existing.postMessage({ type: 'show-signal', hash: target.hash });
  })());
});
