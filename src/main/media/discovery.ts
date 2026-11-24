import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import type { MediaCandidate } from '../../media-contracts.ts';
import { publicUrl } from '../research/public-web.ts';
import { relevance, topicTerms } from '../../research-relevance.ts';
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

export async function findCommons(query: string, narration = ''): Promise<MediaCandidate[]> {
  const url = new URL('https://commons.wikimedia.org/w/api.php');
  const terms = commonsTerms(query, narration).join(' ');
  if (!terms) return [];
  url.search = new URLSearchParams({ action: 'query', generator: 'search', gsrnamespace: '6',
    gsrsearch: 'filetype:video ' + terms, gsrlimit: '12', prop: 'imageinfo', iiprop: 'url|mime|size|extmetadata',
    iiextmetadatafilter: 'LicenseShortName|Artist|ImageDescription', format: 'json', formatversion: '2' }).toString();
  // This fixed public Action API is intended for software clients. The separate file
  // download still checks robots, its origin, its declared license, and the media type.
  const response = await publicResponse(url.href, 512 * 1024,
    (target) => target.origin === url.origin && target.pathname === '/w/api.php', (mime) => mime === 'application/json');
  return readCommons(response.bytes.toString('utf8'), query, narration);
}

export function readCommons(body: string, query: string, narration = ''): MediaCandidate[] {
  const data = JSON.parse(body) as { query?: { pages?: { title?: string; imageinfo?: {
    mime?: string; url?: string; descriptionurl?: string;
    width?: number; height?: number; duration?: number; size?: number;
    extmetadata?: Record<string, { value?: string }>;
  }[] }[] } };
  const pages = data?.query?.pages;
  if (!Array.isArray(pages)) return [];
  const sceneTerms = new Set(topicTerms(narration));
  return pages.slice(0, 12).flatMap((entry) => {
    const file = entry?.imageinfo?.[0];
    const license = plain(file?.extmetadata?.LicenseShortName?.value);
    const title = plain(entry?.title);
    const description = plain(file?.extmetadata?.ImageDescription?.value);
    const topicScore = relevance(query, title, description);
    if (!title || topicScore === null || (file?.size ?? 0) > 50 * 1024 * 1024 ||
        (file?.duration !== undefined && (file.duration < 1 || file.duration > 120)) ||
        !/^(?:CC0(?: 1\.0)?|Public domain|CC BY(?:-SA)? [234](?:\.\d)?)$/i.test(license) ||
        !file?.url || !file.descriptionurl || !/^(?:video\/(?:webm|mp4|quicktime))$/.test(file.mime ?? '')) return [];
    try {
      const download = publicUrl(file.url);
      const page = publicUrl(file.descriptionurl);
      if (download.hostname !== 'upload.wikimedia.org' || page.hostname !== 'commons.wikimedia.org') return [];
      const sceneScore = topicTerms(title).filter((term) => sceneTerms.has(term)).length * 3 +
        topicTerms(description).filter((term) => sceneTerms.has(term)).length;
      return [{ score: topicScore + sceneScore, item: { id: createHash('sha256').update(download.href).digest('hex'), title,
        page: page.href, download: download.href, license, provider: 'Wikimedia Commons' as const,
        width: file.width, height: file.height, duration: file.duration,
        attribution: plain(file.extmetadata?.Artist?.value) || 'See Commons file page for attribution' } }];
    } catch { return []; }
  }).sort((a, b) => b.score - a.score).slice(0, 8).map(({ item }) => item);
}
