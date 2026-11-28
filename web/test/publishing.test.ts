import { test } from 'node:test';
import assert from 'node:assert/strict';
import { preparePublication, sendPublication } from '../src/publishing';

const draft = { topicId: 'general', position: { lat: 12.9716, lon: 77.5946 }, radiusMeters: 10000, data: { title: 'Local update', body: 'Example' } };

test('publishing sends all topics in bounded batches', async () => {
  const pending = preparePublication(draft);
  const sent: string[] = [];
  await sendPublication(pending, async body => {
    assert.ok(body.topics.length <= 32);
    sent.push(...body.topics);
    return { succeeded: body.topics, failed: [], complete: true };
  }, () => {});
  assert.equal(sent.length, pending.totalTopics);
  assert.equal(new Set(sent).size, sent.length);
  assert.equal(pending.pendingTopics.length, 0);
});

test('partial retry retains event ID and only sends unacknowledged topics', async () => {
  const pending = preparePublication(draft);
  const first = pending.pendingTopics[0];
  await assert.rejects(() => sendPublication(pending, async body => ({ succeeded: body.topics.slice(1), failed: [{ topic: first, message: 'temporary failure' }], complete: false }), () => {}));
  const retry = preparePublication(draft, pending);
  assert.equal(retry.input.id, pending.input.id);
  assert.equal(retry.pendingTopics[0], first);
  assert.equal(retry.pendingTopics.length, retry.totalTopics - 31);
  const changed = preparePublication({ ...draft, data: { ...draft.data, title: 'New message' } }, pending);
  assert.notEqual(changed.input.id, pending.input.id);
});

test('ambiguous network failures preserve the original batch for deduplicated retry', async () => {
  const pending = preparePublication(draft);
  const topics = [...pending.pendingTopics];
  await assert.rejects(() => sendPublication(pending, async () => { throw new Error('offline'); }, () => {}));
  assert.deepEqual(pending.pendingTopics, topics);
  assert.equal(preparePublication(draft, pending).input.id, pending.input.id);
});
