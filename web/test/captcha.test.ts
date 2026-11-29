import { test } from 'node:test';
import assert from 'node:assert/strict';

test('checkbox completion resumes waiting publish, cancellation and errors stop it', async () => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  let options: Record<string, unknown> = {};
  let response = '';
  const elements = { 'captcha-status': { textContent: '' }, 'captcha-panel': { clientWidth: 280 }, 'captcha-widget': {} };
  const fakeWindow = { grecaptcha: {
    render: (_element: unknown, value: Record<string, unknown>) => { options = value; return 0; },
    getResponse: () => response,
    reset: () => { response = ''; },
  }, geontfyCaptchaReady: () => {} };
  Object.assign(globalThis, { window: fakeWindow, document: {
    getElementById: (id: keyof typeof elements) => elements[id],
    createElement: () => ({ remove() {} }),
    head: { append: () => queueMicrotask(() => fakeWindow.geontfyCaptchaReady()) },
  } });
  try {
    const { mountCaptcha, waitForCaptcha, resetCaptcha } = await import('../src/captcha');
    await mountCaptcha('public-site-key');
    assert.equal(options.size, 'normal');
    const waiting = waitForCaptcha('public-site-key', new AbortController().signal);
    await Promise.resolve();
    (options.callback as (token: string) => void)('verified-token');
    assert.equal(await waiting, 'verified-token');
    response = 'already-checked';
    assert.equal(await waitForCaptcha('public-site-key', new AbortController().signal), 'already-checked');
    resetCaptcha();
    const controller = new AbortController();
    const cancelled = waitForCaptcha('public-site-key', controller.signal);
    await Promise.resolve();
    controller.abort();
    await assert.rejects(cancelled, /cancelled/);
    const failed = waitForCaptcha('public-site-key', new AbortController().signal);
    await Promise.resolve();
    (options['error-callback'] as () => void)();
    await assert.rejects(failed, /failed/);
    (options['expired-callback'] as () => void)();
    assert.match(elements['captcha-status'].textContent, /expired/);
  } finally { Object.assign(globalThis, { window: originalWindow, document: originalDocument }); }
});
