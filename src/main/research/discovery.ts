import { relevance, sourceRelevance, topicTerms } from '../../research-relevance.ts';
import type { SourceDiagnostic } from '../../research-contracts.ts';
import { publicUrl } from './public-web.ts';
import type { PublicWeb } from './public-web.ts';
import { readSearch } from './sources.ts';
import type { PageLink } from './sources.ts';

const official = [
  { term: 'artcraft', url: 'https://getartcraft.com/', title: 'ArtCraft official site' },
  { term: 'artcraft', url: 'https://github.com/storytold/artcraft', title: 'ArtCraft upstream repository' },
  { term: 'firefly', url: 'https://www.adobe.com/products/firefly.html', title: 'Adobe Firefly official product page' },
  { term: 'adobe', url: 'https://blog.adobe.com/', title: 'Adobe official blog' },
  { term: 'gemini', url: 'https://support.google.com/gemini/', title: 'Official Google Gemini Help' },
  { term: 'gemini', url: 'https://gemini.google.com/overview/', title: 'Official Gemini product overview' },
  { term: 'gemini', url: 'https://blog.google/products/gemini/', title: 'Google Gemini official articles' },
  { term: 'gemini', url: 'https://ai.google.dev/gemini-api/docs', title: 'Google Gemini API documentation' },
  { term: 'github', url: 'https://github.blog/', title: 'GitHub official blog' },
  { term: 'xbox', url: 'https://news.xbox.com/en-us/', title: 'Xbox official news' },
];

export function publisherSeeds(query: string): PageLink[] {
  const terms = topicTerms(query);
  const matches = official.filter(({ term }) => terms.includes(term));
  if (!matches.length && terms.includes('ai')) matches.push({
    term: 'ai', url: 'https://blog.google/technology/ai/', title: 'Google official AI articles',
  });
  return matches
    .concat(terms.includes('adobe') && terms.includes('artcraft') ? [
      { term: 'adobe', url: 'https://www.adobe.com/products/firefly.html', title: 'Adobe Firefly official product page' },
    ] : []).map(({ url, title }) => ({ url, title }));
}

function api(url: string, values: Record<string, string>): string {
  const target = new URL(url);
  target.search = new URLSearchParams(values).toString();
  return target.href;
}

function records(body: string, key: string): Record<string, unknown>[] {
  const value: unknown = JSON.parse(body);
  if (!value || typeof value !== 'object') return [];
  const list: unknown = (value as Record<string, unknown>)[key];
  return Array.isArray(list) ? list.slice(0, 8).filter((row): row is Record<string, unknown> =>
    !!row && typeof row === 'object' && !Array.isArray(row)) : [];
}

function linksFrom(body: string, key: string, urlKey: string, titleKey: string): PageLink[] {
  return records(body, key).flatMap((row) => {
    if (typeof row[urlKey] !== 'string' || typeof row[titleKey] !== 'string') return [];
    try { return [{ url: publicUrl(row[urlKey]).href, title: row[titleKey].slice(0, 180) }]; }
    catch { return []; }
  });
}

export async function discover(query: string, web: Pick<PublicWeb, 'get'>, claimSearch = false): Promise<{ links: PageLink[]; diagnostics: SourceDiagnostic[] }> {
  const terms = topicTerms(query);
  if (!terms.length) return { links: [], diagnostics: [] };
  const normalized = terms.slice(0, 6).join(' ');
  const niche = terms.includes('artcraft') ? 'artcraft' : terms.find((term) => !['ai', 'software', 'technology', 'gaming', 'google'].includes(term));
  const providers = [
    { name: 'GDELT news search', url: api('https://api.gdeltproject.org/api/v2/doc/doc', {
      query: normalized, mode: 'ArtList', format: 'json', maxrecords: '8',
    }), parse: (body: string) => linksFrom(body, 'articles', 'url', 'title') },
    { name: 'Hacker News search', url: api('https://hn.algolia.com/api/v1/search', {
      query: claimSearch ? normalized : niche ?? normalized, tags: 'story', hitsPerPage: '4',
    }), parse: (body: string) => readSearch(body)
      .filter(({ url }) => new URL(url).hostname !== 'news.ycombinator.com')
      .map(({ url, title }) => ({ url, title })) },
    ...(!claimSearch && niche && niche.length > 2 ? [{ name: 'GitHub public repository search', url: api('https://api.github.com/search/repositories', {
      q: niche + ' in:name', per_page: '4',
    }), parse: (body: string) => linksFrom(body, 'items', 'html_url', 'full_name')
      .filter(({ url }) => new URL(url).hostname === 'github.com') }] : []),
  ];
  const results = await Promise.all(providers.map(async ({ name, url, parse }) => {
    try {
      const response = await web.get(url, 8000);
      if (response.type !== 'application/json') throw new Error('Search endpoint did not return JSON.');
      const links = parse(response.body);
      const diagnostic: SourceDiagnostic = { url, finalUrl: response.url, outcome: links.length ? 'discovered' : 'rejected',
        detail: `${name}: ${links.length ? links.length + ' candidate links.' : 'no candidate links.'}` };
      return { links, diagnostic };
    } catch (error) {
      const detail = error instanceof SyntaxError ? 'Search endpoint returned invalid JSON.'
        : error instanceof Error ? error.message : 'Search endpoint unavailable.';
      return { links: [], diagnostic: { url, outcome: 'rejected', detail: `${name}: ${detail}` } as SourceDiagnostic };
    }
  }));
  return { links: results.flatMap(({ links }) => links), diagnostics: results.map(({ diagnostic }) => diagnostic) };
}

export function linkScore(query: string, link: PageLink): number | null {
  if (link.index) return 20;
  const hostname = new URL(link.url).hostname;
  const path = new URL(link.url).pathname.replace(/[-_/]+/g, ' ');
  if (hostname === 'blog.google' && topicTerms(query).includes('gemini') && topicTerms(link.title + ' ' + path).includes('gemini')) return 15;
  return relevance(query, link.title, path) ?? sourceRelevance(query, {
    ...link, excerpt: path, kind: 'user-link', published: null, publisher: hostname,
  });
}
