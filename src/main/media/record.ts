import { join } from 'node:path';
import { publicUrl } from '../research/public-web.ts';
import type { Orientation } from '../../media-contracts.ts';
import { mediaRobots, publicResponse } from './network.ts';
import { captureFrames, encodeCapture } from './screencast.ts';

const staticHosts = new Set(['www.gstatic.com', 'fonts.googleapis.com', 'fonts.gstatic.com', 'blogger.googleusercontent.com']);
const acceptable = new Set(['document', 'stylesheet', 'script', 'font', 'image']);
export async function capturePage(value: string, orientation: Orientation, folder: string, demo: string, transport = { response: publicResponse, robots: mediaRobots }, navigate = false) {
  const requested = publicUrl(value);
  const publicPath = (candidate: URL) => !/\/(?:login|signin|account|checkout|oauth|register|signup|payment|logout)(?:\/|$)/i.test(candidate.pathname);
  if (!publicPath(requested)) throw new Error('Sign-in and payment pages cannot be recorded.');
  await transport.robots(requested);
  const first = await transport.response(requested.href, 3 * 1024 * 1024,
    (candidate) => publicPath(candidate) && candidate.origin === requested.origin, (mime) => mime === 'text/html');
  const url = publicUrl(first.url);
  const { chromium } = await import('playwright-core');
  const size = orientation === 'portrait' ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 };
  const browser = await chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true, timeout: 20_000,
    args: ['--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=<-loopback>',
      '--disable-background-networking', '--disable-gpu', '--disable-quic', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
  }).catch(() => { throw new Error('Playwright could not start sandboxed Chrome. Check the Chrome installation and sandbox support.'); });
  const deadline = setTimeout(() => { void browser.close().catch(() => undefined); }, 35_000);
  let recording: Awaited<ReturnType<typeof captureFrames>>;
  let title: string;
  try {
    const context = await browser.newContext({ viewport: size, serviceWorkers: 'block', acceptDownloads: false,
      deviceScaleFactor: 1, reducedMotion: 'no-preference' });
    await context.routeWebSocket('**/*', (socket) => { void socket.close(); });
    let navigationTarget: URL | undefined;
    let requests = 0;
    let total = 0;
    await context.route('**/*', async (route) => {
      const request = route.request();
      const type = request.resourceType();
      const allow = (candidate: URL) => publicPath(candidate) &&
        (candidate.origin === url.origin || (type !== 'document' && staticHosts.has(candidate.hostname))) &&
        (!navigate || type !== 'document' || candidate.href === url.href || candidate.href === navigationTarget?.href);
      if (request.method() !== 'GET' || !acceptable.has(type) || ++requests > 80 || total >= 20 * 1024 * 1024) {
        await route.abort();
        return;
      }
      try {
        const target = publicUrl(request.url());
        if (!allow(target)) throw new Error();
        await transport.robots(target);
        const response = type === 'document' && target.href === url.href ? first :
          await transport.response(target.href, 3 * 1024 * 1024, allow, (mime) => type !== 'document' || mime === 'text/html');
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
      await page.waitForLoadState('load', { timeout: 4500 }).catch(() => undefined);
      await page.evaluate(() => Promise.race([
        document.fonts.ready, new Promise<void>((done) => setTimeout(done, 700)),
      ]));
      title = (await page.title()).trim();
      if (/access denied|sign in|sign-in|verify you are human/i.test(title)) throw new Error('The website requires access verification.');
      const opening = await page.evaluate(() => document.body.innerText.trim().length);
      if (opening < 60) throw new Error('This website did not expose enough readable content to record.');
      const tab = demo ? page.getByRole('tab', { name: demo, exact: true }) : null;
      if (tab && (await tab.count() !== 1 || !await tab.isVisible())) throw new Error('The requested public tab was not found.');
      recording = await captureFrames(page, size, async () => {
        // Select only an existing visible tab. Network routing still blocks submissions.
        if (tab) await tab.click({ timeout: 3000, noWaitAfter: true });
        const scroll = (steps: number) => page.evaluate(async (count) => {
          const delay = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
          for (let step = 0; step < count; step++) {
            window.scrollBy({ top: Math.max(280, window.innerHeight * 0.65), behavior: 'smooth' });
            await delay(1350);
          }
        }, steps);
        await scroll(navigate ? 2 : 5);
        if (navigate) {
          const links = await page.locator('a[href]:visible').evaluateAll((anchors) => anchors.slice(0, 100)
            .filter((anchor) => !anchor.hasAttribute('download'))
            .map((anchor) => ({ href: (anchor as HTMLAnchorElement).href, text: anchor.textContent ?? '' })));
          const next = links.flatMap(({ href, text }) => {
            try {
              const target = publicUrl(href);
              return target.origin === url.origin && target.pathname !== url.pathname && !target.search && !target.hash &&
                publicPath(target) && /\b(?:demo|features|tutorial|documentation|docs|overview|walkthrough)\b/i.test(target.pathname + ' ' + text)
                ? [target] : [];
            } catch { return []; }
          }).slice(0, 3);
          for (const candidate of next) {
            try {
              await transport.robots(candidate);
              navigationTarget = candidate;
              break;
            } catch { /* Continue scrolling when the linked page is restricted. */ }
          }
          if (navigationTarget) {
            const response = await page.goto(navigationTarget.href, { waitUntil: 'domcontentloaded', timeout: 4250 });
            const readable = await page.evaluate(() => document.body?.innerText.trim().length ?? 0);
            if (!response?.ok() || readable < 60 || /access denied|sign in|sign-in|verify you are human/i.test(await page.title())) {
              throw new Error('The website did not expose the public demonstration link.');
            }
          }
          await scroll(3);
        }
        await page.waitForTimeout(650);
      });
    } finally { await context.close().catch(() => undefined); }
  } catch (error) {
    const message = error instanceof Error && /^(The requested|The website|This website|Chrome did not|The website recording)/.test(error.message)
      ? error.message : 'The public page could not be recorded. Check the URL and Chrome.';
    throw new Error(message);
  } finally { clearTimeout(deadline); await browser.close(); }
  const path = join(folder, 'source.mp4');
  try { await encodeCapture(path, size, recording); }
  catch (error) {
    if (error instanceof Error && /^(?:Chrome did not|FFmpeg could not)/.test(error.message)) throw error;
    throw new Error('The recording could not be encoded or verified. Check FFmpeg, FFprobe, and free disk space.');
  }
  return { path, title: title || url.hostname };
}
