import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authorizePublication } from '../src/captcha.js';
import { createHandler } from '../src/index.js';
import { planPublication, publishBatch } from '../src/publishing.js';

const body = { id: 'f8dfb61a-7f04-4c99-bad0-204953a88ad0', topicId: 'general', position: { lat: 12.9716, lon: 77.5946 }, radiusMeters: 1500, data: { title: 'Nearby test', body: 'Testing radius delivery' } };
const env = { ALLOWED_ORIGINS: 'https://geontfy.web.app,https://theabbie.github.io', FIREBASE_PROJECT_ID: 'codrcrew', FIREBASE_CLIENT_EMAIL: 'test', FIREBASE_PRIVATE_KEY: 'test', RECAPTCHA_SECRET_KEY: 'test', PUBLISH_GRANT_SECRET: 'test-grant-key-with-at-least-32-bytes' };
function request(value = body, auth = 'Bearer test', origin = 'https://geontfy.web.app') {
  return new Request('https://worker.test/publish', { method: 'POST', headers: { Origin: origin, Authorization: auth, 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
}

test('publisher recomputes coverage and sends data-only FCM envelopes', () => {
  const plan = planPublication(body, 'publisher-uid');
  assert.ok(plan.topics.length > 1);
  assert.equal(plan.eventId, `publisher-uid:${body.id}`);
  for (const message of plan.messages) {
    assert.equal(message.notification, undefined);
    const event = JSON.parse(message.data.geontfy);
    assert.equal(event.topicId, 'general');
    assert.equal(event.radiusMeters, 1500);
    assert.equal(event.id, plan.eventId);
    assert.deepEqual(event.data, body.data);
    assert.equal(message.webpush.headers.TTL, '3600');
  }
});

test('invalid, oversized, or out-of-cover publishing is rejected before sending', () => {
  for (const value of [
    { ...body, id: 'bad' }, { ...body, radiusMeters: 10001 }, { ...body, radiusMeters: NaN },
    { ...body, data: { title: ' ', body: '' } }, { ...body, data: { title: 'a', body: 'x'.repeat(301) } },
    { ...body, topics: ['arbitrary-topic'] }, { ...body, topics: [] },
    { ...body, topicId: 'bad/topic' },
  ]) assert.throws(() => planPublication(value, 'user'));
  const plan = planPublication(body, 'user');
  assert.throws(() => planPublication({ ...body, topics: [plan.topics[0], plan.topics[0]] }, 'user'));
});

test('large radius fanout is bounded to 32 sends per request', () => {
  const plan = planPublication({ ...body, radiusMeters: 10000 }, 'user');
  assert.ok(plan.totalTopics > 32);
  assert.equal(plan.messages.length, 32);
});

test('partial sends are reported and failed topics retry with the same scoped event ID', async () => {
  const plan = planPublication(body, 'user');
  const failedTopic = plan.topics[0];
  const result = await publishBatch(plan, async message => {
    if (message.topic === failedTopic) throw new Error('FCM unavailable');
  });
  assert.equal(result.complete, false);
  assert.equal(result.failed.length, 1);
  const retry = planPublication({ ...body, topics: result.failed.map(failure => failure.topic) }, 'user');
  assert.equal(retry.eventId, plan.eventId);
  assert.equal(retry.messages.length, 1);
  assert.equal((await publishBatch(retry, async () => {})).complete, true);
});

test('publishing enforces authentication, CORS and server-side validation', async () => {
  const sent = [];
  const handler = createHandler({ verify: async () => 'user', send: async (_, message) => sent.push(message) });
  assert.equal((await handler(request(body, ''), env)).status, 401);
  assert.equal((await handler(request(body, 'Bearer test', 'https://evil.test'), env)).status, 403);
  assert.equal((await handler(request({ ...body, radiusMeters: 20000 }), env)).status, 400);
  assert.equal(sent.length, 0);
  const publishGrant = await authorizePublication({ ...body, captchaToken: 'test' }, planPublication(body, 'user'), 'user', 'https://geontfy.web.app', env, async () => Response.json({ success: true, hostname: 'geontfy.web.app' }));
  const response = await handler(request({ ...body, publishGrant }), env);
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.complete, true);
  assert.equal(result.succeeded.length, sent.length);
  assert.ok(sent.length > 0);
});

test('upstream publish failures return HTTP 207 and never claim success', async () => {
  const handler = createHandler({ verify: async () => 'user', send: async () => { throw new Error('permission denied'); } });
  const publishGrant = await authorizePublication({ ...body, captchaToken: 'test' }, planPublication(body, 'user'), 'user', 'https://geontfy.web.app', env, async () => Response.json({ success: true, hostname: 'geontfy.web.app' }));
  const response = await handler(request({ ...body, publishGrant }), env);
  const result = await response.json();
  assert.equal(response.status, 207);
  assert.equal(result.complete, false);
  assert.equal(result.succeeded.length, 0);
});
