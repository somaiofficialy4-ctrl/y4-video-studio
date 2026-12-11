import { demoLinks, demoScore, publicPath, type DemoFocus } from './demonstration.ts';
import type { Page } from 'playwright-core';
import { join } from 'node:path';
import { publicUrl } from '../research/public-web.ts';
import type { Orientation } from '../../media-contracts.ts';
import { mediaRobots, publicResponse } from './network.ts';
import { captureFrames, encodeCapture } from './screencast.ts';

const staticHosts = new Set(['www.gstatic.com', 'fonts.googleapis.com', 'fonts.gstatic.com', 'blogger.googleusercontent.com']);
const acceptable = new Set(['document', 'stylesheet', 'script', 'font', 'image']);
async function readablePage(page: Page): Promise<string> {
  const result = await page.evaluate(() => {
    const visible = (node: Element) => node.getClientRects().length > 0 && node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const text = (document.body?.innerText ?? '').trim();
    const main = document.querySelector<HTMLElement>('main, [role=main]') ?? document.body;
    const content = visible(main) ? main.innerText.trim() : '';
    const dialogs = Array.from(document.querySelectorAll<HTMLElement>('dialog[open], [role=dialog], [aria-modal=true]'))
      .filter(visible).map((node) => node.innerText).join(' ');
    const title = document.title.trim();
    const heading = Array.from(document.querySelectorAll<HTMLElement>('h1')).filter(visible).map((node) => node.innerText).join(' ');
    const password = Array.from(document.querySelectorAll('input[type=password]')).some(visible);
    return { title, heading, content, text, dialogs, password };
  });
  if (/cookie|consent|privacy choices/i.test(result.dialogs) ||
      [result.title, result.heading].some((text) => /^(?:before you continue|cookie consent|privacy choices)/i.test(text))) {
    throw new Error('The website shows a cookie or consent dialog. Choose an accessible public page that does not require consent.');
  }
  const labels = [result.title, result.heading, result.dialogs, result.content.slice(0, 180)];
  if (labels.some((text) => /^(?:log[ -]?in|sign[ -]?in|authentication required|access denied|just a moment|verify (?:that )?you are human)\b|(?:log|sign) in to continue/i.test(text)) ||
      result.password || /access denied|verify you are human|captcha|sign[ -]?in required|^sign[ -]?in\b|\b403 forbidden\b/i.test(
    [result.title, result.heading, result.dialogs].join(' ')) || /^sign[ -]?in\b/i.test(result.heading) ||
      (result.content.length < 160 && /\bsign[ -]?in\b|\blog[ -]?in\b/i.test(result.text) && /\b(?:to continue|required|sign[ -]?in\s*$)/i.test(result.text))) {
    throw new Error('The website requires sign-in or access verification. Choose a public product or help page.');
  }
  if (labels.some((text) => /^(?:40[014]|429|50[0-4]|bad gateway|internal server error|temporarily unavailable|page not found|something went wrong)\b/i.test(text)) ||
      /^(?:error\b|404\b|not found\b|page not found\b|this site can.t be reached\b|service unavailable\b)/i.test(result.title) ||
      /^(?:404\b|page not found\b|something went wrong\b|service unavailable\b)/i.test(result.content)) {
    throw new Error('The website displayed an error page instead of public content.');
  }
  if (result.content.replace(/\s+/g, ' ').length < 60 || /^(?:loading|please wait|enable javascript)[. …]*$/i.test(result.content)) throw new Error('This website did not expose enough readable public content to record. Try a public product or help page.');
  return result.title;
}

function recordingError(error: unknown): Error {
  if (error instanceof Error && 'code' in error && error.code === 'HPE_HEADER_OVERFLOW') {
    return new Error('The website sent more than 64 KiB of HTTP response headers. Try a different public page from the publisher.');
  }
  if (error instanceof Error && /outside the permitted|redirect leaves/i.test(error.message)) {
    return new Error('The website redirects outside the permitted public page. Use its public destination URL directly. Sign-in pages cannot be recorded.');
  }
  if (error instanceof Error && /HTTP (?:401|403|451)/.test(error.message)) {
    return new Error('The website restricts access to this page. Choose a public page that permits recording.');
  }
  return error instanceof Error ? error : new Error('The website request failed.');
}

export async function capturePage(value: string, orientation: Orientation, folder: string, demo: string, transport = { response: publicResponse, robots: mediaRobots }, navigate = false, progress: (message: string) => void = () => {}, options?: { seconds: number; zoom?: number; signal: AbortSignal; focus?: DemoFocus }) {
  const signal = options?.signal;
  signal?.throwIfAborted();
  const requested = publicUrl(value);
  if (!publicPath(requested)) throw new Error('Sign-in and payment pages cannot be recorded.');
  progress('Checking public access, robots.txt and redirects…');
  let first: Awaited<ReturnType<typeof publicResponse>>;
  try {
    await transport.robots(requested);
    first = await transport.response(requested.href, 3 * 1024 * 1024,
      (candidate) => publicPath(candidate) && candidate.origin === requested.origin, (mime) => mime === 'text/html');
  } catch (error) { throw recordingError(error); }
  signal?.throwIfAborted();
  progress('Opening an isolated Chrome window…');
  const url = publicUrl(first.url);
  if (url.origin !== requested.origin || !publicPath(url)) throw new Error('The website redirects outside the permitted public page.');
  const { chromium } = await import('playwright-core');
  const size = orientation === 'portrait' ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 };
  const browser = await chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true, timeout: 20_000,
    args: ['--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=<-loopback>',
      '--disable-background-networking', '--disable-gpu', '--disable-quic', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
  }).catch(() => { throw new Error('Playwright could not start sandboxed Chrome. Check the Chrome installation and sandbox support.'); });
  const stop = () => { void browser.close().catch(() => undefined); };
  signal?.addEventListener('abort', stop, { once: true });
  const deadline = setTimeout(stop, 35_000);
  let recording: Awaited<ReturnType<typeof captureFrames>>;
  let title: string;
  let heading: string | undefined;
  let recordedPage = url.href;
  const focus = options?.focus;
  try {
    signal?.throwIfAborted();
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
        (type !== 'document' || candidate.href === url.href || candidate.href === navigationTarget?.href);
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
      await page.locator('body').waitFor({ state: 'attached', timeout: 3500 });
      await page.waitForLoadState('load', { timeout: 4500 }).catch(() => undefined);
      await page.evaluate(() => Promise.race([
        document.fonts.ready, new Promise<void>((done) => setTimeout(done, 700)),
      ]));
      title = await readablePage(page);
      const followDemo = async () => {
        const links = await page.locator('a[href]:visible').evaluateAll((anchors) => anchors.slice(0, 100)
          .filter((anchor) => !anchor.hasAttribute('download'))
          .map((anchor) => ({ href: (anchor as HTMLAnchorElement).href, text: (anchor.textContent ?? '').slice(0, 240) })));
        for (const candidate of demoLinks(url, links, focus)) {
          try { await transport.robots(candidate); } catch { continue; }
          navigationTarget = candidate;
          const response = await page.goto(candidate.href, { waitUntil: 'domcontentloaded', timeout: 4250 });
          if (!response?.ok()) throw new Error('The website did not expose the public demonstration link.');
          title = await readablePage(page);
          recordedPage = candidate.href;
          return;
        }
      };
      // Prefer a matching visible heading over a navigation link or a keyword in the footer.
      const locate = async (subject: DemoFocus) => {
        const headings = await page.evaluate(() => {
          const main = document.querySelector('main, [role=main], article') ?? document.body;
          return Array.from(main.querySelectorAll<HTMLElement>('h1,h2,h3,[role=heading]')).slice(0, 80)
            .filter((node) => !node.closest('nav,footer,aside') && node.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
            .flatMap((node) => {
              const rect = node.getBoundingClientRect();
              if (rect.height < 8 || rect.width < 8 || rect.right <= 0 || rect.left >= innerWidth) return [];
              return [{ text: node.innerText.trim().slice(0, 240), top: rect.top + window.scrollY }];
            });
        });
        return headings.map((item) => ({ ...item, score: demoScore(item.text, subject) }))
          .filter(({ score }) => score > 0).sort((a, b) => b.score - a.score)[0];
      };
      if (focus && navigate && !await locate(focus)) await followDemo();
      if (options?.zoom && options.zoom !== 100) {
        await page.evaluate(({ zoom, automatic }) => {
          const root = document.documentElement;
          root.style.zoom = String(zoom / 100);
          if (automatic && root.scrollWidth > window.innerWidth + 8) root.style.zoom = '1';
        }, { zoom: options.zoom, automatic: !!focus });
      }
      if (focus) {
        const target = await locate(focus);
        if (!target || !demoScore(title + ' ' + target.text, focus)) throw new Error('The website has no visible section for the narrated feature.');
        heading = target.text;
        const framed = await page.evaluate((top) => {
          window.scrollTo({ top: Math.max(0, top - innerHeight * 0.4), behavior: 'instant' });
          return top >= scrollY && top - scrollY < innerHeight * 0.95;
        }, target.top);
        if (!framed) throw new Error('The website could not frame the narrated feature.');
      }
      progress('Recording public page movement…');
      const tab = demo ? page.getByRole('tab', { name: demo, exact: true }) : null;
      if (tab && (await tab.count() !== 1 || !await tab.isVisible())) throw new Error('The requested public tab was not found.');
      recording = await captureFrames(page, size, async () => {
        // Select only an existing visible tab. Network routing still blocks submissions.
        if (tab) {
          await tab.scrollIntoViewIfNeeded({ timeout: 3000 });
          await tab.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            const scale = Number(getComputedStyle(document.documentElement).zoom) || 1;
            const marker = document.createElement('div');
            Object.assign(marker.style, { position: 'fixed', zIndex: '2147483647', pointerEvents: 'none',
              left: rect.x / scale + 'px', top: rect.y / scale + 'px', width: rect.width / scale + 'px', height: rect.height / scale + 'px',
              border: '3px solid #38bdf8', borderRadius: '8px', boxShadow: '0 0 0 5px #38bdf844' });
            document.body.append(marker);
            marker.animate([{ opacity: 0.25 }, { opacity: 1 }, { opacity: 0 }], 1050).onfinish = () => marker.remove();
          });
          await page.waitForTimeout(300);
          await tab.click({ timeout: 3000, noWaitAfter: true });
        }
        if (tab) await readablePage(page);
        const scroll = (steps: number) => page.evaluate(async ({ count, focused, allowTab }) => {
          const start = window.scrollY;
          const limit = document.documentElement.scrollHeight - innerHeight;
          const travel = Math.min(limit - start, innerHeight * (focused ? 0.85 : count * 0.65));
          if (travel < 48 && !allowTab) return false;
          for (let step = 1; step <= count; step++) {
            window.scrollTo({ top: start + travel * step / count, behavior: 'smooth' });
            await new Promise<void>((done) => setTimeout(done, 1350));
          }
          return allowTab || window.scrollY - start >= 40;
        }, { count: steps, focused: !!focus, allowTab: !!tab }).then((moved) => {
          if (!moved) throw new Error('The website is static or does not have enough scrollable content.');
        });
        if (options && (!navigate || focus)) {
          const duration = options.seconds * 1000;
          const begin = performance.now();
          await scroll(Math.max(1, Math.floor((duration - 650) / 1350)));
          await page.waitForTimeout(Math.max(0, duration - (performance.now() - begin)));
          if (focus && !await locate(focus)) throw new Error('The website no longer shows the narrated feature.');
          await readablePage(page);
          return;
        }
        if (navigate && !focus) {
          await scroll(2);
          await followDemo();
          await scroll(3);
        } else await scroll(5);
        await page.waitForTimeout(650);
        if (focus && !await locate(focus)) throw new Error('The website no longer shows the narrated feature.');
        await readablePage(page);
      });
    } finally { await context.close().catch(() => undefined); }
  } catch (error) {
    const message = error instanceof Error && /^(The requested|The website|This website|Chrome did not|The website recording)/.test(error.message)
      ? error.message : 'The public page could not be recorded. Check the URL and Chrome.';
    throw new Error(message);
  } finally { clearTimeout(deadline); signal?.removeEventListener('abort', stop); await browser.close(); }
  signal?.throwIfAborted();
  progress('Encoding and checking the recording with FFmpeg and FFprobe…');
  const path = join(folder, 'source.mp4');
  try { await encodeCapture(path, size, recording, signal); }
  catch (error) {
    if (error instanceof Error && /^(?:Chrome did not|FFmpeg could not)/.test(error.message)) throw error;
    throw new Error('The recording could not be encoded or verified. Check FFmpeg, FFprobe, and free disk space.');
  }
  return { path, title: title || url.hostname, heading, recordedPage };
}
