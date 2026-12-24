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
