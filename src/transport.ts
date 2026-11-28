import type { GeoEvent, JsonValue, PublicationPlan, SubscriptionPlan } from './types.js';

export interface PublishTransport {
  publish(topic: string, event: GeoEvent): Promise<unknown>;
}
export interface SubscriptionTransport {
  subscribe(topic: string): Promise<unknown>;
  unsubscribe(topic: string): Promise<unknown>;
}
export interface TopicFailure {
  topic: string;
  error: unknown;
}
export interface DispatchResult {
  succeeded: string[];
  failed: TopicFailure[];
}

export async function dispatch<T extends JsonValue>(plan: PublicationPlan<T>, transport: PublishTransport): Promise<DispatchResult> {
  const result: DispatchResult = { succeeded: [], failed: [] };
  for (const topic of new Set(plan.topics)) {
    try {
      await transport.publish(topic, plan.event);
      result.succeeded.push(topic);
    } catch (error) {
      result.failed.push({ topic, error });
    }
  }
  return result;
}

export function subscriptionDiff(previous: readonly string[], next: readonly string[]) {
  const before = new Set(previous), after = new Set(next);
  return {
    subscribe: [...after].filter(topic => !before.has(topic)),
    unsubscribe: [...before].filter(topic => !after.has(topic)),
  };
}

export async function reconcileSubscriptions(
  previous: readonly string[], next: SubscriptionPlan | readonly string[], transport: SubscriptionTransport,
) {
  const desired = 'topics' in next ? next.topics : next;
  const changes = subscriptionDiff(previous, desired);
  const active = new Set(previous);
  const failed: (TopicFailure & { operation: 'subscribe' | 'unsubscribe' })[] = [];
  for (const topic of changes.subscribe) {
    try {
      await transport.subscribe(topic);
      active.add(topic);
    } catch (error) {
      failed.push({ topic, error, operation: 'subscribe' });
    }
  }
  if (!failed.length) {
    for (const topic of changes.unsubscribe) {
      try {
        await transport.unsubscribe(topic);
        active.delete(topic);
      } catch (error) {
        failed.push({ topic, error, operation: 'unsubscribe' });
      }
    }
  }
  return { active: [...active], failed };
}
