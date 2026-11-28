import { fromFcmData, matchesSubscription } from 'geontfy';
import type { GeoEvent } from 'geontfy';
import { emptyState, geo, isActive } from './model';
import type { StoredState } from './model';

let database: Promise<IDBDatabase>;
export function openDatabase(): Promise<IDBDatabase> {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('geontfy-web-v1', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('state');
      request.result.createObjectStore('events');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('Browser storage is unavailable. Enable site storage to subscribe.'));
  });
  return database;
}
export async function readState(): Promise<StoredState> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction('state').objectStore('state').get('current');
    request.onsuccess = () => resolve(request.result ?? emptyState());
    request.onerror = () => reject(request.error);
  });
}
export async function writeState(state: StoredState): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('state', 'readwrite');
    transaction.objectStore('state').put(state, 'current');
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
}
export interface ReceivedEvent { event: GeoEvent; receivedAt: number }
export async function receiveData(data: Record<string, string>): Promise<ReceivedEvent | null> {
  const event = fromFcmData(data);
  const state = await readState();
  const relevant = state.subscriptions.some(sub => isActive(sub, state.activeTopics)
    && matchesSubscription(geo.subscribe(sub.topicId, sub.position), event));
  if (!relevant) return null;
  const db = await openDatabase();
  const key = JSON.stringify([event.namespace, event.mode, event.topicId, event.id]);
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('events', 'readwrite');
    const store = transaction.objectStore('events');
    const request = store.get(key);
    let accepted: ReceivedEvent | null = null;
    request.onsuccess = () => {
      if (!request.result || request.result.receivedAt < Date.now() - 86_400_000) {
        accepted = { event, receivedAt: Date.now() };
        store.put(accepted, key);
      }
    };
    transaction.oncomplete = () => resolve(accepted);
    transaction.onerror = () => reject(transaction.error);
  });
}
export async function recentEvents(): Promise<ReceivedEvent[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('events', 'readwrite');
    const store = transaction.objectStore('events');
    const request = store.openCursor();
    const events: ReceivedEvent[] = [];
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      if (cursor.value.receivedAt < Date.now() - 86_400_000) cursor.delete();
      else events.push(cursor.value);
      cursor.continue();
    };
    transaction.oncomplete = () => resolve(events.sort((a, b) => b.receivedAt - a.receivedAt).slice(0, 20));
    transaction.onerror = () => reject(transaction.error);
  });
}
