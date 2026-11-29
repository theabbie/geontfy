import { createRemoteJWKSet, importPKCS8, jwtVerify, SignJWT } from 'jose';
import { synchronize, validateRequest } from './protocol.js';
import { planPublication, publishBatch } from './publishing.js';
import { authorizePublication, verifyPublicationGrant } from './captcha.js';

const firebaseKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'));
let cachedAccess;
let pendingAccess;

async function accessToken(env) {
  if (cachedAccess && cachedAccess.expires > Date.now() + 60_000) return cachedAccess.token;
  if (pendingAccess) return pendingAccess;
  pendingAccess = (async () => {
    const privateKey = await importPKCS8(env.FIREBASE_PRIVATE_KEY, 'RS256');
    const assertion = await new SignJWT({ scope: 'https://www.googleapis.com/auth/firebase.messaging' })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setIssuer(env.FIREBASE_CLIENT_EMAIL).setAudience('https://oauth2.googleapis.com/token')
      .setIssuedAt().setExpirationTime('1h').sign(privateKey);
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    });
    const result = await response.json();
    if (!response.ok || !result.access_token) throw new Error('Firebase service authentication failed.');
    cachedAccess = { token: result.access_token, expires: Date.now() + result.expires_in * 1000 };
    return cachedAccess.token;
  })();
  try { return await pendingAccess; } finally { pendingAccess = undefined; }
}

async function changeTopic(env, operation, token, topic) {
  const access = await accessToken(env);
  const base = `https://fcm.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/registrations/${encodeURIComponent(token)}/topicSubscriptions`;
  const url = operation === 'subscribe' ? `${base}?topic_name=${encodeURIComponent(topic)}` : `${base}/${encodeURIComponent(topic)}`;
  const response = await fetch(url, {
    method: operation === 'subscribe' ? 'POST' : 'DELETE',
    headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
    ...(operation === 'subscribe' ? { body: '{}' } : {}),
  });
  if (response.ok || operation === 'subscribe' && response.status === 409 || operation === 'unsubscribe' && response.status === 404) return;
  if (response.status === 401) cachedAccess = undefined;
  const code = response.status;
  throw new Error(code === 404 ? 'Browser registration expired. Re-enable notifications.'
    : code === 429 ? 'FCM rate limit reached. Try again shortly.'
    : code === 403 ? 'FCM denied topic management. Check the service permissions.'
    : `FCM could not ${operation} (${code}).`);
}

async function sendMessage(env, message) {
  const access = await accessToken(env);
  const response = await fetch(`https://fcm.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/messages:send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message }),
  });
  if (response.ok) return;
  if (response.status === 401) cachedAccess = undefined;
  throw new Error(response.status === 429 ? 'FCM rate limit reached. Retry after a minute.'
    : response.status === 403 ? 'FCM denied publishing. Check the service permission.'
    : `FCM did not accept this message (${response.status}).`);
}

export function createHandler(dependencies = {}) {
  const verify = dependencies.verify ?? (async (token, env) => {
    const result = await jwtVerify(token, firebaseKeys, {
      issuer: `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`,
      audience: env.FIREBASE_PROJECT_ID, algorithms: ['RS256'],
    });
    if (!result.payload.sub || result.payload.sub.length > 128) throw new Error('Invalid identity');
    return result.payload.sub;
  });
  const change = dependencies.change ?? changeTopic;
  const send = dependencies.send ?? sendMessage;
  return async (request, env) => {
    const origin = request.headers.get('Origin');
    const allowed = env.ALLOWED_ORIGINS.split(',').includes(origin);
    const cors = allowed ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {};
    const reply = (body, status = 200) => Response.json(body, { status, headers: { ...cors, 'Cache-Control': 'no-store' } });
    const path = new URL(request.url).pathname;
    if (path === '/health' && request.method === 'GET') return reply({ service: 'geontfy', subscriptions: true, publishing: true, configured: Boolean(env.FIREBASE_PRIVATE_KEY && env.FIREBASE_CLIENT_EMAIL) });
    if (!allowed) return reply({ error: 'Origin is not allowed.' }, 403);
    if (!['/subscriptions', '/publish', '/publish/authorize'].includes(path)) return reply({ error: 'Not found.' }, 404);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: {
      ...cors, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '600',
    } });
    if (request.method !== 'POST') return reply({ error: 'Use POST.' }, 405);
    const auth = request.headers.get('Authorization');
    if (!auth?.startsWith('Bearer ')) return reply({ error: 'Sign in to continue.' }, 401);
    const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
    if (env.SUBSCRIPTION_LIMITER && !(await env.SUBSCRIPTION_LIMITER.limit({ key: `ip:${ip}` })).success) return reply({ error: 'Too many updates. Try again in a minute.' }, 429);
    let uid;
    try { uid = await verify(auth.slice(7), env); } catch { return reply({ error: 'Session expired. Please reconnect.' }, 401); }
    if (env.SUBSCRIPTION_LIMITER && !(await env.SUBSCRIPTION_LIMITER.limit({ key: `uid:${uid}` })).success) return reply({ error: 'Too many updates. Try again in a minute.' }, 429);
    if (!request.headers.get('Content-Type')?.includes('application/json')) return reply({ error: 'JSON body required.' }, 415);
    if (Number(request.headers.get('Content-Length')) > 32_768) return reply({ error: 'Request too large.' }, 413);
    let input, body;
    try {
      const raw = await request.text();
      if (raw.length > 32_768) return reply({ error: 'Request too large.' }, 413);
      body = JSON.parse(raw);
      input = path.startsWith('/publish') ? planPublication(body, uid) : validateRequest(body);
    } catch (error) { return reply({ error: error.message }, 400); }
    if (!env.FIREBASE_PRIVATE_KEY || !env.FIREBASE_CLIENT_EMAIL) return reply({ error: 'Messaging service is not configured.' }, 503);
    if (path === '/publish/authorize') {
      try {
        const publishGrant = await authorizePublication(body, input, uid, origin, env, dependencies.captchaFetch);
        return reply({ publishGrant });
      } catch { return reply({ error: 'Could not verify reCAPTCHA. Complete the checkbox again and retry.' }, 403); }
    }
    if (path === '/publish') {
      try { await verifyPublicationGrant(body.publishGrant, input, uid, origin, env); }
      catch { return reply({ error: 'Publishing verification is missing or expired. Complete the checkbox again.' }, 403); }
      const result = await publishBatch(input, message => send(env, message));
      return reply(result, result.complete ? 200 : 207);
    }
    const result = await synchronize(input, (operation, token, topic) => change(env, operation, token, topic));
    return reply(result, result.complete ? 200 : 207);
  };
}

export default { fetch: createHandler() };
