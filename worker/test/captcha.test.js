import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SignJWT } from 'jose';
import { authorizePublication, verifyPublicationGrant } from '../src/captcha.js';
import { planPublication } from '../src/publishing.js';
import { createHandler } from '../src/index.js';

const origin = 'https://geontfy.web.app';
const env = { ALLOWED_ORIGINS: origin, FIREBASE_PRIVATE_KEY: 'test', FIREBASE_CLIENT_EMAIL: 'test', RECAPTCHA_SECRET_KEY: 'test-secret', PUBLISH_GRANT_SECRET: 'test-signing-key-at-least-32-bytes' };
const body = { id: 'f8dfb61a-7f04-4c99-bad0-204953a88ad0', topicId: 'roads', position: {lat:12.9716,lon:77.5946}, radiusMeters:1500, data:{title:'Test',body:''}, captchaToken:'solved-token' };
const plan = planPublication(body, 'user');
const success = async () => Response.json({success:true,hostname:'geontfy.web.app'});
const request = (path, value) => new Request(`https://worker.test${path}`, {method:'POST',headers:{Origin:origin,Authorization:'Bearer test','Content-Type':'application/json'},body:JSON.stringify(value)});

test('one CAPTCHA authorizes only the same publication, identity and origin across batches', async () => {
  let calls=0;
  const grant=await authorizePublication(body,plan,'user',origin,env,async (_url, options)=>{
    calls++;
    assert.equal(new URLSearchParams(options.body).get('response'),'solved-token');
    return success();
  });
  await verifyPublicationGrant(grant,plan,'user',origin,env);
  await verifyPublicationGrant(grant,planPublication({...body,topics:plan.topics.slice(0,1)},'user'),'user',origin,env);
  assert.equal(calls,1);
  await assert.rejects(()=>verifyPublicationGrant(grant,plan,'other',origin,env));
  await assert.rejects(()=>verifyPublicationGrant(grant,plan,'user','https://theabbie.github.io',env));
  await assert.rejects(()=>verifyPublicationGrant(grant,planPublication({...body,radiusMeters:2000},'user'),'user',origin,env));
  await assert.rejects(()=>verifyPublicationGrant(grant+'x',plan,'user',origin,env));
});

test('missing, rejected, wrong-host and unavailable CAPTCHA verification fail closed', async () => {
  for(const response of [{success:false},{success:true,hostname:'evil.test'}]) {
    await assert.rejects(()=>authorizePublication(body,plan,'user',origin,env,async()=>Response.json(response)));
  }
  await assert.rejects(()=>authorizePublication({...body,captchaToken:''},plan,'user',origin,env,success));
  await assert.rejects(()=>authorizePublication(body,plan,'user',origin,env,async()=>{throw Error('offline')}));
  await assert.rejects(()=>authorizePublication(body,plan,'user',origin,{},success));
});

test('expired grants cannot publish', async () => {
  const grant=await new SignJWT({}).setProtectedHeader({alg:'HS256'}).setIssuer('geontfy').setAudience('publish').setSubject('user').setExpirationTime(1).sign(new TextEncoder().encode(env.PUBLISH_GRANT_SECRET));
  await assert.rejects(()=>verifyPublicationGrant(grant,plan,'user',origin,env));
});

test('direct API publishing requires a server-verified grant and authorization sends nothing', async () => {
  let sends=0;
  const handler=createHandler({verify:async()=> 'user',send:async()=>{sends++},captchaFetch:success});
  assert.equal((await handler(request('/publish',body),env)).status,403);
  assert.equal((await handler(request('/publish',{...body,publishGrant:'forged'}),env)).status,403);
  assert.equal((await handler(request('/publish/authorize',{...body,captchaToken:''}),env)).status,403);
  assert.equal(sends,0);
  const auth=await handler(request('/publish/authorize',body),env);
  assert.equal(auth.status,200);
  assert.equal(sends,0);
  const {publishGrant}=await auth.json();
  assert.equal((await handler(request('/publish',{...body,publishGrant}),env)).status,200);
  assert.ok(sends>0);
});
