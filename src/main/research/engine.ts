import { officialClaimLinks, productResearchMismatch, rankClaimSources } from '../content/claims.ts';
import { createHash, randomUUID } from 'node:crypto';
import type { ResearchReport, ResearchRequest, Source, SourceDiagnostic, Topic, Topics } from '../../research-contracts.ts';
import type { StudioDatabase } from '../database.ts';
import { claimStatus, ResearchData } from './data.ts';
import { PublicWeb, publicUrl } from './public-web.ts';
import { feeds, readDocument, readFeed } from './sources.ts';
import type { PageLink, ParsedDocument } from './sources.ts';
import { discover, linkScore, publisherSeeds } from './discovery.ts';
import { researchRequest } from './actions.ts';
import { evidenceText, reportEvidence, sourceRelevance, topicTerms } from '../../research-relevance.ts';

const hour = 3_600_000;
const day = hour * 24;
const tidy = (text: string) => topicTerms(text).join(' ');
const idFor = (url: string) => createHash('sha256').update(url).digest('hex').slice(0, 24);
function sourceKey(value: string) {
  const url = new URL(value);
  url.hash = '';
  for (const name of [...url.searchParams.keys()]) {
    if (/^(?:utm_.*|gclid|fbclid)$/i.test(name)) url.searchParams.delete(name);
  }
  url.searchParams.sort();
  return url.href;
}
function distinctSources(sources: Source[]): Source[] {
  const unique = new Map<string, Source>();
  for (const source of sources) {
    const key = sourceKey(source.url);
    const previous = unique.get(key);
    // A community repost must not replace the publisher's evidence for the same URL.
    if (!previous || (!previous.excerpt && source.excerpt)) unique.set(key, source);
  }
  return [...unique.values()];
}
export class ResearchEngine {
  readonly data: ResearchData;
  private pendingTopics?: Promise<Topics>;
  private pendingReports = new Map<string, Promise<ResearchReport>>();
  private pageRequests = new Map<string, Promise<ParsedDocument & { finalUrl: string }>>();
  private lastRefresh: number | null = null;
  constructor(private readonly db: StudioDatabase, private readonly web: Pick<PublicWeb, 'get'> = new PublicWeb(),
    private readonly now = Date.now) {
    this.data = new ResearchData(db.db);
  }

  async topics(refresh: boolean): Promise<Topics> {
    const cached = this.data.topics();
    const now = this.now();
    if (!refresh && cached.checked !== null && now - cached.checked < day) return cached;
    if (this.lastRefresh !== null && now - this.lastRefresh < 60_000 && !this.pendingTopics) {
      return { ...cached, notes: [...cached.notes, 'Wait one minute between feed refreshes.'] };
    }
    this.pendingTopics ??= this.fetchTopics(cached).finally(() => { this.pendingTopics = undefined; });
    return this.pendingTopics;
  }

  private async fetchTopics(cached: Topics): Promise<Topics> {
    this.lastRefresh = this.now();
    const items: Topic[] = [];
    const notes: string[] = [];
    // Two publisher groups at a time keep CPU and network use bounded.
    for (let index = 0; index < feeds.length; index += 2) {
      const group = feeds.slice(index, index + 2);
      const results = await Promise.allSettled(group.map(async (feed) => {
        const file = await this.web.get(feed.url);
        return readFeed(file.body, feed, file.url);
      }));
      results.forEach((result, offset) => {
        if (result.status === 'fulfilled') items.push(...result.value.map((topic) => ({ ...topic, id: idFor(topic.sources[0].url) })));
        else notes.push(`${group[offset].publisher} feed unavailable.`);
      });
    }
    if (!items.length) return { ...cached, notes: [...notes, 'No feeds yielded current suggestions. Existing results, if any, are cached.'] };
    const byUrl = new Map<string, Topic>();
    for (const item of items) {
      const key = tidy(item.title);
      const previous = byUrl.get(item.id) ?? [...byUrl.values()].find((candidate) => tidy(candidate.title) === key);
      if (!previous) byUrl.set(item.id, item);
      else {
        previous.sources = distinctSources([...previous.sources, ...item.sources]);
        previous.signal ??= item.signal;
        if (previous.summary.startsWith('Community') && item.sources[0].kind !== 'community') previous.summary = item.summary;
      }
    }
    const cutoff = this.now() - 14 * day;
    const suggestions = [...byUrl.values()].filter((topic) => topic.signal || (topic.published && Date.parse(topic.published) >= cutoff))
      .sort((a, b) => (b.published ?? '').localeCompare(a.published ?? ''));
    const trending = suggestions.filter((topic) => topic.signal).slice(0, 3);
    const recent = suggestions.filter((topic) => !topic.signal);
    const highlights = [...new Set(recent.map(({ category }) => category))]
      .map((category) => recent.find((topic) => topic.category === category)!);
    const result = { items: [...trending, ...highlights, ...recent.filter((topic) => !highlights.includes(topic))].slice(0, 10),
      checked: this.now(), notes };
    this.data.cache('topics', result, result.checked);
    this.data.cache('corpus', [...byUrl.values()].slice(0, 150), result.checked);
    return result;
  }

  retry(id: string): Promise<ResearchReport> {
    const report = this.data.report(id);
    const { project, conversation } = this.data.scope(id);

    // Imported reports remain immutable, unverified research leads.
    // Retrieve original public sources in a separate research report.
    if (report.deepResearch) {
      const urls = report.sources.map(({ url }) => url).slice(0, 12);
      return this.research({
        projectId: project,
        query: report.query,
        category: null,
        urls,
      }, conversation, true);
    }

    const [category, ...originalUrls] = this.data.cached<string[]>('report-input:' + id)?.value ?? [];
    const query = report.query === 'Public links' ? '' : report.query;
    const urls = originalUrls.length || query ? originalUrls : report.sources.slice(0, 3).map(({ url }) => url);
    const request = researchRequest({ projectId: project, query, urls: urls.slice(0, 3), category: category || null });
    const claimSearch = report.pipeline === 3;
    if (claimSearch) request.urls = [...new Set([...request.urls, ...officialClaimLinks(query)])].slice(0, 6);
    return this.research(request, conversation, true, claimSearch);
  }

  async research(input: ResearchRequest, conversation: string | null = null, refresh = false, claimSearch = false): Promise<ResearchReport> {
    if (input.projectId) this.db.open(input.projectId);
    const urls = [...new Set(input.urls.map((url) => publicUrl(url).href))];
    const canonical = input.query.trim();
    const previous = this.data.reports(input.projectId, conversation).find((report) =>
      this.now() - report.created < day && report.pipeline === (claimSearch ? 3 : 2) && report.query === (canonical || 'Public links') &&
      this.data.cached<string[]>('report-input:' + report.id)?.value.join('\n') === [input.category ?? '', ...urls].join('\n'));
    if (previous && !refresh) return previous;

    const key = JSON.stringify([input.projectId, conversation, canonical, input.category, urls, claimSearch]);
    const pending = this.pendingReports.get(key);
    if (pending) return pending;
    if (this.pendingReports.size >= 2) throw new Error('Wait for an ongoing research request to finish.');
    const work = this.collect({ ...input, query: canonical, urls }, conversation, claimSearch)
      .finally(() => this.pendingReports.delete(key));
    this.pendingReports.set(key, work);
    return work;
  }

  private async collect(input: ResearchRequest, conversation: string | null, claimSearch: boolean): Promise<ResearchReport> {
    const notes: string[] = [];
    const sources: Source[] = [];
    const diagnostics: SourceDiagnostic[] = [];
    const visited = new Set<string>();
    const hasTopic = topicTerms(input.query).length > 0;
    const maxPages = 10;

    const visit = async (url: string, depth: number): Promise<void> => {
      if (visited.has(url)) return;
      if (visited.size >= maxPages || sources.length >= 6) {
        if (!diagnostics.some((entry) => entry.url === url)) {
          diagnostics.push({ url, outcome: 'rejected', detail: 'Skipped after reaching the report’s page or evidence limit.' });
        }
        return;
      }
      visited.add(url);
      try {
        const page = await this.page(url, claimSearch ? input.query : undefined);
        const irrelevantGeminiAnnouncement = productResearchMismatch(input.query, page.source?.title ?? '');
        if (page.source && !irrelevantGeminiAnnouncement && (claimSearch ? rankClaimSources(input.query, [page.source]).length > 0 : !hasTopic || sourceRelevance(input.query, page.source) !== null)) {
          if (!sources.some((source) => sourceKey(source.url) === sourceKey(page.source!.url))) sources.push(page.source);
          diagnostics.push({ url, finalUrl: page.finalUrl, outcome: 'used', detail: 'Retrieved article or product-page text matched the topic.' });
          return;
        }
        const candidates = depth < 2 ? page.links.map((link) => ({ link, score: hasTopic ? linkScore(input.query, link) : 1 }))
          .filter((item) => item.score !== null && !visited.has(item.link.url))
          .sort((a, b) => b.score! - a.score!).slice(0, 3) : [];
        const reason = irrelevantGeminiAnnouncement ? 'The title is an announcement or partnership outside this claim’s subject.' :
          page.reason ?? 'The extracted text did not match the topic.';
        diagnostics.push({ url, finalUrl: page.finalUrl, outcome: candidates.length ? 'discovered' : 'rejected',
          detail: candidates.length ? `${reason} Trying ${candidates.length} related links.` : reason });
        for (const { link } of candidates) await visit(link.url, 1);
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'Source retrieval failed.';
        diagnostics.push({ url, outcome: 'rejected', detail });
        const requested = new URL(url);
        if (input.urls.includes(url)) notes.push(`${requested.hostname}: ${detail}`);
        if (depth === 0 && requested.hostname === 'gemini.google.com' && requested.pathname === '/') {
          await visit('https://support.google.com/gemini/', depth + 1);
        }
      }
    };

    for (const url of input.urls) await visit(url, 0);
    if (hasTopic && sources.length < 4 && (!claimSearch || sources.length === 0)) {
      const seeds = claimSearch ? [] : publisherSeeds(input.query);
      const cached = this.data.cached<Topic[]>('corpus')?.value ?? [];
      const feedLinks = (claimSearch ? [] : cached).flatMap(({ sources }) => sources).filter(({ kind }) => kind !== 'community');
      // Start independent index searches while visiting publisher pages.
      const search = discover(input.query, this.web, claimSearch);
      for (const seed of seeds.slice(0, 4)) await visit(seed.url, 0);
      const results = await search;
      diagnostics.push(...results.diagnostics);
      const candidates = [...new Map([...results.links, ...feedLinks].map((link): [string, PageLink] => [link.url, link])).values()]
        .filter((link) => !visited.has(link.url))
        .map((link) => ({ link, score: linkScore(input.query, link) }))
        .sort((a, b) => (b.score ?? -1) - (a.score ?? -1)).slice(0, 10);
      for (const { link, score } of candidates) {
        if (score === null && sources.length >= 2) {
          diagnostics.push({ url: link.url, outcome: 'rejected', detail: 'The discovery title did not match the topic closely enough.' });
        } else await visit(link.url, 0);
      }
    }
    if (!sources.length) notes.push('No relevant, readable article excerpts were retrieved. Open Retrieval diagnostics to see why each attempted source was excluded.');
    const unique = distinctSources(sources);
    const rankedUrls = claimSearch ? new Set(rankClaimSources(input.query, unique).map(({ url }) => url)) : null;
    const evidence = rankedUrls ? unique.filter(({ url }) => rankedUrls.has(url)) :
      reportEvidence({ query: input.query || 'Public links', sources: unique });
    const claims = evidence.flatMap((source) => {
      const text = evidenceText(source.excerpt).split(/(?<=[.!?])\s+/).find((sentence) => sentence.length >= 25);
      return text ? [{ text: text.slice(0, 400), sourceUrl: source.url, status: claimStatus(text, source.kind) }] : [];
    });
    notes.push('Claims are publisher excerpts and may need corroboration. Only claims you explicitly check are labeled user-verified.');
    const report: ResearchReport = { id: randomUUID(), query: input.query || 'Public links', created: this.now(), notes, sources: unique, claims, pipeline: claimSearch ? 3 : 2, diagnostics };
    this.data.addReport(input.projectId, conversation, report);
    this.data.cache('report-input:' + report.id, [input.category ?? '', ...input.urls], report.created);
    return report;
  }

  saveTopic(id: string) {
    const topic = this.data.topics().items.find((item) => item.id === id);
    if (!topic) throw new Error('This topic is no longer in the current feed. Refresh and choose a topic.');
    const project = this.db.create({ title: topic.title.slice(0, 120), category: topic.category, notes: '' });
    const report: ResearchReport = { id: randomUUID(), query: topic.title, created: this.now(),
      notes: ['Source links and excerpts from the selected news topic.'], sources: topic.sources, claims: [] };
    this.data.addReport(project.id, null, report);
    return project;
  }

  private async page(url: string, claimQuery?: string): Promise<ParsedDocument & { finalUrl: string }> {
    const requested = new URL(url);
    const target = requested.hostname === 'gemini.google.com' && /^\/faq\/?$/i.test(requested.pathname)
      ? 'https://support.google.com/gemini/' : url;
    const key = JSON.stringify(['parsed-page-v4', target, claimQuery ?? '']);
    const cached = this.data.cached<ParsedDocument & { finalUrl: string }>(key);
    if (cached && this.now() - cached.created < day) return cached.value;
    const pending = this.pageRequests.get(key);
    if (pending) return pending;
    const request = this.web.get(target).then((document) => ({ ...readDocument(document, claimQuery), finalUrl: document.url })).then((source) => {
      this.data.cache(key, source, this.now());
      return source;
    }).finally(() => this.pageRequests.delete(key));
    this.pageRequests.set(key, request);
    return request;
  }
}
