interface CaptchaApi {
  render(element: HTMLElement, options: Record<string, unknown>): number;
  getResponse(id: number): string;
  reset(id: number): void;
}
declare global {
  interface Window { grecaptcha?: CaptchaApi; geontfyCaptchaReady?: () => void }
}
let loading: Promise<void> | undefined;
let widget: number | undefined;
let waiting: { resolve: (token: string) => void; reject: (error: Error) => void } | undefined;
const message = (text: string) => { document.getElementById('captcha-status')!.textContent = text; };
export async function mountCaptcha(sitekey: string): Promise<void> {
  if (widget !== undefined) return;
  if (!sitekey) throw new Error('Publishing verification is not configured.');
  loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    const timeout = setTimeout(() => { script.remove(); loading = undefined; reject(new Error('Could not load verification. Check your connection and retry.')); }, 20000);
    window.geontfyCaptchaReady = () => { clearTimeout(timeout); resolve(); };
    script.src = 'https://www.google.com/recaptcha/api.js?onload=geontfyCaptchaReady&render=explicit';
    script.async = true;
    script.onerror = () => { clearTimeout(timeout); script.remove(); loading = undefined; reject(new Error('Could not load verification. Check your connection and retry.')); };
    document.head.append(script);
  });
  await loading;
  if (widget !== undefined) return;
  widget = window.grecaptcha!.render(document.getElementById('captcha-widget')!, {
    sitekey, size: 'normal', theme: 'light',
    callback: (token: string) => { message('Verified. Ready to publish.'); waiting?.resolve(token); waiting = undefined; },
    'expired-callback': () => { message('Verification expired. Please check the box again.'); },
    'error-callback': () => { message('Verification could not connect. Please retry.'); waiting?.reject(new Error('Verification failed. Please retry.')); waiting = undefined; },
  });
  message('Complete the checkbox before sending your update.');
}
export async function waitForCaptcha(sitekey: string, signal: AbortSignal): Promise<string> {
  await mountCaptcha(sitekey);
  if (signal.aborted) throw new Error('Publishing cancelled.');
  const token = window.grecaptcha!.getResponse(widget!);
  if (token) return token;
  message('Complete the checkbox or challenge. Your update will send when verification finishes.');
  return new Promise((resolve, reject) => {
    const abort = () => { waiting = undefined; reject(new Error('Publishing cancelled.')); };
    signal.addEventListener('abort', abort, { once: true });
    waiting = {
      resolve: token => { signal.removeEventListener('abort', abort); resolve(token); },
      reject: error => { signal.removeEventListener('abort', abort); reject(error); },
    };
  });
}
export function resetCaptcha(): void {
  if (widget !== undefined) window.grecaptcha?.reset(widget);
  message('Complete the checkbox before sending another update.');
}
