import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { researchChannels } from '../src/research-contracts.ts';
import type { ResearchReport, Source } from '../src/research-contracts.ts';
import { StudioDatabase } from '../src/main/database.ts';
import { AiService } from '../src/main/ai-service.ts';
import { googleProvider } from '../src/main/gemini.ts';
import type { Chunk, GeminiProvider } from '../src/main/gemini.ts';
import { ResearchData } from '../src/main/research/data.ts';
import { registerResearch } from '../src/main/research/ipc.ts';
import { analysisSources, relevance } from '../src/research-relevance.ts';

const key = 'fixture-only-with-no-account';
const model = 'gemini-3.5-flash-lite';
const good = 'https://publisher.example.org/adobe';
const unrelated = 'https://publisher.example.org/linux';

function app(provider: GeminiProvider) {
  const db = new StudioDatabase(':memory:');
  const ai = new AiService(db, { read: () => key, secure: () => true, exists: () => true }, provider);
  ai.data.models([{ id: model, label: 'Fixture' }]);
  ai.configure({ model, confirmedFree: true, minuteLimit: 5, dailyLimit: 10 });
  return { ai, db, close: () => { ai.close(); db.close(); } };
}

const metrics = { input: 297, output: 12 };
const schema = { type: 'object' };

test('structured generation separates safety, token limits, empty output, JSON syntax, and application validation', async (t) => {
  const cases: [Chunk, RegExp, string][] = [
    [{ text: '', block: 'SAFETY', candidateCount: 0 }, /blocked/, 'CONTENT_BLOCKED'],
    [{ text: '{}', finish: 'RECITATION' }, /blocked/, 'CONTENT_BLOCKED'],
    [{ text: '{"partial":', finish: 'MAX_TOKENS', thoughts: 2000 }, /token limit/, 'OUTPUT_LIMIT'],
    [{ text: '', finish: 'STOP' }, /no readable/, 'EMPTY_RESPONSE'],
    [{ text: '{bad json', finish: 'STOP' }, /malformed JSON/, 'MALFORMED_JSON'],
    [{ text: '{}', finish: 'STOP' }, /application validation/, 'APPLICATION_VALIDATION'],
    [{ text: '{}', finish: key }, /ended generation/, 'UNRECOGNIZED'],
  ];
  for (const [chunk, message, code] of cases) await t.test(code, async (st) => {
    const fixture = app({ models: async () => [], stream: async function* () { yield { metrics, ...chunk }; } });
    st.after(fixture.close);
    await assert.rejects(fixture.ai.structured('Analyze', 'Evidence', schema, () => { throw new Error(key); }, 'analysis'), message);
    const row = fixture.ai.data.usage(Date.now()).history[0];
    assert.equal(row.kind, 'analysis');
    assert.equal(row.status, 'failed');
    assert.equal(row.input, 297);
    assert.equal(row.output, 12);
    assert.match(row.diagnostic ?? '', new RegExp(code));
    assert.equal(JSON.stringify(row).includes(key), false);
  });
});

test('late 503 after token usage is classified separately from quota, network, and SDK decode errors', async (t) => {
  const failures: [Error, string][] = [
    [Object.assign(new Error('upstream ' + key), { status: 503 }), 'UPSTREAM_HTTP · HTTP 503'],
    [Object.assign(new Error('Daily quota exceeded ' + key), { status: 429 }), 'QUOTA · HTTP 429'],
    [new TypeError('fetch failed ' + key), 'NETWORK'],
    [new SyntaxError('invalid response envelope ' + key), 'PROVIDER_RESPONSE'],
  ];
  for (const [error, diagnostic] of failures) await t.test(diagnostic, async (st) => {
    let calls = 0;
    const fixture = app({ models: async () => [], stream: async function* () {
      calls++;
      yield { text: '{"partial":', metrics, candidateCount: 1 };
      throw error;
    } });
    st.after(fixture.close);
    await assert.rejects(fixture.ai.structured('Analyze', 'Evidence', schema, String, 'analysis'));
    const row = fixture.ai.data.usage(Date.now()).history[0];
    assert.match(row.diagnostic ?? '', new RegExp(diagnostic));
    assert.equal(row.output, 12);
    assert.equal(calls, 1);
    assert.equal(JSON.stringify(row).includes(key), false);
  });
});

function source(url: string, title: string, excerpt: string): Source {
  return { url, title, excerpt, publisher: 'Fixture', kind: 'publication', published: null };
}

test('relevance filters unrelated and generic matches without discarding comparison evidence or link-only reports', () => {
  const sources = [
    source(good, 'Adobe adds a new Photoshop editor', 'Adobe announced an updated editor.'),
    source(unrelated, 'Linux software changes', 'The installer was updated.'),
    { ...source('https://news.ycombinator.com/item?id=12', 'ArtCraft discussion', 'Community comments'), kind: 'community' as const },
  ];
  const report: ResearchReport = { id: randomUUID(), query: 'ArtCraft iyo Adobe isbarbardhig', sources, notes: [], claims: [], created: Date.now() };
  assert.deepEqual(analysisSources(report).map(({ url }) => url), [good]);
  assert.deepEqual(analysisSources({ ...report, query: 'Public links' }).map(({ url }) => url), [good, unrelated]);
  assert.equal(relevance('Adobe software update', 'Linux software update', ''), null);
  assert.equal(relevance('Adobe subscription pricing', 'Adobe stock price rises', ''), null);
});

test('saved report uses one official JSON request, ignores thoughts, accepts complete JSON without a finish reason, and retains all links', async (t) => {
  const fixture = app(googleProvider);
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; fixture.close(); });
  const data = new ResearchData(fixture.db.db);
  const report: ResearchReport = {
    id: randomUUID(), query: 'ArtCraft iyo Adobe isbarbardhig', notes: ['Saved note'], claims: [],
    sources: [source(good, 'Adobe editor', 'Adobe announced an update to its editor.'), source(unrelated, 'Linux', 'A Linux release.')],
    created: Date.now(),
  };
  data.addReport(null, null, report);
  data.cache('report-input:' + report.id, [''], report.created);
  const handlers = new Map<string, (input: unknown) => unknown>();
  registerResearch(fixture.db, fixture.ai, (channel, handler) => handlers.set(channel, handler));
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    calls++;
    assert.match(new URL(String(input)).pathname, /:generateContent$/);
    const body = JSON.parse(String(init?.body));
    assert.equal(body.generationConfig.responseJsonSchema.type, 'object');
    assert.equal(body.generationConfig.responseMimeType, 'application/json');
    assert.doesNotMatch(JSON.stringify(body), /Linux/);
    assert.equal(body.tools, undefined);
    return Response.json({ candidates: [{ content: { role: 'model', parts: [
      { text: 'Partial internal reasoning', thought: true },
      { text: '{"findings":[{"text":"Adobe announced an editor update.",' },
      { text: '"citations":[1]}]}' },
    ] } }], usageMetadata: { promptTokenCount: 297, candidatesTokenCount: 12, thoughtsTokenCount: 18 } });
  };
  const analyze = handlers.get(researchChannels.analyzeReport)!;
  const result = await analyze(report.id) as ResearchReport;
  assert.equal(calls, 1);
  assert.deepEqual(result.analysis, [{ text: 'Adobe announced an editor update.', sources: [good] }]);
  assert.deepEqual(result.sources, report.sources);
  assert.deepEqual(data.cached('report-input:' + report.id)?.value, ['']);
  assert.deepEqual(await analyze(report.id), result);
  assert.equal(calls, 1);
  const usage = fixture.ai.data.usage(Date.now()).history[0];
  assert.equal(usage.status, 'success');
  assert.match(usage.diagnostic ?? '', /VALID_JSON.*candidates=1.*thinking tokens=18/);
});

test('official stream can return usage and then a 503 error frame rather than a complete candidate', async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async () => new Response(
    'data: {"candidates":[{"content":{"parts":[{"text":"partial"}]}}],"usageMetadata":{"promptTokenCount":297,"candidatesTokenCount":12}}\n\n' +
    'data: {"error":{"code":503,"status":"UNAVAILABLE","message":"synthetic provider error"}}\n\n',
    { headers: { 'content-type': 'text/event-stream' } },
  );
  const stream = await googleProvider.stream(key, model, 'Test', [{ role: 'user', parts: [{ text: 'Evidence' }] }],
    new AbortController().signal);
  const chunks: Chunk[] = [];
  await assert.rejects(async () => { for await (const chunk of stream) chunks.push(chunk); }, { status: 503 });
  assert.deepEqual(chunks[0]?.metrics, { ...metrics, providerCached: undefined });
});

test('diagnostics migration preserves existing usage and cached research', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'y4-diagnostics-migration-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, 'studio.sqlite');
  const older = new StudioDatabase(path);
  const reports = new ResearchData(older.db);
  const report: ResearchReport = { id: randomUUID(), query: 'Adobe', notes: [], claims: [],
    sources: [source(good, 'Adobe', 'Adobe release notes')], created: Date.now() };
  reports.addReport(null, null, report);
  reports.cache('report-input:' + report.id, ['', good], report.created);
  older.db.exec(`
    ALTER TABLE ai_usage DROP COLUMN diagnostic;
    INSERT INTO ai_usage (started, kind, status, error) VALUES (1, 'chat', 'failed', 'Legacy message');
    PRAGMA user_version=3;
  `);
  older.close();
  const upgraded = new StudioDatabase(path);
  t.after(() => upgraded.close());
  assert.deepEqual(new ResearchData(upgraded.db).report(report.id), report);
  assert.deepEqual(new ResearchData(upgraded.db).cached('report-input:' + report.id)?.value, ['', good]);
  assert.deepEqual({ ...upgraded.db.prepare('SELECT error, diagnostic FROM ai_usage').get() },
    { error: 'Legacy message', diagnostic: null });
});
