import type { StockProvider } from '../../media-contracts.ts';
import { HttpRateLimit } from '../http-rate-limit.ts';
import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { isIPv4 } from 'node:net';
import { PublicWeb, publicAddress, publicUrl } from '../research/public-web.ts';

const contact = process.env.Y4_WIKIMEDIA_CONTACT?.trim();
const generalAgent = 'Y4VideoStudio/0.1.0 (public media acquisition)';
const wikimediaAgent = 'Y4VideoStudio/0.1.0 (public media acquisition' +
  (contact && /^(?:https:\/\/[^\s()]+|[^\s@()]+@[^\s@()]+)$/.test(contact) && /^[\x21-\x7e]+$/.test(contact)
    ? '; ' + contact : '') + ')';
export const mediaMaxHeaderSize = 64 * 1024;
export const web = PublicWeb.forAgent(generalAgent, mediaMaxHeaderSize);
const wikimediaWeb = PublicWeb.forAgent(wikimediaAgent, mediaMaxHeaderSize);
export const hostname = (url: URL) => url.hostname.replace(/\.$/, '');
export const isWikimedia = (url: URL) => ['commons.wikimedia.org', 'upload.wikimedia.org'].includes(hostname(url));

const endpoints = {
  Pexels: 'https://api.pexels.com/v1/videos/search',
  Pixabay: 'https://pixabay.com/api/videos/',
} as const;
export class MediaHttpError extends Error {
  constructor(readonly status: number) { super(`The server returned HTTP ${status}.`); }
}
export interface StockQuota { resetAt: number; exhausted: boolean; remaining?: number; limit?: number }
export async function stockJson(provider: StockProvider, query: URLSearchParams, key: string, knownReset?: number) {
  if (!key) throw new Error(`Save a ${provider} API key in Settings.`);
  const url = new URL(endpoints[provider]);
  url.search = query.toString();
  try {
    const result = await publicResponse(url.href, 512 * 1024, () => true, (type) => type === 'application/json',
      undefined, { provider, key, knownReset });
    return { body: result.bytes.toString('utf8'), quota: result.quota };
  } catch (error) {
    if (error instanceof HttpRateLimit || error instanceof MediaHttpError) throw error;
    throw new Error(`${provider} API request failed. Check your connection and try again.`);
  }
}
export const mediaRobots = (url: URL) => (isWikimedia(url) ? wikimediaWeb : web).assertAllowed(url.href);
export async function publicResponse(value: string, maxBytes: number, allow: (url: URL) => boolean,
  acceptType: (type: string) => boolean = () => true,
  progress?: (received: number, total: number | null) => void,
  auth?: { provider: StockProvider; key: string; knownReset?: number }) {
  let url = publicUrl(value);
  if (auth && url.origin + url.pathname !== endpoints[auth.provider]) throw new Error('Invalid stock API endpoint.');
  const signal = AbortSignal.timeout(20_000);
  for (let attempts = 0; attempts < 5; attempts++) {
    if (!allow(url)) throw new Error('The URL or redirect is outside the permitted media origins.');
    const addresses = isIPv4(url.hostname) ? [url.hostname]
      : (await lookup(url.hostname, { all: true, family: 4 })).map(({ address }) => address);
    signal.throwIfAborted();
    if (!addresses.length || addresses.some((address) => !publicAddress(address))) throw new Error('Private or reserved network access is blocked.');
    const response = await new Promise<{ status: number; bytes: Buffer; type: string; redirect?: string; csp?: string; quota?: StockQuota }>((resolve, reject) => {
      const target = new URL(url);
      if (auth?.provider === 'Pixabay') target.searchParams.set('key', auth.key);
      const req = request(target, { agent: false, family: 4, signal, maxHeaderSize: mediaMaxHeaderSize,
        lookup: (_name, _options, callback) => callback(null, addresses[0], 4),
        headers: { 'User-Agent': isWikimedia(url) ? wikimediaAgent : generalAgent, 'Accept-Encoding': 'identity',
          ...(auth?.provider === 'Pexels' ? { Authorization: auth.key } : {}) },
      }, (res) => {
        const status = res.statusCode ?? 0;
        const type = (res.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
        if (!auth && status >= 300 && status < 400 && res.headers.location) {
          res.destroy();
          resolve({ status, bytes: Buffer.alloc(0), type, redirect: res.headers.location });
          return;
        }
        const reset = res.headers['x-ratelimit-reset'];
        const seconds = typeof reset === 'string' && /^\d+$/.test(reset) ? Number(reset) : 0;
        const resetAt = auth && seconds ? Math.min(8.64e15, auth.provider === 'Pixabay'
          ? Date.now() + seconds * 1000 : seconds * 1000) : undefined;
        const requestCount = (value: string | string[] | undefined) =>
          typeof value === 'string' && /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : undefined;
        const remaining = requestCount(res.headers['x-ratelimit-remaining']);
        const limit = requestCount(res.headers['x-ratelimit-limit']);
        const quota = resetAt && resetAt > Date.now() ? { resetAt, exhausted: remaining === 0, remaining, limit } : undefined;
        if (status !== 200 || !acceptType(type) || Number(res.headers['content-length']) > maxBytes ||
            (res.headers['content-encoding'] && res.headers['content-encoding'] !== 'identity')) {
          res.destroy();
          reject(status === 429 ? new HttpRateLimit(res.headers['retry-after'], Math.max(resetAt ?? 0, auth?.knownReset ?? 0)) :
            status !== 200 ? new MediaHttpError(status) : new Error('Unsupported media type, encoding, or file size.'));
          return;
        }
        const length = Number(res.headers['content-length']);
        const total = length > 0 ? length : null;
        progress?.(0, total);
        let size = 0;
        const chunks: Buffer[] = [];
        res.on('error', reject);
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size <= maxBytes) { chunks.push(chunk); progress?.(size, total); }
          else { res.destroy(); reject(new Error('The download exceeded its size limit.')); }
        });
        const csp = res.headers['content-security-policy'];
        res.on('end', () => {
          if (total !== null && size !== total) reject(new Error('The server ended the download before all bytes arrived.'));
          else resolve({ status, bytes: Buffer.concat(chunks, size), type, quota, csp: Array.isArray(csp) ? csp.join(', ') : csp });
        });
      });
      req.on('error', reject);
      req.end();
    });
    if (!response.redirect) return { ...response, url: url.href };
    url = publicUrl(new URL(response.redirect, url).href);
    // Validate robots on each redirected path as well.
    if (!allow(url)) throw new Error('The redirect leaves the permitted media origins.');
    await mediaRobots(url);
  }
  throw new Error('The public URL exceeded the redirect limit.');
}
