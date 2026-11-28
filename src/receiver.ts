import { positiveInteger } from './cover.js';
import { matchesSubscription } from './routing.js';
import type { GeoEvent, SubscriptionPlan } from './types.js';

export interface DedupeStore {
  claim(key: string): boolean | Promise<boolean>;
}

export function createMemoryDedupe(options: { ttlMs?: number; maxEntries?: number; now?: () => number } = {}): DedupeStore {
  const ttlMs = positiveInteger(options.ttlMs ?? 86_400_000, 'ttlMs');
  const maxEntries = positiveInteger(options.maxEntries ?? 10_000, 'maxEntries');
  const now = options.now ?? Date.now;
  const entries = new Map<string, number>();
  return {
    claim(key) {
      const time = now();
      for (const [id, expires] of entries) {
        if (expires <= time) entries.delete(id);
      }
      if (entries.has(key)) return false;
      if (entries.size >= maxEntries) entries.delete(entries.keys().next().value!);
      entries.set(key, time + ttlMs);
      return true;
    },
  };
}

export function createReceiver(options: { dedupe?: DedupeStore } = {}) {
  const dedupe = options.dedupe ?? createMemoryDedupe();
  return {
    async accept(subscription: SubscriptionPlan, event: GeoEvent): Promise<boolean> {
      if (!matchesSubscription(subscription, event)) return false;
      return dedupe.claim(JSON.stringify([event.namespace, event.mode, event.topicId, event.id]));
    },
  };
}
