import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

test('built ESM and CommonJS entry points expose the same functioning API', async () => {
  const path = '../dist/index.js';
  const esm = await import(path);
  const cjs = createRequire(import.meta.url)('../dist/index.cjs');
  assert.deepEqual(Object.keys(esm).sort(), Object.keys(cjs).sort());
  for (const api of [esm, cjs]) {
    const geo = api.createGeontfy();
    const sub = geo.subscribe('test', { lat: 0, lon: 0 });
    const pub = geo.publish({ id: 'built', topicId: 'test', position: { lat: 0, lon: 0 }, radiusMeters: 100, data: null });
    assert.equal(api.matchesSubscription(sub, pub.event), true);
    assert.equal(sub.topics.filter((topic: string) => pub.topics.includes(topic)).length, 1);
  }
});
