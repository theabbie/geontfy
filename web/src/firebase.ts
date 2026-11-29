import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously } from 'firebase/auth';
import { getMessaging, getToken, isSupported, onMessage } from 'firebase/messaging';
import firebaseConfig from './firebase-config.json';
import { readState, receiveData, writeState } from './storage';
import type { StoredState, Subscription } from './model';

export interface AppConfig { recaptchaSiteKey: string; backendUrl: string; vapidKey: string; tileUrl: string }
export const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
let listenerInstalled = false;

export async function synchronizeSubscriptions(subscriptions: Subscription[], config: AppConfig): Promise<StoredState> {
  if (!await isSupported()) throw new Error('This browser does not support web push. Try Chrome, Edge or Firefox. On iOS, add this site to your Home Screen first.');
  if (Notification.permission !== 'granted') throw new Error('Allow notifications in your browser to subscribe.');
  if (!config.backendUrl || !config.vapidKey) throw new Error('Web push is not configured yet.');
  await auth.authStateReady();
  const user = auth.currentUser ?? (await signInAnonymously(auth)).user;
  const registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js', { scope: '/' });
  await navigator.serviceWorker.ready;
  const messaging = getMessaging(app);
  if (!listenerInstalled) {
    onMessage(messaging, async payload => {
      try {
        if (payload.data && await receiveData(payload.data)) window.dispatchEvent(new Event('geontfy:message'));
      } catch { window.dispatchEvent(new Event('geontfy:invalid-message')); }
    });
    listenerInstalled = true;
  }
  const token = await getToken(messaging, { vapidKey: config.vapidKey, serviceWorkerRegistration: registration });
  const previous = await readState();
  const idToken = await user.getIdToken();
  async function update(registrationToken: string, desired: Subscription[], previousTopics: string[]) {
    const response = await fetch(`${config.backendUrl}/subscriptions`, {
      method: 'POST', headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: registrationToken, subscriptions: desired.map(({ topicId, position }) => ({ topicId, position })), previousTopics }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? 'Subscription service is unavailable. Try again.');
    return result as { activeTopics: string[]; complete: boolean; pending?: boolean; failures: { message: string }[] };
  }
  let result;
  let activeTopics = previous.token === token ? previous.activeTopics : [];
  do {
    result = await update(token, subscriptions, activeTopics);
    activeTopics = result.activeTopics;
    await writeState({ token, subscriptions, activeTopics });
  } while (result.pending && !result.failures.length);
  const state = { token, subscriptions, activeTopics };
  if (!result.complete) throw new Error(result.failures[0]?.message ?? 'Some subscriptions need another attempt. Use Retry sync.');
  if (previous.token && previous.token !== token && previous.activeTopics.length) {
    let remaining = previous.activeTopics;
    try {
      let cleanup;
      do {
        cleanup = await update(previous.token, [], remaining);
        remaining = cleanup.activeTopics;
      } while (cleanup.pending && !cleanup.failures.length);
    } catch {}
  }
  return state;
}

export async function resumeForegroundMessages(): Promise<void> {
  if (listenerInstalled || !await isSupported() || Notification.permission !== 'granted') return;
  onMessage(getMessaging(app), async payload => {
    try {
      if (payload.data && await receiveData(payload.data)) window.dispatchEvent(new Event('geontfy:message'));
    } catch { window.dispatchEvent(new Event('geontfy:invalid-message')); }
  });
  listenerInstalled = true;
}

async function publishRequest(path: string, body: unknown, config: AppConfig) {
  if (!config?.backendUrl) throw new Error('Publishing service is not configured.');
  await auth.authStateReady();
  const user = auth.currentUser ?? (await signInAnonymously(auth)).user;
  const response = await fetch(`${config.backendUrl}${path}`, {
    method: 'POST', headers: { Authorization: `Bearer ${await user.getIdToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'Publishing service is unavailable. Retry with the same message.');
  return result;
}

export async function authorizePublish(input: import('./publishing').PendingPublication['input'], captchaToken: string, config: AppConfig): Promise<string> {
  const result = await publishRequest('/publish/authorize', { ...input, captchaToken }, config);
  return result.publishGrant;
}
export async function sendPublishBatch(body: import('./publishing').PendingPublication['input'] & { topics: string[] }, config: AppConfig, publishGrant: string): Promise<import('./publishing').PublishBatchResult> {
  return publishRequest('/publish', { ...body, publishGrant }, config);
}
