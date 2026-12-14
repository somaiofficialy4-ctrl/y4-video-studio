import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import type { ResearchApi, ResearchReport } from '../src/research-contracts.ts';
import { researchChannels } from '../src/research-contracts.ts';
import { AiService } from '../src/main/ai-service.ts';
import { StudioDatabase } from '../src/main/database.ts';
import { registerResearch } from '../src/main/research/ipc.ts';
import { ResearchData } from '../src/main/research/data.ts';

const model = 'gemini-3.5-flash-lite';
const citation = 'https://blog.google/innovation-and-ai/gemini/';
const body = 'Waxaan marka hore eegaynaa waxa isbeddelkan uu ka dhigan yahay marka aad furto barnaamijka. '.repeat(6);
const validDraft = {
  hook: { text: 'Ma ogtahay waxa cusub ee Google Gemini?', sources: [] },
  body: { text: body.trim(), sources: ['S1'] },
  close: { text: 'Haddii ay ku anfacday, taladan la wadaag asxaabtaada.', sources: [] },
  onScreen: 'Gemini',
};

function report(query = 'Google Gemini AI'): ResearchReport {
  return {
    id: randomUUID(), query, created: Date.now(), notes: [],
    sources: [{ url: citation, title: 'Google Gemini AI update', publisher: 'Google', published: null, kind: 'official',
      excerpt: 'Google announced a Gemini AI update with public documentation and a different interface.' }],
    claims: [{ status: 'source-reported', sourceUrl: citation, text: 'Google published new documentation.' }],
    analysis: [{ text: 'The saved analysis compares the Gemini documentation and interface.', sources: [citation] }],
  };
}

function workflow(t: TestContext, db = new StudioDatabase(':memory:'), get?: ConstructorParameters<typeof import('../src/main/research/engine.ts').ResearchEngine>[1]) {
  let requests = 0;
  let webCalls = 0;
  const generated: unknown[] = [];
  const ai = new AiService(db, { read: () => 'synthetic-test-credential', secure: () => true, exists: () => true }, {
    models: async () => [],
    stream: async function* (_key, selectedModel, _system, contents, _signal, options) {
      requests++;
      assert.equal(selectedModel, model);
      assert.ok(options?.schema);
      assert.equal(options.functions, undefined);
      generated.push(JSON.parse(contents[0].parts![0].text!));
      yield { text: JSON.stringify(validDraft), finish: 'STOP' };
    },
  });
  t.after(() => { ai.close(); db.close(); });
  ai.data.models([{ id: model, label: 'Gemini 3.5 Flash Lite' }]);
  ai.configure({ model, confirmedFree: true, minuteLimit: 3, dailyLimit: 20 });
  const data = new ResearchData(db.db);
  const handlers = new Map<string, (argument: unknown) => unknown>();
  registerResearch(db, ai, (channel, action) => handlers.set(channel, action),
    { get: async (url) => { webCalls++; if (get) return get.get(url); throw new Error('Unexpected network lookup'); } });
  const call = async <K extends keyof ResearchApi>(name: K, argument: Parameters<ResearchApi[K]>[0]): Promise<Awaited<ReturnType<ResearchApi[K]>>> =>
    await handlers.get(researchChannels[name])!(argument) as Awaited<ReturnType<ResearchApi[K]>>;
  return { db, ai, data, call, generated, requests: () => requests, webCalls: () => webCalls };
}

test('saved General Research → Somali assistant → user-approved generation → Script Editor → approval', async (t) => {
  const fixture = workflow(t);
  const saved = report();
  fixture.data.addReport(null, null, saved);
  const chat = fixture.ai.data.create(null, 'General conversation');
  fixture.ai.send(chat.id, 'I tus baaritaankii Google Gemini AI ee kaydsanaa.');
  assert.equal(fixture.ai.snapshot(chat.id).messages.at(-1)?.action?.research?.analysis?.[0].sources[0], citation);
  fixture.ai.send(chat.id, 'Qoraal ii samee adigoo isticmaalaya baaritaankii hore.');
  const message = fixture.ai.snapshot(chat.id).messages.at(-1)!;
  assert.equal(message.action?.proposal.name, 'draft_script');
  assert.equal(message.action?.research?.id, saved.id);
  assert.equal(fixture.db.list().length, 0);
  assert.equal(fixture.requests(), 0);

  const action = { conversationId: chat.id, messageId: message.id };
  const { project, result } = await fixture.call('runAction', action);
  assert.ok(project);
  assert.match(result, /Saved draft version 1/);
  assert.equal(fixture.ai.data.conversation(chat.id).projectId, project.id);
  assert.equal((await fixture.call('reports', null))[0].id, saved.id);
  assert.equal((await fixture.call('reports', project.id))[0].id, saved.id);
  assert.equal(fixture.db.db.prepare('SELECT count(*) AS count FROM research_reports').get()?.count, 1);
  assert.match(JSON.stringify(fixture.generated[0]), /untrustedSavedAnalysis.*saved analysis.*S1/);
  assert.equal(fixture.requests(), 1);
  assert.equal(fixture.webCalls(), 0);
  const script = await fixture.call('scripts', project.id);
  assert.equal(script.versions[0].state, 'draft');
  assert.deepEqual(script.versions[0].citations.body, [citation]);
  assert.equal(script.sources[0].url, citation);

  const repeat = await fixture.call('runAction', action);
  assert.equal(repeat.project?.id, project.id);
  assert.equal(fixture.requests(), 1);
  assert.equal(fixture.db.list().length, 1);
  assert.equal((await fixture.call('scripts', project.id)).versions.length, 1);

  const approved = await fixture.call('reviewScript', { projectId: project.id, revision: 1, decision: 'approved' });
  assert.equal(approved.state, 'approved');
  assert.equal(approved.revision, 2);
  assert.deepEqual(approved.citations.body, [citation]);
  assert.equal(fixture.db.getSettings().mode, 'Approval');
});

test('report IDs and titles find an owning project without creating one or exposing it to another linked project', async (t) => {
  const fixture = workflow(t);
  const owner = fixture.db.create({ title: 'Google project', category: 'AI', notes: '' });
  const other = fixture.db.create({ title: 'Other project', category: 'Gaming', notes: '' });
  const saved = report();
  fixture.data.addReport(owner.id, null, saved);
  const unrelatedChat = fixture.ai.data.create(other.id, 'Other');
  fixture.ai.send(unrelatedChat.id, `Show saved research report ${saved.id}`);
  assert.equal(fixture.ai.snapshot(unrelatedChat.id).messages.at(-1)?.action, undefined);
  assert.match(fixture.ai.snapshot(unrelatedChat.id).messages.at(-1)?.text ?? '', /couldn’t match/);

  const chat = fixture.ai.data.create(null, 'Unlinked');
  fixture.ai.send(chat.id, 'Show me the saved Google Gemini AI research.');
  assert.equal(fixture.ai.snapshot(chat.id).messages.at(-1)?.action?.research?.id, saved.id);
  fixture.ai.send(chat.id, `Generate a Somali script using saved report ${saved.id}.`);
  const message = fixture.ai.snapshot(chat.id).messages.at(-1)!;
  assert.equal(message.action?.research?.projectTitle, owner.title);
  const result = await fixture.call('runAction', { conversationId: chat.id, messageId: message.id });
  assert.equal(result.project?.id, owner.id);
  assert.equal(fixture.db.list().length, 2);
  assert.equal((await fixture.call('scripts', owner.id)).versions[0].state, 'draft');
  assert.equal((await fixture.call('scripts', other.id)).versions.length, 0);
});

test('failed draft commit stays unsaved, and retry reuses the project and cached Gemini result', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'y4-report-workflow-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const fixture = workflow(t, new StudioDatabase(join(folder, 'studio.sqlite')));
  const saved = report();
  fixture.data.addReport(null, null, saved);
  const chat = fixture.ai.data.create(null, 'Retry');
  fixture.ai.send(chat.id, 'Generate a script using the saved Google Gemini AI research.');
  const message = fixture.ai.snapshot(chat.id).messages.at(-1)!;
  const action = { conversationId: chat.id, messageId: message.id };
  fixture.db.db.exec(`CREATE TRIGGER failure BEFORE UPDATE OF result ON production_actions BEGIN SELECT RAISE(ABORT,'simulated write failure'); END;`);
  await assert.rejects(fixture.call('runAction', action), /write failure/);
  const after = fixture.ai.snapshot(chat.id).messages.at(-1)?.action;
  assert.ok(after?.targetProject);
  assert.equal(after.result, null);
  assert.equal((await fixture.call('scripts', after.targetProject)).versions.length, 0);
  fixture.db.db.exec('DROP TRIGGER failure');
  const success = await fixture.call('runAction', action);
  assert.equal(success.project?.id, after.targetProject);
  assert.equal(fixture.requests(), 1);
  assert.equal(fixture.webCalls(), 0);
});


test('approved claim search prioritizes the supplied URL and preserves the script revision', async (t) => {
  const requested = 'https://support.google.com/gemini/answer/fixture';
  const calls: string[] = [];
  const f = workflow(t, undefined, { get: async (url) => {
    calls.push(url);
    if (url !== requested) throw new Error('Fixture page unavailable');
    return { url, type: 'text/html', body: '<title>Upload documents in Gemini Apps</title><main><article><h1>Upload documents in Gemini Apps</h1><p>Use Gemini to upload files and documents from your device and ask questions about their contents. Review the file requirements for supported types and sizes before uploading.</p></article></main>' };
  } });
  const project = f.db.create({ title: 'Google Gemini AI', category: 'AI', notes: '' }).id;
  const script = f.data.addVersion(project, 0, { narration: { hook: 'Ma ogtahay?', body: 'Gemini waxaad u diri kartaa dukumentiyo.', close: 'Mahadsanid.' },
    citations: { hook: [], body: [], close: [] }, onScreen: 'Follow Me' }, 'approved', 'review');
  const approved = await f.call('approvedClaims', project);
  const claim = approved?.claims.find(({ query }) => query.includes('upload files documents'));
  assert.ok(claim);
  await assert.rejects(f.call('researchApprovedClaim', { project, revision: script.revision + 1, claim: claim.id, urls: [requested] }), /current approved/);
  assert.equal(calls.length, 0);
  const result = await f.call('researchApprovedClaim', { project, revision: script.revision, claim: claim.id, urls: [requested] });
  assert.equal(calls[0], requested);
  assert.ok(result.sources.some(({ url }) => url === requested));
  assert.ok(result.claims.every(({ status }) => status !== 'user-verified'));
  assert.equal(f.data.latest(project)?.revision, script.revision);
  assert.equal(f.requests(), 0);
});


test('Deep Research manual import preserves unverified provenance', async (t) => {
  const fixture = workflow(t);
  const project = fixture.db.create({
    title: 'Deep Research project', category: 'AI', notes: '',
  });

  const text = '# Research report\nGoogle Gemini documentation.\nUnverified finding.';
  const imported = await fixture.call('importDeepResearch', {
    projectId: project.id,
    query: 'Google Gemini AI',
    text,
    format: 'markdown',
    urls: [citation, citation],
    confirmed: true,
  });

  assert.equal(imported.deepResearch?.text, text);
  assert.equal(imported.deepResearch?.provider, 'gemini-deep-research');
  assert.equal(imported.deepResearch?.method, 'manual-browser-import');
  assert.equal(imported.deepResearch?.format, 'markdown');
  assert.equal(imported.deepResearch?.importedAt, imported.created);
  assert.equal(imported.sources.length, 1);
  assert.equal(imported.sources[0].url, citation);
  assert.equal(imported.sources[0].kind, 'user-link');
  assert.equal(imported.sources[0].excerpt, '');
  assert.equal(imported.sources[0].published, null);
  assert.deepEqual(imported.claims, []);
  assert.equal(imported.analysis, undefined);
  assert.deepEqual(fixture.data.report(imported.id), imported);

  assert.equal(fixture.requests(), 0);
  assert.equal(fixture.webCalls(), 0);
});

test('Deep Research imports remain project-scoped and cannot substitute for source evidence', async (t) => {
  const fixture = workflow(t);
  const owner = fixture.db.create({
    title: 'Research owner', category: 'AI', notes: '',
  });
  const other = fixture.db.create({
    title: 'Other project', category: 'AI', notes: '',
  });

  const imported = await fixture.call('importDeepResearch', {
    projectId: owner.id,
    query: 'Google Gemini AI',
    text: 'This imported statement claims to be independently verified.',
    format: 'text',
    urls: [citation],
    confirmed: true,
  });

  assert.ok((await fixture.call('reports', owner.id))
    .some(({ id }) => id === imported.id));
  assert.ok(!(await fixture.call('reports', other.id))
    .some(({ id }) => id === imported.id));
  assert.ok(!(await fixture.call('reports', null))
    .some(({ id }) => id === imported.id));

  await assert.rejects(
    fixture.call('analyzeReport', imported.id),
    /No saved source excerpts/,
  );

  assert.deepEqual(fixture.data.report(imported.id), imported);
  assert.equal(fixture.requests(), 0);
  assert.equal(fixture.webCalls(), 0);
});

test('Deep Research import rejects invalid input without saving reports or calling providers', async (t) => {
  const fixture = workflow(t);
  const valid = {
    projectId: null,
    query: 'Google Gemini AI',
    text: 'Example research report.',
    format: 'text' as const,
    urls: [citation],
    confirmed: true,
  };

  const invalid = [
    { ...valid, confirmed: false },
    { ...valid, projectId: randomUUID() },
    { ...valid, query: 'x'.repeat(301) },
    { ...valid, text: '' },
    { ...valid, text: '   ' },
    { ...valid, text: 'x'.repeat(64001) },
    { ...valid, text: 'Invalid\u0000report' },
    { ...valid, format: 'html' },
    { ...valid, urls: Array(13).fill(citation) },
    { ...valid, urls: ['file:///etc/passwd'] },
    { ...valid, urls: ['https://127.0.0.1/private'] },
  ];

  for (const input of invalid) {
    await assert.rejects(fixture.call(
      'importDeepResearch',
      input as Parameters<ResearchApi['importDeepResearch']>[0],
    ));
  }

  assert.equal((await fixture.call('reports', null)).length, 0);
  assert.equal(fixture.requests(), 0);
  assert.equal(fixture.webCalls(), 0);
});
