import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import type { MediaCandidate } from '../../media-contracts.ts';
import { publicUrl } from '../research/public-web.ts';
import { relevance, topicTerms } from '../../research-relevance.ts';
import { reject, type ProviderResults } from './search-results.ts';
import { publicResponse } from './network.ts';

const plain = (text: unknown) => typeof text === 'string' ? load(text).text().replace(/\s+/g, ' ').trim().slice(0, 500) : '';
export function commonsTerms(topic: string, narration = ''): string[] {
  const generic = new Set(['ai', 'tech', 'gaming', 'software', 'technology', 'cybersecurity', 'security', 'games']);
  const base = topicTerms(topic);
  const specific = base.filter((term) => !generic.has(term));
  const anchors = (specific.length ? specific : base).slice(0, 4);
  const names = narration.match(/(?<![\p{L}\p{N}])[A-Z][\p{L}\p{N}-]{1,}/gu) ?? [];
  const extra = topicTerms(names.join(' ')).filter((term) =>
    !anchors.includes(term) && !generic.has(term) && !/^(?:ma|ogtahay|waxay|waxaa|haddii|la|tani|marka|ugu|sida|waa|waxaan|adiga|y4)$/i.test(term));
  return [...anchors, ...extra.slice(0, 5 - anchors.length)];
}

export async function findCommons(query: string, exact = false): Promise<ProviderResults> {
  const url = new URL('https://commons.wikimedia.org/w/api.php');
  const terms = exact ? ' + query + ' : query;
  url.search = new URLSearchParams({ action: 'query', generator: 'search', gsrnamespace: '6',
    gsrsearch: 'filetype:video ' + terms, gsrlimit: '12', prop: 'imageinfo', iiprop: 'url|mime|size|extmetadata',
    iiextmetadatafilter: 'LicenseShortName|Artist|ImageDescription', format: 'json', formatversion: '2' }).toString();
  // This fixed public Action API is intended for software clients. The separate file
  // download still checks robots, its origin, its declared license, and the media type.
  const response = await publicResponse(url.href, 512 * 1024,
    (target) => target.origin === url.origin && target.pathname === '/w/api.php', (mime) => mime === 'application/json');
  return commonsResults(response.bytes.toString('utf8'));
}

export function readCommons(body: string, query: string, narration = ''): MediaCandidate[] {
  const sceneTerms = new Set(topicTerms(narration));
  return commonsResults(body).items.flatMap((item) => {
    const topicScore = relevance(query, item.title, item.description ?? '');
    if (topicScore === null) return [];
    const sceneScore = topicTerms(item.title).filter((term) => sceneTerms.has(term)).length * 3 +
      topicTerms(item.description ?? '').filter((term) => sceneTerms.has(term)).length;
    return [{ score: topicScore + sceneScore, item }];
  }).sort((a, b) => b.score - a.score).map(({ item }) => item);
}

function commonsResults(body: string): ProviderResults {
  const data = JSON.parse(body) as { query?: { pages?: { title?: string; imageinfo?: {
    mime?: string; url?: string; descriptionurl?: string;
    width?: number; height?: number; duration?: number; size?: number;
    extmetadata?: Record<string, { value?: string }>;
  }[] }[] } };
  const pages = Array.isArray(data?.query?.pages) ? data.query.pages.slice(0, 12) : [];
  const rejected: Record<string, number> = {};
  const items = pages.flatMap((entry) => {
    const file = entry?.imageinfo?.[0];
    const license = plain(file?.extmetadata?.LicenseShortName?.value);
    const title = plain(entry?.title);
    const description = plain(file?.extmetadata?.ImageDescription?.value);
    if (!/^(?:CC0(?: 1\.0)?|Public domain|CC BY(?:-SA)? [234](?:\.\d)?)$/i.test(license)) {
      return reject(rejected, 'Missing or unsupported reuse license');
    }
    if (!title || !file?.url || !file.descriptionurl || !/^(?:video\/(?:webm|mp4|quicktime))$/.test(file.mime ?? '')) {
      return reject(rejected, 'Missing title or unsupported video format');
    }
    if ((file.size ?? 0) > 50 * 1024 * 1024 || (file.duration !== undefined && (file.duration < 1 || file.duration > 120))) {
      return reject(rejected, 'Unsupported size or duration');
    }
    try {
      const download = publicUrl(file.url);
      const page = publicUrl(file.descriptionurl);
      if (download.hostname !== 'upload.wikimedia.org' || page.hostname !== 'commons.wikimedia.org') throw new Error();
      return [{ id: createHash('sha256').update(download.href).digest('hex'), title, description,
        page: page.href, download: download.href, license, provider: 'Wikimedia Commons' as const,
        width: file.width, height: file.height, duration: file.duration,
        attribution: plain(file.extmetadata?.Artist?.value) || 'See Commons file page for attribution' }];
    } catch { return reject(rejected, 'Invalid Commons media origin'); }
  });
  return { items, received: pages.length, rejected };
}
