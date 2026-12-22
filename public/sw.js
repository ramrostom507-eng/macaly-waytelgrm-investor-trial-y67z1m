/* WAYTELGRM service worker.
 * Deliberately cache-free (no stale-app risk). It shows push notifications,
 * handles clicks, and asks open windows to renew an expired subscription. */
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let data = {}
  try { data = event.data ? event.data.json() : {} } catch { /* ignore */ }
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    // The person is looking at the app: the in-app UI already shows it (calls always ring).
    if (data.kind !== 'call' && data.kind !== 'test' && wins.some((c) => c.visibilityState === 'visible')) {
      wins.forEach((c) => c.postMessage({ type: 'push-received', data }))
      return
    }
    // A "message" push that carries a callId is a missed-call alert.
    const isCall = data.kind === 'call'
    const isMissed = data.kind === 'message' && !!data.callId
    await self.registration.showNotification(data.title || 'WAYTELGRM', {
      body: data.body || '',
      icon: '/logo192.png',
      badge: '/favicon-96.png',
      tag: data.tag || 'wateelgram', // one notification per chat / call
      // Every push alerts again (sound/vibration) even when it replaces the chat's earlier notification;
      // without this, Android swaps the notification silently and the 2nd message in a chat makes no sound.
      renotify: true,
      requireInteraction: isCall,
      silent: false,
      timestamp: Date.now(),
      // Rings long for a call, a double buzz for a missed call, short for a message.
      vibrate: isCall ? [500, 250, 500, 250, 500, 250, 500] : isMissed ? [300, 150, 300] : [150, 80, 150],
      data: { url: data.conversationId ? '/c/' + data.conversationId : '/' },
    })
  })())
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || '/'
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) if ('focus' in c) { c.navigate(url); return c.focus() }
      return self.clients.openWindow(url)
    }),
  )
})

// The browser rotated/expired the subscription: windows re-register on next load,
// and immediately if one is open.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) =>
      list.forEach((c) => c.postMessage({ type: 'push-resubscribe' })),
    ),
  )
})
