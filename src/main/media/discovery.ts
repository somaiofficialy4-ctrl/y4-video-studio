import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import type { MediaCandidate } from '../../media-contracts.ts';
import { publicUrl } from '../research/public-web.ts';
import { relevance, topicTerms } from '../../research-relevance.ts';
import { publicResponse } from './network.ts';

const plain = (text: unknown) => typeof text === 'string' ? load(text).text().replace(/\s+/g, ' ').trim().slice(0, 500) : '';
export async function findCommons(query: string): Promise<MediaCandidate[]> {
  const url = new URL('https://commons.wikimedia.org/w/api.php');
  const terms = topicTerms(query).slice(0, 5).join(' ');
  if (!terms) return [];
  url.search = new URLSearchParams({ action: 'query', generator: 'search', gsrnamespace: '6',
    gsrsearch: 'filetype:video ' + terms, gsrlimit: '8', prop: 'imageinfo', iiprop: 'url|mime|extmetadata',
    iiextmetadatafilter: 'LicenseShortName|Artist|ImageDescription', format: 'json', formatversion: '2' }).toString();
  // This fixed public Action API is intended for software clients. The separate file
  // download still checks robots, its origin, its declared license, and the media type.
  const response = await publicResponse(url.href, 512 * 1024,
    (target) => target.origin === url.origin && target.pathname === '/w/api.php', (mime) => mime === 'application/json');
  return readCommons(response.bytes.toString('utf8'), query);
}

export function readCommons(body: string, query: string): MediaCandidate[] {
  const data = JSON.parse(body) as { query?: { pages?: { title?: string; imageinfo?: {
    mime?: string; url?: string; descriptionurl?: string;
    extmetadata?: Record<string, { value?: string }>;
  }[] }[] } };
  const pages = data.query?.pages;
  if (!Array.isArray(pages)) return [];
  return pages.slice(0, 8).flatMap((entry) => {
    const file = entry.imageinfo?.[0];
    const license = plain(file?.extmetadata?.LicenseShortName?.value);
    const title = plain(entry.title);
    if (!title || relevance(query, title, plain(file?.extmetadata?.ImageDescription?.value)) === null ||
        !/^(?:CC0(?: 1\.0)?|Public domain|CC BY(?:-SA)? [234](?:\.\d)?)$/i.test(license) ||
        !file?.url || !file.descriptionurl || !/^(?:video\/(?:webm|mp4|quicktime))$/.test(file.mime ?? '')) return [];
    try {
      const download = publicUrl(file.url);
      const page = publicUrl(file.descriptionurl);
      if (download.hostname !== 'upload.wikimedia.org' || page.hostname !== 'commons.wikimedia.org') return [];
      return [{ id: createHash('sha256').update(download.href).digest('hex'), title,
        page: page.href, download: download.href, license,
        attribution: plain(file.extmetadata?.Artist?.value) || 'See Commons file page for attribution' }];
    } catch { return []; }
  });
}
