import { SignJWT, jwtVerify } from 'jose';

const key = env => new TextEncoder().encode(env.PUBLISH_GRANT_SECRET);
const digest = async plan => {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(plan.messages[0].data.geontfy));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
};
export async function authorizePublication(body, plan, uid, origin, env, fetcher = fetch) {
  if (!env.RECAPTCHA_SECRET_KEY || !env.PUBLISH_GRANT_SECRET) throw new Error('Publishing verification is not configured.');
  if (typeof body.captchaToken !== 'string' || !body.captchaToken || body.captchaToken.length > 8192) throw new Error('Complete the reCAPTCHA checkbox before publishing.');
  const response = await fetcher('https://www.google.com/recaptcha/api/siteverify', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ secret: env.RECAPTCHA_SECRET_KEY, response: body.captchaToken }),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error('Verification service is unavailable. Please retry.');
  const result = await response.json();
  if (result.success !== true || result.hostname !== new URL(origin).hostname) throw new Error('Verification expired or failed. Please complete the checkbox again.');
  return new SignJWT({ digest: await digest(plan), origin }).setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer('geontfy').setAudience('publish').setSubject(uid).setIssuedAt().setExpirationTime('5m').sign(key(env));
}
export async function verifyPublicationGrant(grant, plan, uid, origin, env) {
  if (!env.PUBLISH_GRANT_SECRET || typeof grant !== 'string' || grant.length > 4096) throw new Error('Verification is required.');
  const { payload } = await jwtVerify(grant, key(env), { algorithms: ['HS256'], issuer: 'geontfy', audience: 'publish' });
  if (payload.sub !== uid || payload.origin !== origin || payload.digest !== await digest(plan)) throw new Error('Verification does not match this publication.');
}
