import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../src/index.js';
import { synchronize, validateRequest } from '../src/protocol.js';

const env = { ALLOWED_ORIGINS: 'https://geontfy.web.app,https://theabbie.github.io', FIREBASE_PROJECT_ID: 'codrcrew', FIREBASE_CLIENT_EMAIL: 'test', FIREBASE_PRIVATE_KEY: 'test' };
const body = { token: 'example-registration-token', subscriptions: [{ topicId: 'general', position: { lat: 12, lon: 77 } }], previousTopics: [] };
const request = (origin = 'https://geontfy.web.app', method = 'POST', value = body, auth = 'Bearer test') => new Request('https://worker.test/subscriptions', { method, headers: { Origin: origin, Authorization: auth, 'Content-Type': 'application/json' }, ...(method === 'POST' ? { body: JSON.stringify(value) } : {}) });

test('generates ten real library topics for general and validates limits', () => {
  const result = validateRequest(body);
  assert.equal(result.topics.length, 10);
  assert.ok(result.topics.every(topic => topic.includes('.general.')));
  assert.throws(() => validateRequest({ ...body, previousTopics: ['unrelated-topic'] }));
  assert.throws(() => validateRequest({ ...body, subscriptions: Array(33).fill(body.subscriptions[0]) }));
  assert.throws(() => validateRequest({ ...body, subscriptions: [{ topicId: 'invalid/topic', position: { lat: 0, lon: 0 } }] }));
});

test('CORS admits only the two exact origins and authentication is required', async () => {
  const handler = createHandler({ verify: async () => 'uid', change: async () => {} });
  for (const origin of env.ALLOWED_ORIGINS.split(',')) {
    const response = await handler(request(origin, 'OPTIONS'), env);
    assert.equal(response.status, 204);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin);
  }
  assert.equal((await handler(request('https://evil.test'), env)).status, 403);
  assert.equal((await handler(request('https://geontfy.web.app.evil.test'), env)).status, 403);
  assert.equal((await handler(request(undefined, 'POST', body, ''), env)).status, 401);
  assert.equal((await createHandler({ verify: async () => { throw new Error(); } })(request(), env)).status, 401);
});

test('successful subscription requests execute topic operations', async () => {
  const calls = [];
  const handler = createHandler({ verify: async () => 'uid', change: async (_, operation, token, topic) => calls.push({ operation, token, topic }) });
  const response = await handler(request(), env);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).activeTopics.length, 10);
  assert.equal(calls.length, 10);
  assert.equal((await handler(new Request('https://worker.test/unknown', { headers: { Origin: 'https://geontfy.web.app' } }), env)).status, 404);
});

test('failed additions preserve previous topics and report partial results', async () => {
  const calls = [];
  const result = await synchronize({ token: 'token', topics: ['new'], previousTopics: ['old'] }, async (operation, token, topic) => {
    calls.push(operation); throw new Error('upstream failure');
  });
  assert.equal(result.complete, false);
  assert.deepEqual(result.activeTopics, ['old']);
  assert.deepEqual(calls, ['subscribe']);
});

test('rate limiting happens before subscription calls', async () => {
  const handler = createHandler({ verify: async () => 'uid', change: async () => assert.fail() });
  assert.equal((await handler(request(), { ...env, SUBSCRIPTION_LIMITER: { limit: async () => ({ success: false }) } })).status, 429);
});

test('precision migration adds new topics before removing legacy topics across bounded batches', async () => {
  const subscriptions=Array.from({length:5},(_,i)=>({topicId:`interest${i}`,position:{lat:12,lon:77}}));
  const previousTopics=Array.from({length:5},(_,i)=>`geontfy.v1.publisher-region.p6.interest${i}.world`);
  const input=validateRequest({...body,subscriptions,previousTopics});
  let active=previousTopics, passes=0;
  const calls=[];
  do {
    let count=0;
    const result=await synchronize({...input,previousTopics:active},async(operation,_token,topic)=>{count++;calls.push({operation,topic});});
    assert.ok(count<=32);
    active=result.activeTopics;
    passes++;
    if(result.complete)break;
    assert.equal(result.pending,true);
    assert.ok(passes<5);
  } while(true);
  assert.equal(active.length,50);
  assert.ok(active.every(topic=>topic.includes('.p9.')));
  assert.ok(calls.slice(0,50).every(call=>call.operation==='subscribe'));
  assert.ok(calls.slice(50).every(call=>call.operation==='unsubscribe'));
});
