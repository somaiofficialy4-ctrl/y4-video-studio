import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { BlockList, isIPv4 } from 'node:net';
import { brotliDecompress, gunzip, inflate, inflateRaw } from 'node:zlib';
import { promisify } from 'node:util';
import { HttpRateLimit } from '../http-rate-limit.ts';
import robotsParser from 'robots-parser';

const agent = 'Y4VideoStudio';
const blocked = new BlockList();
for (const [host, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) blocked.addSubnet(host, bits, 'ipv4');

export function publicAddress(address: string): boolean {
  return isIPv4(address) && !blocked.check(address, 'ipv4');
}

export function publicUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Enter a complete public HTTPS URL.');
  }
  if (value.length > 2048 || url.protocol !== 'https:' || url.username || url.password || url.port || url.hostname.startsWith('[') ||
      (!url.hostname.includes('.') && !isIPv4(url.hostname)) ||
      /(?:^|\.)(?:local|localhost|internal|test|invalid|example|onion|lan|home|arpa)$/i.test(url.hostname.replace(/\.$/, '')) ||
      (isIPv4(url.hostname) && !publicAddress(url.hostname))) {
    throw new Error('Only public HTTPS websites on the standard port are supported.');
  }
  if ([...url.searchParams.keys()].some((name) => /^(?:api[_-]?key|access[_-]?token|token|password|secret|signature|sig|authorization|x-amz-.+)$/i.test(name))) {
    throw new Error('Use a public link without login tokens, signatures, or keys.');
  }
  url.hash = '';
  return url;
}

export interface WebResponse {
  status: number;
  location?: string;
  retryAfter?: string;
  type: string;
  body: string;
}

export type ResolvePublic = (hostname: string) => Promise<string[]>;
export type RequestPublic = (url: URL, address: string, signal: AbortSignal) => Promise<WebResponse>;
type Document = { url: string; type: string; body: string };

const supported = /^(?:text\/(?:html|plain|xml)|application\/(?:rss\+xml|atom\+xml|xml|xhtml\+xml|json))$/i;
const downloadLimit = 2_000_000;
const decodedLimit = 8_000_000;
const decoders = new Map([['br', promisify(brotliDecompress)], ['gzip', promisify(gunzip)], ['deflate', promisify(inflate)]]);
const rawDeflate = promisify(inflateRaw);

export async function decodePublicBody(input: Buffer, encoding: string, maxOutputLength = decodedLimit) {
  const codings = encoding.toLowerCase().split(',').map((item) => item.trim()).filter((item) => item !== 'identity');
  if (codings.length > 2 || codings.some((item) => !decoders.has(item))) {
    throw new Error('The website returned an unsupported content encoding.');
  }
  let bytes = input;
  for (const coding of codings.reverse()) {
    const zlibHeader = bytes.length > 1 && (bytes[0] & 15) === 8 && (bytes[0] >>> 4) <= 7 &&
      ((bytes[0] << 8) + bytes[1]) % 31 === 0;
    try {
      bytes = await (coding === 'deflate' && !zlibHeader ? rawDeflate : decoders.get(coding)!)
        (bytes, { maxOutputLength });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') {
        throw new Error('This source exceeds the research decompression limit.');
      }
      throw new Error('The website returned malformed compressed content.');
    }
  }
  if (bytes.length > maxOutputLength) throw new Error('This source exceeds the research decompression limit.');
  return bytes.toString('utf8');
}
const defaultResolve: ResolvePublic = async (host) => (await lookup(host, { all: true, family: 4 }))
  .map(({ address }) => address);
const requestWithAgent = (userAgent: string, maxHeaderSize?: number): RequestPublic => (url, address, signal) => new Promise((resolve, reject) => {
  const req = request(url, {
    agent: false, family: 4, signal, maxHeaderSize,
    lookup: (_host, options, callback) => {
      if (options.all) callback(null, [{ address, family: 4 }]);
      else callback(null, address, 4);
    },
    headers: { 'User-Agent': userAgent, Accept: 'text/html, application/rss+xml, application/atom+xml, text/plain, application/json, application/xml', 'Accept-Encoding': 'gzip, br, deflate' },
  }, (response) => {
    const status = response.statusCode ?? 0;
    const type = (response.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    const location = response.headers.location;
    if (status !== 200) {
      response.destroy();
      resolve({ status, location, type, body: '', retryAfter: response.headers['retry-after'] });
      return;
    }
    if (!supported.test(type)) {
      response.destroy();
      reject(new Error('This source does not provide readable HTML, text, or feed data.'));
      return;
    }
    const encoding = (response.headers['content-encoding'] ?? 'identity').toLowerCase().trim();
    if (Number(response.headers['content-length']) > downloadLimit) {
      response.destroy();
      reject(new Error('This source exceeds the research download limit.'));
      return;
    }
    const chunks: Buffer[] = [];
    let length = 0;
    response.on('data', (chunk: Buffer) => {
      length += chunk.length;
      if (length > downloadLimit) {
        response.destroy();
        reject(new Error('This source exceeds the research download limit.'));
      } else chunks.push(chunk);
    });
    response.on('error', reject);
    response.on('end', () => {
      void decodePublicBody(Buffer.concat(chunks), encoding).then((body) => {
        signal.throwIfAborted();
        resolve({ status, type, body });
      }).catch(reject);
    });
  });
  req.on('error', reject);
  req.end();
});

export class PublicWeb {
  private readonly robots = new Map<string, { until: number; rules: ReturnType<typeof robotsParser> | null }>();
  constructor(private readonly resolve: ResolvePublic = defaultResolve, private readonly request: RequestPublic = requestWithAgent(agent + '/1.0'),
    private readonly robotsAgent = agent, private readonly sameOriginRobots = false) {}

  private async hop(url: URL, signal: AbortSignal): Promise<WebResponse> {
    const addresses = isIPv4(url.hostname) ? [url.hostname] : await this.resolve(url.hostname);
    signal.throwIfAborted();
    if (!addresses.length || addresses.some((address) => !publicAddress(address))) {
      throw new Error('This website resolves to a private, reserved, or unsupported network address.');
    }
    const candidates = [...new Set(addresses)].slice(0, 2);
    for (const [index, address] of candidates.entries()) {
      try { return await this.request(url, address, signal); }
      catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (signal.aborted || index === candidates.length - 1 || !['ECONNRESET', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'ETIMEDOUT'].includes(code ?? '')) throw error;
      }
    }
    throw new Error('No public address was available.');
  }

  private async fetch(value: string, signal: AbortSignal, obeyRobots: boolean): Promise<Document & { status: number; retryAfter?: string }> {
    let url = publicUrl(value);
    const origin = url.origin;
    for (let redirects = 0; redirects <= 4; redirects++) {
      if (obeyRobots) await this.checkRobots(url, signal);
      const response = await this.hop(url, signal);
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        if (!response.location) throw new Error('The website sent an incomplete redirect.');
        url = publicUrl(new URL(response.location, url).href);
        if (this.sameOriginRobots && url.origin !== origin) throw new Error('The robots.txt redirect leaves the permitted origin.');
      } else return { ...response, url: url.href };
    }
    throw new Error('The website exceeded the redirect limit.');
  }

  private async checkRobots(url: URL, signal: AbortSignal): Promise<void> {
    let cached = this.robots.get(url.origin);
    if (!cached || cached.until <= Date.now()) {
      const robotsUrl = new URL('/robots.txt', url).href;
      const response = await this.fetch(robotsUrl, signal, false);
      if (response.status === 429) throw new HttpRateLimit(response.retryAfter);
      if (response.status !== 200 && response.status !== 404 && response.status !== 410) {
        throw new Error('The site restricts access or its robots.txt could not be read.');
      }
      if (response.status === 200 && !/^text\/plain$/i.test(response.type)) {
        throw new Error('The site did not return a readable robots.txt file.');
      }
      cached = { until: Date.now() + 3_600_000, rules: response.status === 200 ? robotsParser(robotsUrl, response.body) : null };
      if (this.robots.size >= 100) this.robots.delete(this.robots.keys().next().value!);
      this.robots.set(url.origin, cached);
    }
    if (cached.rules?.isAllowed(url.href, this.robotsAgent) === false) {
      throw new Error('This path is disallowed by the site’s robots.txt.');
    }
  }

  static forAgent(userAgent: string, maxHeaderSize?: number): PublicWeb {
    return new PublicWeb(defaultResolve, requestWithAgent(userAgent, maxHeaderSize), userAgent.split('/')[0], true);
  }

  async assertAllowed(value: string): Promise<void> {
    await this.checkRobots(publicUrl(value), AbortSignal.timeout(6000));
  }

  async get(value: string, timeoutMs = 12_000): Promise<Document> {
    try {
      const response = await this.fetch(value, AbortSignal.timeout(timeoutMs), true);
      if (response.status !== 200) {
        if ([401, 403, 451].includes(response.status)) throw new Error(`The website restricts access to this page (HTTP ${response.status}).`);
        if (response.status === 429) throw new Error('The website is rate-limiting requests (HTTP 429). Try later.');
        throw new Error(`The website returned HTTP ${response.status}.`);
      }
      return { url: response.url, type: response.type, body: response.body };
    } catch (error) {
      if (!(error instanceof Error)) throw new Error('The website request failed.');
      if (error.name === 'AbortError' || error.name === 'TimeoutError') throw new Error('The website request timed out.');
      if ('code' in error) {
        if (error.code === 'ENOTFOUND' || error.code === 'EAI_AGAIN') throw new Error('The website could not be resolved through DNS.');
        if (typeof error.code === 'string' && /CERT|TLS/.test(error.code)) throw new Error('The website’s HTTPS certificate or connection could not be verified.');
        throw new Error('The website connection failed.');
      }
      if (error instanceof TypeError) throw new Error('The website returned an invalid URL or response.');
      throw error;
    }
  }
}
