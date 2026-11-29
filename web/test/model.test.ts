import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allTopics, escapeHtml, geo, isActive, makeSubscription, upsertSubscription } from '../src/model';

test('general is an ordinary topic with ten location subscriptions', () => {
  const point = { lat: 12.9716, lon: 77.5946 };
  const general = makeSubscription('general', point);
  const community = makeSubscription('community', point);
  assert.equal(allTopics([general]).length, 10);
  assert.equal(allTopics([general, community]).length, 20);
  assert.ok(allTopics([general]).every(topic => topic.includes('.general.')));
});

test('saving a topic twice in one cell replaces it without duplicate subscriptions', () => {
  const a = makeSubscription('roads', { lat: 12, lon: 77 });
  const result = upsertSubscription([a], a);
  assert.equal(result.length, 1);
  assert.equal(allTopics(result).length, 10);
});

test('subscription state only counts active after every topic has succeeded', () => {
  const sub = makeSubscription('weather', { lat: 10, lon: 10 });
  const topics = allTopics([sub]);
  assert.equal(isActive(sub, topics), true);
  assert.equal(isActive(sub, topics.slice(1)), false);
});

test('publisher previews match selected topic and radius without transport', () => {
  const plan = geo.publish({ id: 'preview', topicId: 'general', position: { lat: 12.9716, lon: 77.5946 }, radiusMeters: 1500, data: { title: 'Local update' } });
  assert.ok(plan.topics.length > 0);
  assert.equal(plan.event.radiusMeters, 1500);
  assert.ok(plan.topics.every(topic => topic.includes('.general.')));
});

test('renders untrusted content as text', () => {
  assert.equal(escapeHtml('<img src=x onerror="bad">'), '&lt;img src=x onerror=&quot;bad&quot;&gt;');
});
