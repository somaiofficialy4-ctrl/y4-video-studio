import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { StudioDatabase } from '../src/main/database.ts';
import { ResearchEngine } from '../src/main/research/engine.ts';
import { readDocument } from '../src/main/research/sources.ts';
import { analysisSources } from '../src/research-relevance.ts';

const url = 'https://blog.google/technology/ai/';
const category = 'https://blog.google/innovation-and-ai/technology/ai/';
const article = 'https://blog.google/innovation-and-ai/technology/ai/gemini-research/';
const feed = category + 'rss/';
const prose = 'Google announced Gemini research tools for working with longer documents and comparing information across sources.';
const story = '<meta property="og:type" content="article"><title>Google Gemini research tools</title>' +
  '<article><p>' + prose + '</p></article>';

test('redirected category pages use the category feed to retrieve relevant article bodies', async (t) => {
  const db = new StudioDatabase(':memory:');
  t.after(() => db.close());
  const requested: string[] = [];
  const engine = new ResearchEngine(db, { get: async (value) => {
    requested.push(value);
    if (value === url) return { url: category, type: 'text/html', body: '<title>Google AI</title><main><p>Explore AI news.</p></main>' };
    if (value === feed) return { url: feed, type: 'application/xml', body:
      `<rss><channel><item><title>Gemini research updates</title><link>${article}</link><description>Discovery summary</description></item></channel></rss>` };
    if (value === article) return { url: article, type: 'text/html', body: story };
    return { url: value, type: 'application/json', body: '{}' };
  } });
  const report = await engine.research({ query: 'Google Gemini AI', urls: [url], category: null, projectId: null });
  assert.deepEqual(requested.slice(0, 3), [url, feed, article]);
  assert.deepEqual(analysisSources(report).map(({ url, excerpt }) => ({ url, excerpt })), [{ url: article, excerpt: prose }]);
  assert.ok(report.diagnostics?.some((item) => item.url === url && item.finalUrl === category && item.outcome === 'discovered'));
  assert.ok(report.diagnostics?.some((item) => item.url === article && item.outcome === 'used'));
  assert.ok(!report.sources.some((item) => item.url === category || item.url === feed));
});

test('topic-only Somali queries discover and hydrate public articles without consulting RSS', async (t) => {
  const db = new StudioDatabase(':memory:');
  t.after(() => db.close());
  const engine = new ResearchEngine(db, { get: async (value) => {
    if (value.startsWith('https://api.gdeltproject.org/')) {
      assert.match(new URL(value).searchParams.get('query') ?? '', /phoenix/);
      return { url: value, type: 'application/json', body: JSON.stringify({ articles: [
        { url: 'https://public.example.org/article', title: 'Phoenix privacy update' },
        { url: 'https://public.example.org/denied', title: 'Phoenix privacy details' },
        { url: 'https://127.0.0.1/', title: 'Phoenix privacy' },
      ] }) };
    }
    if (value.endsWith('/article')) return { url: value, type: 'text/html', body:
      '<title>Phoenix privacy features</title><article><p>The Phoenix update introduces new privacy settings that let readers review which apps can access their data.</p></article>' };
    if (value.endsWith('/denied')) throw new Error('The website restricts access to this page (HTTP 403).');
    return { url: value, type: 'application/json', body: '{}' };
  } });
  const report = await engine.research({ query: 'Maanta maxaa ku cusub Phoenix privacy?', urls: [], category: null, projectId: null });
  assert.equal(analysisSources(report).length, 1);
  assert.equal(report.claims.length, 1);
  assert.doesNotMatch(JSON.stringify(report.diagnostics), /127\.0\.0\.1/);
  assert.ok(report.diagnostics?.some((item) => item.url.endsWith('/denied') && /HTTP 403/.test(item.detail)));
});

test('article extraction trusts structured article body over metadata-only content and never uses an index as evidence', () => {
  const structured = readDocument({ url: article, type: 'text/html', body:
    '<script type="application/ld+json">' + JSON.stringify({ '@type': 'NewsArticle', headline: 'Gemini research',
      datePublished: '2026-01-01', articleBody: prose }) + '</script><p>Subscribe</p>' });
  assert.equal(structured.source?.excerpt, prose);
  assert.equal(structured.source?.published, '2026-01-01T00:00:00.000Z');
  const index = readDocument({ url: category, type: 'text/html', body:
    '<meta name="description" content="' + prose + '"><main><a href="' + article + '"><h2>Google Gemini research tools</h2></a></main>' });
  assert.equal(index.source, undefined);
  assert.ok(index.links.some(({ url }) => url === article));
  const metadataOnly = readDocument({ url: article, type: 'text/html', body: '<meta name="description" content="' + prose + '">' });
  assert.equal(metadataOnly.source, undefined);
  const restricted = readDocument({ url: article, type: 'text/html', body:
    '<script type="application/ld+json">' + JSON.stringify({ '@type': 'NewsArticle', headline: 'Gemini research',
      isAccessibleForFree: false, articleBody: prose }) + '</script>' });
  assert.equal(restricted.source, undefined);
  assert.match(restricted.reason ?? '', /access-restricted/);
});

test('reports with the old pipeline remain saved and no longer suppress fresh retrieval', async (t) => {
  const db = new StudioDatabase(':memory:');
  t.after(() => db.close());
  const engine = new ResearchEngine(db, { get: async (value) => ({ url: value, type: 'text/html', body: story }) });
  const previous = { id: randomUUID(), query: 'Public links', created: Date.now(), sources: [], claims: [], notes: [] };
  engine.data.addReport(null, null, previous);
  engine.data.cache('report-input:' + previous.id, ['', article], previous.created);
  const result = await engine.retry(previous.id);
  assert.notEqual(result.id, previous.id);
  assert.equal(result.sources.length, 1);
  assert.deepEqual(engine.data.report(previous.id), previous);
});
