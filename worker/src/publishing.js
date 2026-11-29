import * as core from 'geontfy';
import { toFcmMessage } from 'geontfy';
import { createBoundedGeontfy } from '../../shared/coverage.js';

export const PUBLISH_BATCH_SIZE = 32;
const publisher = createBoundedGeontfy(core, { precision: 9, maxCells: 512 });

export function planPublication(body, uid) {
  if (!body || typeof body.id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(body.id)) {
    throw new Error('A UUID event ID is required.');
  }
  if (typeof body.radiusMeters !== 'number' || !Number.isFinite(body.radiusMeters) || body.radiusMeters < 100 || body.radiusMeters > 10_000) {
    throw new Error('Publish radius must be between 100 and 10000 meters.');
  }
  if (typeof body.data?.title !== 'string' || !body.data.title.trim() || body.data.title.length > 100
    || typeof body.data?.body !== 'string' || body.data.body.length > 300) {
    throw new Error('Provide a title (1–100 characters) and a body (up to 300 characters).');
  }
  const plan = publisher.publish({
    id: `${uid}:${body.id}`, topicId: body.topicId, position: body.position,
    radiusMeters: body.radiusMeters, data: { title: body.data.title.trim(), body: body.data.body.trim() },
  });
  const topics = body.topics ?? plan.topics.slice(0, PUBLISH_BATCH_SIZE);
  if (!Array.isArray(topics) || !topics.length || topics.length > PUBLISH_BATCH_SIZE
    || new Set(topics).size !== topics.length || topics.some(topic => !plan.topics.includes(topic))) {
    throw new Error('A publish batch must contain 1–32 unique topics from this event’s radius cover.');
  }
  const messages = topics.map(topic => ({
    ...toFcmMessage(topic, plan.event), webpush: { headers: { TTL: '3600', Urgency: 'normal' } },
  }));
  return { eventId: plan.event.id, totalTopics: plan.topics.length, topics: [...topics], messages };
}

export async function publishBatch(plan, send) {
  const succeeded = [], failed = [];
  for (let start = 0; start < plan.messages.length; start += 4) {
    await Promise.all(plan.messages.slice(start, start + 4).map(async message => {
      try {
        await send(message);
        succeeded.push(message.topic);
      } catch (error) {
        failed.push({ topic: message.topic, message: error.message });
      }
    }));
  }
  return { eventId: plan.eventId, totalTopics: plan.totalTopics, succeeded, failed, complete: failed.length === 0 };
}
