import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { publicUrl } from '../research/public-web.ts';
import type { Orientation } from '../../media-contracts.ts';
import { publicResponse, web } from './network.ts';

const staticHosts = new Set(['www.gstatic.com', 'fonts.googleapis.com', 'fonts.gstatic.com', 'blogger.googleusercontent.com']);
const acceptable = new Set(['document', 'stylesheet', 'script', 'font', 'image']);
export async function capturePage(value: string, orientation: Orientation, folder: string, demo: string, appPath: string) {
  const requested = publicUrl(value);
  const publicPath = (candidate: URL) => !/\/(?:login|signin|account|checkout|oauth)(?:\/|$)/i.test(candidate.pathname);
  if (!publicPath(requested)) throw new Error('Sign-in and payment pages cannot be recorded.');
  await web.assertAllowed(requested.href);
  const first = await publicResponse(requested.href, 3 * 1024 * 1024,
    (candidate) => publicPath(candidate) && candidate.origin === requested.origin, (mime) => mime === 'text/html');
  const url = publicUrl(first.url);
  if (existsSync(join(appPath, 'node_modules', 'playwright-core', '.local-browsers'))) {
    process.env.PLAYWRIGHT_BROWSERS_PATH ??= '0';
  }
  const { chromium } = await import('playwright-core');
  const size = orientation === 'portrait' ? { width: 480, height: 854 } : { width: 854, height: 480 };
  const browser = await chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true, timeout: 20_000,
    args: ['--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=<-loopback>',
      '--disable-background-networking', '--disable-quic', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
  }).catch(() => { throw new Error('Playwright could not start sandboxed Chrome. Install or check Chrome and its local recording encoder.'); });
  const deadline = setTimeout(() => { void browser.close().catch(() => undefined); }, 35_000);
  try {
    const context = await browser.newContext({ viewport: size, serviceWorkers: 'block', acceptDownloads: false,
      recordVideo: { dir: folder, size }, reducedMotion: 'no-preference' });
    await context.routeWebSocket('**/*', (socket) => { void socket.close(); });
    let requests = 0;
    let total = 0;
    await context.route('**/*', async (route) => {
      const request = route.request();
      const type = request.resourceType();
      const allow = (candidate: URL) => publicPath(candidate) &&
        (candidate.origin === url.origin || (type !== 'document' && staticHosts.has(candidate.hostname)));
      if (request.method() !== 'GET' || !acceptable.has(type) || ++requests > 80 || total >= 20 * 1024 * 1024) {
        await route.abort();
        return;
      }
      try {
        const target = publicUrl(request.url());
        if (!allow(target)) throw new Error();
        await web.assertAllowed(target.href);
        const response = type === 'document' && target.href === url.href ? first :
          await publicResponse(target.href, 3 * 1024 * 1024, allow, (mime) => type !== 'document' || mime === 'text/html');
        total += response.bytes.length;
        await route.fulfill({ status: 200, contentType: response.type, body: response.bytes,
          headers: response.csp ? { 'Content-Security-Policy': response.csp } : undefined });
      } catch { await route.abort().catch(() => undefined); }
    });

    const page = await context.newPage();
    try {
      const result = await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 18_000 });
      if (!result?.ok()) throw new Error('The website did not permit a public recording.');
      await page.locator('body').waitFor({ state: 'visible', timeout: 3500 });
      const title = (await page.title()).trim();
      if (/access denied|sign in|sign-in|verify you are human/i.test(title)) throw new Error('The website requires access verification.');
      const opening = await page.evaluate(() => document.body.innerText.trim().length);
      if (opening < 60) throw new Error('This website did not expose enough readable content to record.');
      if (demo) {
        // Select only an existing visible, non-submitting tab. Never type or submit forms.
        const tab = page.getByRole('tab', { name: demo, exact: true });
        if (await tab.count() !== 1 || !await tab.isVisible()) throw new Error('The requested public tab was not found.');
        await tab.click({ timeout: 3000, noWaitAfter: true });
      }
      await page.evaluate(async () => {
        const delay = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
        for (let step = 0; step < 5; step++) {
          window.scrollBy({ top: Math.max(280, window.innerHeight * 0.65), behavior: 'smooth' });
          await delay(1350);
        }
        await delay(850);
      });
      const video = page.video();
      await context.close();
      if (!video) throw new Error('Playwright did not create moving footage.');
      return { path: await video.path(), title: title || url.hostname };
    } finally { await context.close().catch(() => undefined); }
  } catch (error) {
    const message = error instanceof Error && /^(The requested|The website|This website|Playwright did not)/.test(error.message)
      ? error.message : 'The public page could not be recorded. Check the URL, Chrome, and Playwright encoder.';
    throw new Error(message);
  } finally { clearTimeout(deadline); await browser.close(); }
}
