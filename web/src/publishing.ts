import { geo } from './model';
import type { Position } from 'geontfy';

export interface PublishDraft {
  topicId: string;
  position: Position;
  radiusMeters: number;
  data: { title: string; body: string };
}
export interface PendingPublication {
  input: PublishDraft & { id: string };
  signature: string;
  pendingTopics: string[];
  totalTopics: number;
}
export interface PublishBatchResult {
  succeeded: string[];
  failed: { topic: string; message: string }[];
  complete: boolean;
}
export function publicationSignature(draft: PublishDraft): string {
  return JSON.stringify([draft.topicId, draft.position.lat, draft.position.lon, draft.radiusMeters, draft.data.title, draft.data.body]);
}
export function preparePublication(draft: PublishDraft, previous?: PendingPublication): PendingPublication {
  if (!draft.data.title.trim()) throw new Error('Enter a message title before publishing.');
  const signature = publicationSignature(draft);
  if (previous?.signature === signature && previous.pendingTopics.length) return previous;
  const input = { ...draft, position: { ...draft.position }, data: { ...draft.data }, id: crypto.randomUUID() };
  const plan = geo.publish(input);
  if (plan.topics.length > 512) throw new Error('This radius covers too many cells. Reduce the radius to publish.');
  return { input, signature, pendingTopics: [...plan.topics], totalTopics: plan.topics.length };
}
export async function sendPublication(
  pending: PendingPublication,
  send: (body: PendingPublication['input'] & { topics: string[] }) => Promise<PublishBatchResult>,
  progress: (state: PendingPublication) => void,
): Promise<void> {
  progress(pending);
  while (pending.pendingTopics.length) {
    const topics = pending.pendingTopics.slice(0, 32);
    const result = await send({ ...pending.input, topics });
    const accepted = new Set(result.succeeded.filter(topic => topics.includes(topic)));
    pending.pendingTopics = pending.pendingTopics.filter(topic => !accepted.has(topic));
    progress(pending);
    if (!result.complete || accepted.size !== topics.length) {
      throw new Error(`${result.failed[0]?.message ?? 'Some topics were not accepted.'} ${pending.pendingTopics.length} topics remain. Publish again to retry with the same event ID.`);
    }
  }
}
