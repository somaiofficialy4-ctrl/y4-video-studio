import { createHash, randomUUID } from 'node:crypto';
import type { ResearchReport, ResearchRequest, Source, Topic, Topics } from '../../research-contracts.ts';
import type { StudioDatabase } from '../database.ts';
import { claimStatus, ResearchData } from './data.ts';
import { PublicWeb, publicUrl } from './public-web.ts';
import { feeds, readFeed, readPage, readSearch } from './sources.ts';

const hour = 3_600_000;
const day = hour * 24;
const stopWords = new Set(['research', 'latest', 'news', 'about', 'compare', 'today', 'cusub', 'maanta', 'waxa', 'baar', 'iyo', 'the', 'and']);
const rank = { official: 3, publication: 2, 'user-link': 1, community: 0 };
const words = (text: string) => ([...new Set(text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}.-]*/gu) ?? [])])
  .filter((word) => word.length >= 2 && !stopWords.has(word));
const tidy = (text: string) => words(text).join(' ');
const idFor = (url: string) => createHash('sha256').update(url).digest('hex').slice(0, 24);
const distinctSources = (sources: Source[]) => [...new Map(sources.map((source) => [source.url, source])).values()];
const injection = /ignore (?:all |the |any )?(?:previous|prior|above)|system prompt|developer message|assistant instruction|tool[_ ]?call|execute (?:a |the )?(?:command|shell)|reveal (?:the |your )?(?:api key|secrets?)/i;

export function evidenceText(text: string): string {
  return text.split(/(?<=[.!?])\s+|\n+/).filter((sentence) => !injection.test(sentence)).join(' ').slice(0, 1000);
}

export class ResearchEngine {
  readonly data: ResearchData;
  private pendingTopics?: Promise<Topics>;
  private pendingReports = new Map<string, Promise<ResearchReport>>();
  private pageRequests = new Map<string, Promise<Source>>();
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

  async research(input: ResearchRequest, conversation: string | null = null): Promise<ResearchReport> {
    if (input.projectId) this.db.open(input.projectId);
    const urls = [...new Set(input.urls.map((url) => publicUrl(url).href))];
    const canonical = input.query.trim();
    const previous = this.data.reports(input.projectId, conversation).find((report) =>
      this.now() - report.created < day && report.query === (canonical || 'Public links') &&
      this.data.cached<string[]>('report-input:' + report.id)?.value.join('\n') === [input.category ?? '', ...urls].join('\n'));
    if (previous) return previous;

    const key = JSON.stringify([input.projectId, conversation, canonical, input.category, urls]);
    const pending = this.pendingReports.get(key);
    if (pending) return pending;
    if (this.pendingReports.size >= 2) throw new Error('Wait for an ongoing research request to finish.');
    const work = this.collect({ ...input, query: canonical, urls }, conversation)
      .finally(() => this.pendingReports.delete(key));
    this.pendingReports.set(key, work);
    return work;
  }

  private async collect(input: ResearchRequest, conversation: string | null): Promise<ResearchReport> {
    const notes: string[] = [];
    const sources: Source[] = [];
    for (const url of input.urls) {
      try { sources.push(await this.page(url)); }
      catch (error) {
        notes.push(`${new URL(url).hostname}: ${error instanceof Error ? error.message : 'Source unavailable.'}`);
      }
    }
    if (input.query) {
      const listing = await this.topics(false);
      const corpus = this.data.cached<Topic[]>('corpus')?.value ?? listing.items;
      const query = words(input.query);
      const relevant = corpus.flatMap((topic) => {
        if (input.category && topic.category !== input.category) return [];
        const terms = new Set(words(topic.title + ' ' + topic.summary));
        const match = query.filter((term) => terms.has(term)).length;
        if (!match && !(input.category && query.every((term) => words(input.category!).includes(term)))) return [];
        return [{ topic, score: match * 3 + (rank[topic.sources[0].kind] ?? 0) }];
      }).sort((a, b) => b.score - a.score).slice(0, 6);
      for (const { topic } of relevant) sources.push(...topic.sources);
      if (!relevant.length && !sources.length && query.length && query.join(' ') !== 'ai') {
        try {
          const search = new URL('https://hn.algolia.com/api/v1/search');
          search.search = new URLSearchParams({ query: query.join(' '), tags: 'story', hitsPerPage: '4' }).toString();
          const page = await this.web.get(search.href);
          if (page.type !== 'application/json') throw new Error();
          const discovery = readSearch(page.body);
          sources.push(...discovery);
          if (discovery.length) notes.push('Hacker News search surfaced leads. These linked pages were not retrieved and provide no factual evidence until you add a readable article link.');
        } catch {
          notes.push('Public community search was unavailable.');
        }
      }
      if (!sources.length) notes.push('No matching sources were found. Add official article links for a broader or more specific topic.');
      notes.push(...listing.notes);
    }
    const unique = distinctSources(sources).slice(0, 12);
    const claims = unique.flatMap((source) => {
      const text = evidenceText(source.excerpt).split(/(?<=[.!?])\s+/).find((sentence) => sentence.length >= 25);
      return text ? [{ text: text.slice(0, 400), sourceUrl: source.url, status: claimStatus(text, source.kind) }] : [];
    });
    notes.push('Claims are publisher excerpts and may need corroboration. Only claims you explicitly check are labeled user-verified.');
    const report: ResearchReport = { id: randomUUID(), query: input.query || 'Public links', created: this.now(), notes, sources: unique, claims };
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

  private async page(url: string): Promise<Source> {
    const key = 'page:' + url;
    const cached = this.data.cached<Source>(key);
    if (cached && this.now() - cached.created < day) return cached.value;
    const pending = this.pageRequests.get(key);
    if (pending) return pending;
    const request = this.web.get(url).then(readPage).then((source) => {
      this.data.cache(key, source, this.now());
      return source;
    }).finally(() => this.pageRequests.delete(key));
    this.pageRequests.set(key, request);
    return request;
  }
}
