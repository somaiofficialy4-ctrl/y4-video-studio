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
export const web = PublicWeb.forAgent(generalAgent);
const wikimediaWeb = PublicWeb.forAgent(wikimediaAgent);
export const isWikimedia = (url: URL) => url.hostname === 'commons.wikimedia.org' || url.hostname === 'upload.wikimedia.org';
export const mediaRobots = (url: URL) => (isWikimedia(url) ? wikimediaWeb : web).assertAllowed(url.href);
export async function publicResponse(value: string, maxBytes: number, allow: (url: URL) => boolean,
  acceptType: (type: string) => boolean = () => true,
  progress?: (received: number, total: number | null) => void) {
  let url = publicUrl(value);
  const signal = AbortSignal.timeout(20_000);
  for (let attempts = 0; attempts < 5; attempts++) {
    if (!allow(url)) throw new Error('The URL or redirect is outside the permitted media origins.');
    const addresses = isIPv4(url.hostname) ? [url.hostname]
      : (await lookup(url.hostname, { all: true, family: 4 })).map(({ address }) => address);
    signal.throwIfAborted();
    if (!addresses.length || addresses.some((address) => !publicAddress(address))) throw new Error('Private or reserved network access is blocked.');
    const response = await new Promise<{ status: number; bytes: Buffer; type: string; redirect?: string; csp?: string }>((resolve, reject) => {
      const req = request(url, { agent: false, family: 4, signal,
        lookup: (_name, _options, callback) => callback(null, addresses[0], 4),
        headers: { 'User-Agent': isWikimedia(url) ? wikimediaAgent : generalAgent, 'Accept-Encoding': 'identity' },
      }, (res) => {
        const status = res.statusCode ?? 0;
        const type = (res.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
        if (status >= 300 && status < 400 && res.headers.location) {
          res.destroy();
          resolve({ status, bytes: Buffer.alloc(0), type, redirect: res.headers.location });
          return;
        }
        if (status !== 200 || !acceptType(type) || Number(res.headers['content-length']) > maxBytes ||
            (res.headers['content-encoding'] && res.headers['content-encoding'] !== 'identity')) {
          res.destroy();
          reject(status === 429 ? new HttpRateLimit(res.headers['retry-after']) :
            new Error(status !== 200 ? `The public server returned HTTP ${status}.` : 'Unsupported media type, encoding, or file size.'));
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
        res.on('end', () => resolve({ status, bytes: Buffer.concat(chunks), type, csp: Array.isArray(csp) ? csp.join(', ') : csp }));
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
