import { initializeApp } from 'firebase/app';
import { getMessaging, onBackgroundMessage } from 'firebase/messaging/sw';
import firebaseConfig from './firebase-config.json';
import { receiveData } from './storage';

const sw = globalThis as unknown as ServiceWorkerGlobalScope;
sw.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const clients = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = clients.find(client => new URL(client.url).origin === sw.location.origin);
    if (client) await (client as WindowClient).focus();
    else await sw.clients.openWindow('/');
  })());
});
onBackgroundMessage(getMessaging(initializeApp(firebaseConfig)), async payload => {
  if (!payload.data) return;
  let received;
  try { received = await receiveData(payload.data); } catch { return; }
  if (!received) return;
  const data = received.event.data;
  const content = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  await sw.registration.showNotification(typeof content.title === 'string' ? content.title : 'Nearby on geontfy', {
    body: typeof content.body === 'string' ? content.body : `New update in ${received.event.topicId}`,
    icon: '/icon.svg', tag: `${received.event.topicId}:${received.event.id}`,
  });
  const clients = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
  clients.forEach(client => client.postMessage({ type: 'geontfy:message' }));
});
