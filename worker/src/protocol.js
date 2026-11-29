import { createGeontfy } from 'geontfy';

const geo = createGeontfy({ precision: 9 });
const topicPattern = /^geontfy\.v1\.publisher-region\.p(?:6|9)\.[A-Za-z0-9_-]{1,80}\.(?:world|[0123456789bcdefghjkmnpqrstuvwxyz]{1,9})$/;

export function validateRequest(body) {
  if (!body || typeof body.token !== 'string' || body.token.length < 20 || body.token.length > 4096 || /\s/.test(body.token)) {
    throw new Error('A valid browser registration token is required.');
  }
  if (!Array.isArray(body.subscriptions) || body.subscriptions.length > 32) throw new Error('Choose at most 32 subscriptions.');
  if (!Array.isArray(body.previousTopics) || body.previousTopics.length > 544
    || body.previousTopics.some(topic => typeof topic !== 'string' || !topicPattern.test(topic))) {
    throw new Error('Invalid previous subscription topics.');
  }
  const topics = [...new Set(body.subscriptions.flatMap(item => {
    if (!item || !item.position || typeof item.topicId !== 'string') throw new Error('Invalid subscription.');
    return geo.subscribe(item.topicId, item.position).topics;
  }))];
  if (topics.length > 544) throw new Error('Subscription topic budget exceeded.');
  return { token: body.token, topics, previousTopics: [...new Set(body.previousTopics)] };
}

export async function synchronize({ token, topics, previousTopics }, change) {
  const active = new Set(previousTopics);
  const failures = [];
  let operations = 0;
  for (const topic of topics.filter(topic => !active.has(topic))) {
    if (operations++ >= 32) return { activeTopics: [...active], failures, complete: false, pending: !failures.length };
    try {
      await change('subscribe', token, topic);
      active.add(topic);
    } catch (error) {
      failures.push({ operation: 'subscribe', topic, message: error.message });
    }
  }
  if (!failures.length) {
    for (const topic of previousTopics.filter(topic => !topics.includes(topic))) {
      if (operations++ >= 32) return { activeTopics: [...active], failures, complete: false, pending: true };
      try {
        await change('unsubscribe', token, topic);
        active.delete(topic);
      } catch (error) {
        failures.push({ operation: 'unsubscribe', topic, message: error.message });
      }
    }
  }
  return { activeTopics: [...active], failures, complete: !failures.length };
}
