import { load } from 'cheerio';
import type { Source, Topic } from '../../research-contracts.ts';
import type { Brief } from '../../contracts.ts';
import { publicUrl } from './public-web.ts';
import { evidenceText, officialSubject, topicTerms } from '../../research-relevance.ts';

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

export interface PageLink { url: string; title: string; index?: boolean }
export interface ParsedDocument { source?: Source; links: PageLink[]; reason?: string }

function structuredArticles($: ReturnType<typeof load>): Record<string, unknown>[] {
  function nodes(value: unknown, depth: number): Record<string, unknown>[] {
    if (depth > 3 || !value || typeof value !== 'object') return [];
    if (Array.isArray(value)) return value.slice(0, 20).flatMap((node) => nodes(node, depth + 1));
    const item = value as Record<string, unknown>;
    return [item, ...nodes(item['@graph'], depth + 1)];
  }
  return $('script[type="application/ld+json"]').toArray().slice(0, 12).flatMap((script) => {
    const data = $(script).text();
    if (data.length > 180_000) return [];
    try { return nodes(JSON.parse(data), 0); } catch { return []; }
  });
}

export function readDocument(document: { url: string; type: string; body: string }, claimQuery?: string): ParsedDocument {
  const url = new URL(document.url);
  const host = url.hostname;
  const publisher = feeds.find(({ url, kind }) => kind !== 'community' &&
    new URL(url).hostname.replace(/^www\./, '') === host.replace(/^www\./, ''));
  const base = { url: document.url, publisher: publisher?.publisher ?? host, kind: publisher?.kind ?? 'user-link' } as const;
  if (document.type === 'text/plain') {
    const excerpt = clean(document.body, 1600);
    return excerpt.length >= 60 ? { source: { ...base, title: host, published: null, excerpt }, links: [] }
      : { links: [], reason: 'The text document did not contain a substantive excerpt.' };
  }
  if (/xml/i.test(document.type) && !/html/i.test(document.type)) {
    const links = readFeed(document.body, { url: document.url, publisher: host, category: 'Technology', kind: 'publication' }, document.url)
      .flatMap((item) => item.sources.filter((source) => new URL(source.url).origin === url.origin)
        .map(({ url, title }) => ({ url, title })));
    return { links, reason: 'Publisher feed. Article pages are fetched separately for evidence.' };
  }
  if (!/html/i.test(document.type)) return { links: [], reason: 'The response is not an HTML article or plain-text page.' };
  const $ = load(document.body);
  const metadata = structuredArticles($);
  const types = (node: Record<string, unknown>) => [node['@type']].flat().filter((type): type is string => typeof type === 'string');
  const articleData = metadata.find((node) => types(node).some((type) => /(?:Article|BlogPosting|NewsPosting)$/i.test(type)));
  const metaTitle = $('meta[property="og:title"]').attr('content') ?? $('title').first().text();
  const title = clean(typeof articleData?.headline === 'string' ? articleData.headline : metaTitle, 200) || host;
  const published = date((typeof articleData?.datePublished === 'string' ? articleData.datePublished : undefined) ??
    $('meta[property="article:published_time"], meta[name="datePublished"], meta[itemprop="datePublished"]').first().attr('content') ??
    $('time[itemprop="datePublished"]').first().attr('datetime'));
  const help = host === 'support.google.com' && /^\/gemini(?:\/|$)/.test(url.pathname);
  const isListing = !articleData && $('meta[property="og:type"]').attr('content') !== 'article' &&
    (metadata.some((node) => types(node).some((type) => /(?:CollectionPage|ItemList)$/i.test(type))) ||
      (help && /^\/gemini\/?$/.test(url.pathname)) ||
      (host === 'blog.google' && /\/(?:technology\/ai|products\/gemini|gemini-models|gemini-app)\/?$/.test(url.pathname)));
  const advertisedFeeds = $('link[rel="alternate"][type="application/rss+xml"], link[rel="alternate"][type="application/atom+xml"]')
    .toArray().slice(0, 3).flatMap((node) => {
      const target = optionalUrl($(node).attr('href') ?? '', url.href);
      return target && target !== url.href && new URL(target).origin === url.origin ? [{ url: target, title, index: true }] : [];
    });
  removeNonContent($);
  const main = $('.devsite-article-body, .article-container, [itemprop="mainEntity"], main, [role="main"]').first();
  const scope = main.length ? main : $('body');
  const candidates = new Map<string, PageLink>();
  if (isListing && host === 'blog.google') {
    const feed = new URL(url.pathname.replace(/\/?$/, '/rss/'), url);
    candidates.set(feed.href, { url: feed.href, title, index: true });
  }
  if (isListing) {
    advertisedFeeds.forEach((feed) => candidates.set(feed.url, feed));
    for (const item of metadata.flatMap((node) => Array.isArray(node.itemListElement) ? node.itemListElement.slice(0, 30) : [])) {
      if (!item || typeof item !== 'object') continue;
      const entry = item.item && typeof item.item === 'object' ? item.item : item;
      const target = typeof entry.url === 'string' ? optionalUrl(entry.url, url.href) : null;
      if (target && target !== url.href && new URL(target).origin === url.origin && typeof entry.name === 'string') {
        candidates.set(target, { url: target, title: clean(entry.name, 180) });
      }
    }
  }
  scope.find('a[href]').toArray().slice(0, 600).forEach((node) => {
    const anchor = $(node);
    const href = anchor.attr('href');
    if (!href || href.startsWith('#')) return;
    const target = optionalUrl(href, url.href);
    const label = clean(anchor.attr('aria-label') ?? (anchor.find('h2, h3, h4').first().text() || anchor.text()), 180);
    if (!target || target === url.href || new URL(target).origin !== url.origin || label.length < 11 ||
      /^(?:read more|learn more|click here|all posts|see all|sign in|subscribe|privacy policy|terms of use)$/i.test(label) ||
      /\.(?:pdf|svg|zip|png|jpg|webp|mp4)(?:$|\?)/i.test(target)) return;
    const previous = candidates.get(target);
    if (!previous || previous.title.length < label.length) candidates.set(target, { url: target, title: label });
  });
  const links = [...candidates.values()].slice(0, 100);
  if (isListing) return { links, reason: 'Category or index page. Its article links can be researched, but the index is not article evidence.' };
  if (articleData?.isAccessibleForFree === false || articleData?.isAccessibleForFree === 'false' ||
      $('meta[itemprop="isAccessibleForFree"][content="false"]').length) {
    return { links: [], reason: 'The publisher marks this article as access-restricted.' };
  }
  const article = scope.find('[itemprop="articleBody"], .article-body, .article-content, .post-content, .markdown-body, article').first();
  const container = article.length ? article : scope;
  const paragraphs = container.find(help || claimQuery ? 'p, li, tr, dd, h2, h3' : 'p, li').toArray().slice(0, 1800).map((node) => {
    const item = $(node);
    if (item.find('p, li').length) return '';
    const text = clean(node.tagName === 'tr'
      ? item.find('th, td').toArray().map((cell) => $(cell).text()).join(' · ') : item.text(), 650);
    const linked = clean(item.find('a').text(), 650);
    return text.length >= (claimQuery ? 24 : 42) && linked.length < text.length * 0.75 ? text : '';
  }).filter(Boolean);
  const structuredBody = typeof articleData?.articleBody === 'string' ? plain(articleData.articleBody, 1600) : '';
  const blocks = [...new Set(paragraphs)];
  if (claimQuery) {
    const target = new Set(topicTerms(claimQuery));
    const stem = (word: string) => word.replace(/(?:s|ing|ion)$/, '');
    const roots = new Set([...target].map(stem));
    const candidates = [...new Set([...structuredBody.split(/(?<=[.!?])\s+/), ...blocks])].flatMap((block) => {
      const cleanText = evidenceText(block);
      const score = topicTerms(cleanText).filter((term) => roots.has(stem(term))).length;
      return cleanText && score ? [{ cleanText, score }] : [];
    }).sort((a, b) => b.score - a.score);
    blocks.splice(0, blocks.length, ...candidates.slice(0, 8).map(({ cleanText }) => cleanText));
  }
  const excerpt = clean((!claimQuery && structuredBody) || blocks.slice(0, 12).join(' '), 1600);
  if (excerpt.length < 65) return { links, reason: links.length
    ? 'The page yielded links but no substantive article text. It may be an index or require JavaScript.'
    : 'No substantive article text was available. The page may require JavaScript or sign-in.' };
  const source: Source = { ...base, title, published, excerpt };
  if (officialSubject(source)) source.kind = 'official';
  if (help || host === 'blog.google' || host === 'ai.google.dev' || host === 'aistudio.google.com') {
    source.kind = 'official';
    source.publisher = 'Google';
  }
  return { source, links };
}

export function readPage(document: { url: string; type: string; body: string }): Source {
  const parsed = readDocument(document);
  if (!parsed.source) throw new Error(parsed.reason);
  return parsed.source;
}
