import { load } from 'cheerio';
import type { Source, Topic } from '../../research-contracts.ts';
import type { Brief } from '../../contracts.ts';
import { publicUrl } from './public-web.ts';

export interface Feed {
  url: string;
  publisher: string;
  category: Brief['category'];
  kind: Source['kind'];
}

export const feeds: Feed[] = [
  { url: 'https://deepmind.google/blog/rss.xml', publisher: 'Google DeepMind', category: 'AI', kind: 'official' },
  { url: 'https://www.microsoft.com/en-us/security/blog/feed/', publisher: 'Microsoft Security', category: 'Cybersecurity', kind: 'official' },
  { url: 'https://github.blog/feed/', publisher: 'GitHub', category: 'Software', kind: 'official' },
  { url: 'https://news.xbox.com/en-us/feed/', publisher: 'Xbox Wire', category: 'Gaming', kind: 'official' },
  { url: 'https://arstechnica.com/feed/', publisher: 'Ars Technica', category: 'Technology', kind: 'publication' },
  { url: 'https://news.ycombinator.com/rss', publisher: 'Hacker News', category: 'Technology', kind: 'community' },
];

const clean = (text: string, limit: number): string => text.replace(/\s+/g, ' ').trim().slice(0, limit);
const date = (text: string | undefined): string | null => {
  const time = text && /\d{4}/.test(text) ? Date.parse(text) : NaN;
  return Number.isFinite(time) && time <= Date.now() + 86_400_000 ? new Date(time).toISOString() : null;
};

function removeNonContent($: ReturnType<typeof load>): void {
  $('script, style, iframe, form, nav, footer, noscript, svg, template, [hidden], [aria-hidden=true]').remove();
}

function plain(fragment: string, limit: number): string {
  const $ = load(fragment);
  removeNonContent($);
  return clean($.root().text(), limit);
}

function optionalUrl(raw: string, base: string): string | null {
  try { return publicUrl(new URL(raw, base).href).href; } catch { return null; }
}

const categoryWords: Partial<Record<Brief['category'], RegExp>> = {
  AI: /\b(ai|llm|gemini|chatgpt|openai|claude|model|machine learning)\b/i,
  Cybersecurity: /\b(security|privacy|breach|malware|phishing|ransomware|vulnerability|cve)\b/i,
  Gaming: /\b(gaming|games?|xbox|steam|nintendo|playstation)\b/i,
  Software: /\b(software|linux|github|browser|windows|app|programming|developer)\b/i,
};

export function readFeed(xml: string, feed: Feed, finalUrl: string): Omit<Topic, 'id'>[] {
  const $ = load(xml, { xml: true });
  const entries = $('item, entry').toArray().slice(0, 25);
  if (!entries.length && !$('rss, feed').length) throw new Error('This publisher did not return a readable news feed.');
  return entries.flatMap((element) => {
    const node = $(element);
    const title = plain(node.children('title').first().text(), 200);
    const links = node.children('link');
    const alternate = links.filter('[rel="alternate"]').first();
    const link = alternate.length ? alternate : links.first();
    const url = optionalUrl(link.attr('href') ?? link.text(), finalUrl);
    if (!title || !url || !link.length) return [];
    const published = date(node.children('pubDate, published, dc\\:date').first().text());
    const excerpt = feed.kind === 'community' ? '' : plain(node.children('description, summary').first().text(), 400);
    const sourceHost = new URL(url).hostname;
    const samePublisher = sourceHost === new URL(finalUrl).hostname ||
      sourceHost.replace(/^www\./, '') === new URL(finalUrl).hostname.replace(/^www\./, '');
    const kind = feed.kind === 'community' ? 'community' : samePublisher ? feed.kind : 'user-link';
    const source: Source = {
      url, title, published: kind === 'community' && sourceHost !== 'news.ycombinator.com' ? null : published,
      excerpt, publisher: kind === 'user-link' || kind === 'community' ? sourceHost : feed.publisher, kind,
    };
    const comments = optionalUrl(node.children('comments').first().text(), finalUrl);
    const hasDiscussion = !!comments && new URL(comments).hostname === 'news.ycombinator.com' &&
      new URL(comments).pathname === '/item';
    const signal = feed.kind === 'community' && hasDiscussion ? 'Featured on the Hacker News front page' : null;
    const category = feed.category === 'Technology'
      ? (Object.entries(categoryWords).find(([, pattern]) => pattern.test(title))?.[0] as Brief['category'] | undefined) ?? 'Technology'
      : feed.category;
    return [{
      title, category, summary: excerpt || (signal ? 'Community discussion and the original linked story.' : 'No summary supplied by the publisher.'),
      published, sources: signal && comments !== url ? [source, {
        url: comments!, title: 'Hacker News discussion', published, excerpt: '',
        publisher: 'Hacker News', kind: 'community',
      }] : [source], signal,
    }];
  });
}

export function readSearch(body: string): Source[] {
  const response: unknown = JSON.parse(body);
  if (!response || typeof response !== 'object' || !('hits' in response) || !Array.isArray(response.hits)) return [];
  return response.hits.slice(0, 4).flatMap((value: unknown) => {
    if (!value || typeof value !== 'object') return [];
    const hit = value as Record<string, unknown>;
    if (typeof hit.title !== 'string' || typeof hit.objectID !== 'string' || !/^\d+$/.test(hit.objectID)) return [];
    const discussion = 'https://news.ycombinator.com/item?id=' + hit.objectID;
    const url = typeof hit.url === 'string' && /^https:\/\//i.test(hit.url) ? optionalUrl(hit.url, discussion) : null;
    const title = plain(hit.title, 200);
    if (!title) return [];
    return [
      { url: discussion, title, kind: 'community' as const, publisher: 'Hacker News search',
        excerpt: '', published: date(typeof hit.created_at === 'string' ? hit.created_at : undefined) },
      ...(url && url !== discussion ? [{ url, title, kind: 'community' as const, publisher: new URL(url).hostname,
        excerpt: '', published: null }] : []),
    ];
  });
}

export function readPage(document: { url: string; type: string; body: string }): Source {
  const host = new URL(document.url).hostname;
  const publisher = feeds.find(({ url, kind }) => kind !== 'community' &&
    new URL(url).hostname.replace(/^www\./, '') === host.replace(/^www\./, ''));
  const base = { url: document.url, publisher: publisher?.publisher ?? host, kind: publisher?.kind ?? 'user-link' } as const;
  if (document.type === 'text/plain') return { ...base, title: host, published: null, excerpt: clean(document.body, 1200) };
  if (!/html/i.test(document.type)) throw new Error('Use a public HTML or plain-text article for link research.');
  const $ = load(document.body);
  const title = clean($('meta[property="og:title"]').attr('content') ?? $('title').first().text(), 200) || host;
  const published = date($('meta[property="article:published_time"], meta[name="datePublished"], meta[itemprop="datePublished"]').first().attr('content') ??
    $('time[itemprop="datePublished"]').first().attr('datetime'));
  removeNonContent($);
  const article = $('article').first();
  const main = article.length ? article : $('main').first();
  const excerpt = clean((main.length ? main : $('body')).find('p').slice(0, 12).map((_index, node) => $(node).text()).get().join(' '), 1200) ||
    clean($('meta[name="description"]').first().attr('content') ?? '', 400);
  if (!excerpt) throw new Error('No readable article text was available. The page may require scripts or sign-in.');
  return { ...base, title, published, excerpt };
}
