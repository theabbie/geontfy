import * as core from 'geontfy';
import { encodeGeohash } from 'geontfy';
import { createBoundedGeontfy } from '../../shared/coverage.js';
import type { Position } from 'geontfy';

export const geo = createBoundedGeontfy(core, { precision: 9, maxCells: 512 });
export interface Subscription {
  id: string;
  topicId: string;
  position: Position;
  createdAt: number;
}
export interface StoredState {
  subscriptions: Subscription[];
  activeTopics: string[];
  token?: string;
}
export const emptyState = (): StoredState => ({ subscriptions: [], activeTopics: [] });
export function makeSubscription(topicId: string, position: Position): Subscription {
  geo.subscribe(topicId, position);
  return { id: `${topicId}:${encodeGeohash(position, 9)}`, topicId, position: { ...position }, createdAt: Date.now() };
}
export function allTopics(subscriptions: Subscription[]): string[] {
  return [...new Set(subscriptions.flatMap(sub => geo.subscribe(sub.topicId, sub.position).topics))];
}
export function isActive(subscription: Subscription, activeTopics: string[]): boolean {
  return geo.subscribe(subscription.topicId, subscription.position).topics.every(topic => activeTopics.includes(topic));
}
export function upsertSubscription(subscriptions: Subscription[], next: Subscription): Subscription[] {
  const result = [...subscriptions.filter(sub => sub.id !== next.id), next];
  if (result.length > 32) throw new Error('You can save up to 32 topic and location subscriptions.');
  return result;
}
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
}
