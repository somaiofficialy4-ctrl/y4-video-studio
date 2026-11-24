import { createHash } from 'node:crypto';
import type { FootageProvider, MediaCandidate, StockProvider } from '../../media-contracts.ts';
import { publicUrl } from '../research/public-web.ts';
import { hostname, stockJson, type StockQuota } from './network.ts';
import { rankFootage, reject, type ProviderResults } from './search-results.ts';

type Data = Record<string, unknown>;
const object = (value: unknown): Data => value && typeof value === 'object' ? value as Data : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const text = (value: unknown) => typeof value === 'string' ? value.trim().slice(0, 200) : '';
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : 0;
const maxBytes = 50 * 1024 * 1024;

export const providerLinks: Record<FootageProvider, string> = {
  'Wikimedia Commons': 'https://commons.wikimedia.org/',
  Pexels: 'https://www.pexels.com/',
  Pixabay: 'https://pixabay.com/',
};

export function mediaProvider(url: URL): FootageProvider | undefined {
  switch (hostname(url)) {
    case 'commons.wikimedia.org':
    case 'upload.wikimedia.org': return 'Wikimedia Commons';
    case 'api.pexels.com':
    case 'videos.pexels.com':
    case 'www.pexels.com': return 'Pexels';
    case 'pixabay.com':
    case 'cdn.pixabay.com': return 'Pixabay';
  }
}

export function readStock(provider: StockProvider, body: string, query: string): MediaCandidate[] {
  return rankFootage(stockResults(provider, body), { text: query, kind: 'manual' }, 0).items;
}

function stockResults(provider: StockProvider, body: string): ProviderResults {
  const pexels = provider === 'Pexels';
  const data = object(JSON.parse(body));
  const entries = list(pexels ? data.videos : data.hits).slice(0, 12);
  const rejected: Record<string, number> = {};
  const items = entries.flatMap((entry) => {
    const video = object(entry);
    try {
      const duration = number(video.duration);
      const page = publicUrl(String(pexels ? video.url : video.pageURL));
      const slug = decodeURIComponent(page.pathname.split('/').filter(Boolean).at(-1) ?? '');
      if (page.hostname !== (pexels ? 'www.pexels.com' : 'pixabay.com') ||
          page.search || !page.pathname.startsWith(pexels ? '/video/' : '/videos/')) return reject(rejected, 'Invalid source page');
      if (duration < 1 || duration > 120) return reject(rejected, 'Unsupported clip duration');
      const title = pexels ? slug.replace(/-\d+$/, '').replace(/-/g, ' ').trim() : text(video.tags);
      const creator = text(pexels ? object(video.user).name : video.user);
      if (!creator || !title) return reject(rejected, 'Missing title or creator attribution');
      const renditions = (pexels ? list(video.video_files) : Object.values(object(video.videos))).flatMap((entry) => {
        const rendition = object(entry);
        try {
          const width = number(rendition.width);
          const height = number(rendition.height);
          const size = number(rendition.size ?? rendition.file_size);
          const download = publicUrl(String(pexels ? rendition.link : rendition.url));
          if (download.hostname !== (pexels ? 'videos.pexels.com' : 'cdn.pixabay.com') ||
              download.search || !/\.mp4$/i.test(download.pathname) || (pexels && rendition.file_type !== 'video/mp4') ||
              !Number.isInteger(width) || !Number.isInteger(height) || Math.min(width, height) < 16 ||
              Math.max(width, height) > 1920 || size > maxBytes) return [];
          return [{ width, height, download: download.href, size }];
        } catch { return []; }
      }).sort((a, b) => {
        // Prefer bounded HD renditions on the target laptop when the API omits file sizes.
        const score = (item: typeof a) => Math.abs(Math.max(item.width, item.height) - 1280);
        return score(a) - score(b);
      });
      const best = renditions[0];
      if (!best) return reject(rejected, 'No supported authorized MP4 rendition');
      return [{
        id: createHash('sha256').update(page.href).digest('hex'), provider, title, page: page.href,
        download: best.download, width: best.width, height: best.height, duration,
        license: pexels ? 'Pexels License' : 'Pixabay Content License',
        attribution: `${creator} on ${provider}`,
      }];
    } catch { return reject(rejected, 'Invalid source page'); }
  });
  return { items, received: entries.length, rejected };
}

export type StockSearch = (provider: StockProvider, query: string, knownReset?: number, verify?: boolean) =>
  Promise<{ items: MediaCandidate[]; quota?: StockQuota; received?: number; rejected?: Record<string, number> }>;

export async function findStock(provider: StockProvider, query: string, key: string, knownReset?: number, verify = false, request = stockJson):
ReturnType<StockSearch> {
  const parameters = provider === 'Pexels' ? { query, per_page: verify ? '1' : '12' }
    : { q: query, per_page: verify ? '3' : '12', safesearch: 'true' };
  const { body, quota } = await request(provider, new URLSearchParams(Object.entries(parameters)), key, knownReset);
  try {
    const response = object(JSON.parse(body));
    if (!Array.isArray(provider === 'Pexels' ? response.videos : response.hits)) throw new Error();
    return { ...(verify ? { items: [] } : stockResults(provider, body)), quota };
  } catch { throw new Error(`${provider} returned an unreadable video search response.`); }
}
