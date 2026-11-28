import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  circle, createFcmTransport, createGeontfy, createMemoryDedupe, createNominatimProvider,
  createReceiver, dispatch, fromFcmData, reconcileSubscriptions, subscriptionDiff, toFcmMessage,
} from '../src/index.js';
import type { Boundary, FcmDataMessage } from '../src/index.js';

const position = { lat: 12, lon: 77 };
const router = createGeontfy();
const event = router.publish({ id: 'event-1', topicId: 'alerts', position, radiusMeters: 1000, data: { text: 'hello' } });

test('receiver deduplicates concurrent deliveries and filters before claiming', async () => {
  const receiver = createReceiver();
  assert.equal(await receiver.accept(router.subscribe('alerts', { lat: 0, lon: 0 }), event.event), false);
  const sub = router.subscribe('alerts', position);
  const accepted = await Promise.all(Array.from({ length: 20 }, () => receiver.accept(sub, event.event)));
  assert.equal(accepted.filter(Boolean).length, 1);
  assert.equal(await receiver.accept(router.subscribe('other', position), event.event), false);
});

test('dedupe expiration, eviction and injectable durable store semantics', async () => {
  let now = 1;
  const store = createMemoryDedupe({ now: () => now, ttlMs: 10, maxEntries: 2 });
  assert.equal(await store.claim('a'), true);
  assert.equal(await store.claim('a'), false);
  now = 11;
  assert.equal(await store.claim('a'), true);
  assert.equal(await store.claim('b'), true);
  assert.equal(await store.claim('c'), true);
  assert.equal(await store.claim('a'), true);
  const keys: string[] = [];
  const receiver = createReceiver({ dedupe: { async claim(key) { keys.push(key); return true; } } });
  assert.equal(await receiver.accept(router.subscribe('alerts', position), event.event), true);
  assert.equal(keys.length, 1);
});

test('FCM bridge sends data-only messages and roundtrips validated events', async () => {
  const sent: FcmDataMessage[] = [];
  const transport = createFcmTransport(async message => { sent.push(message); return 'fcm-id'; });
  const result = await dispatch(event, transport);
  assert.deepEqual(result.failed, []);
  assert.equal(sent.length, event.topics.length);
  for (const message of sent) {
    assert.deepEqual(Object.keys(message).sort(), ['data', 'topic']);
    assert.deepEqual(fromFcmData(message.data), event.event);
    assert.ok(/^[a-zA-Z0-9\-_.~%]+$/.test(message.topic));
  }
  assert.throws(() => fromFcmData({ geontfy: '{}' }));
  assert.throws(() => toFcmMessage('bad/topic', event.event));
  assert.throws(() => toFcmMessage(event.topics[0]!, { ...event.event, data: 'é'.repeat(2000) }));
});

test('dispatch reports partial failures and permits targeted retries with stable IDs', async () => {
  let count = 0;
  const sent: string[] = [];
  const result = await dispatch(event, { async publish(topic) {
    count++;
    if (count === 2) throw new Error('temporary failure');
    sent.push(topic);
  } });
  assert.equal(result.failed.length, 1);
  assert.equal(result.succeeded.length, event.topics.length - 1);
  const retry = await dispatch({ ...event, topics: result.failed.map(failure => failure.topic) }, {
    async publish(topic, envelope) { assert.equal(envelope.id, event.event.id); sent.push(topic); },
  });
  assert.deepEqual(retry.failed, []);
  assert.equal(new Set(sent).size, event.topics.length);
});

test('subscription updates add before remove and preserve old topics on failure', async () => {
  assert.deepEqual(subscriptionDiff(['a', 'b'], ['b', 'c', 'c']), { subscribe: ['c'], unsubscribe: ['a'] });
  const calls: string[] = [];
  const failed = await reconcileSubscriptions(['a'], ['b', 'c'], {
    async subscribe(topic) { calls.push(`+${topic}`); if (topic === 'c') throw new Error('quota'); },
    async unsubscribe(topic) { calls.push(`-${topic}`); },
  });
  assert.deepEqual(calls, ['+b', '+c']);
  assert.deepEqual(failed.active, ['a', 'b']);
  calls.length = 0;
  const done = await reconcileSubscriptions(failed.active, ['b', 'c'], {
    async subscribe(topic) { calls.push(`+${topic}`); },
    async unsubscribe(topic) { calls.push(`-${topic}`); },
  });
  assert.deepEqual(calls, ['+c', '-a']);
  assert.deepEqual(done.active, ['b', 'c']);
});

const boundary: Boundary = { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] };

test('OSM adapter injects endpoint/auth, coalesces lookup, caches and copies results', async () => {
  let requests = 0;
  const provider = createNominatimProvider({
    endpoint: 'https://maps.example.test/nominatim', userAgent: 'test-app/contact', minIntervalMs: 0,
    headers: { Authorization: 'Bearer example' },
    fetch: async (input, init) => {
      requests++;
      const url = new URL(String(input));
      assert.equal(url.pathname, '/nominatim/lookup');
      assert.equal(url.searchParams.get('osm_ids'), 'R42');
      assert.equal(url.searchParams.get('polygon_geojson'), '1');
      assert.equal((init?.headers as Record<string, string>).Authorization, 'Bearer example');
      return new Response(JSON.stringify([{ osm_type: 'relation', osm_id: 42, geojson: boundary }]));
    },
  });
  const [a, b] = await Promise.all([provider.lookup('R42'), provider.lookup('R42')]);
  assert.deepEqual(a, boundary);
  assert.notEqual(a, b);
  await provider.lookup('R42');
  assert.equal(requests, 1);
  const app = createGeontfy({ mode: 'subscriber-region', boundaryProvider: provider, precision: 3 });
  assert.ok(app.subscribe('alerts', await app.lookupBoundary('R42')).topics.length);
  await assert.rejects(() => provider.lookup('R42;bad'));
  await assert.rejects(() => createGeontfy().lookupBoundary('R42'));
});

test('OSM adapter rejects missing/non-polygon results and recovers after errors', async () => {
  let requests = 0;
  const provider = createNominatimProvider({
    endpoint: 'https://maps.example.test/', userAgent: 'test', minIntervalMs: 0,
    fetch: async () => {
      requests++;
      if (requests === 1) return new Response('unavailable', { status: 503 });
      if (requests === 2) return new Response('[]');
      return new Response(JSON.stringify([{ osm_type: 'relation', osm_id: 42, geojson: { type: 'Point', coordinates: [0, 0] } }]));
    },
  });
  await assert.rejects(() => provider.lookup('R42'), /503/);
  await assert.rejects(() => provider.lookup('R42'), /no unique boundary/);
  await assert.rejects(() => provider.lookup('R42'), /Polygon/);
  assert.throws(() => createNominatimProvider({ endpoint: 'https://nominatim.openstreetmap.org', userAgent: 'test', minIntervalMs: 0 }));
});

test('subscriber radius and point event integrate through FCM', async () => {
  const geo = createGeontfy({ mode: 'subscriber-region' });
  const sub = geo.subscribe('alerts', circle(position, 1000));
  const published = geo.publish({ id: 'point1', topicId: 'alerts', position, data: { title: 'nearby' } });
  const received = published.topics.filter(topic => sub.topics.includes(topic));
  assert.equal(received.length, 1);
  const decoded = fromFcmData(toFcmMessage(received[0]!, published.event).data);
  assert.equal(await createReceiver().accept(sub, decoded), true);
});
