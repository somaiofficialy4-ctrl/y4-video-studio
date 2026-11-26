import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AiService } from '../src/main/ai-service.ts';
import { StudioDatabase } from '../src/main/database.ts';
import { productionContext } from '../src/main/director/context.ts';
import { ResearchData } from '../src/main/research/data.ts';

test('a scoped chat sends current saved production facts and excludes unrelated research and projects', async (t) => {
  const db = new StudioDatabase(':memory:');
  const project = db.create({ title: 'Imported fixture', category: 'AI', notes: '' }).id;
  const other = db.create({ title: 'Separate private project', category: 'AI', notes: '' }).id;
  const research = new ResearchData(db.db);
  research.addVersion(project, 0, { narration: { hook: 'Ma ogtahay?', body: 'Gemini', close: 'Follow Me' },
    onScreen: 'Follow Me', citations: { hook: [], body: [], close: [] },
    imported: { id: 'fixture', language: 'Somali' } }, 'approved', 'import');
  for (const [scope, id, query] of [[project, 'a', 'Scoped evidence'], [other, 'b', 'Other project evidence'],
    [null, 'c', 'Unrelated general evidence']] as const) {
    research.addReport(scope, null, { id, query, created: 1, notes: [], sources: [], claims: [] });
  }
  let queried = 0;
  const checkScope = (id: string) => { assert.equal(id, project); queried++; };
  const services = {
    voice: { state: (id: string) => { checkScope(id); return { versions: [{ status: 'approved', duration: 38.6,
      scriptRevision: 1, voice: 'Charon', provider: 'gemini', outdated: false }] }; } },
    media: { state: (id: string) => { checkScope(id); return { voiceDuration: 38.6, assignable: ['clip'], assets: [{ status: 'approved' }],
      scenes: Array.from({ length: 4 }, (_, index) => ({ index, covered: 10, clips: [{}] })) }; } },
    timeline: { state: (id: string) => { checkScope(id); return { version: 8, epoch: 9, issues: [],
      content: { scenes: [{ index: 1, typography: { design: 'automatic' } }] } }; } },
    design: { state: (id: string) => { checkScope(id); return { revision: 6, approval: 'outdated', settings: { template: 'demo' },
      manifest: { title: 'Gemini', logo: 'asset' }, issues: [] }; } },
    director: { state: (id: string) => { checkScope(id); return null; } },
  } as unknown as Parameters<typeof productionContext>[1];
  let capture!: (system: string) => void;
  const sent = new Promise<string>((resolve) => { capture = resolve; });
  const ai = new AiService(db, { read: () => 'test-key', secure: () => true, exists: () => true }, {
    models: async () => [], stream: async function* (_key, _model, system) { capture(system); yield { text: 'Fixture reply' }; },
  });
  t.after(() => { ai.close(); db.close(); });
  ai.data.models([{ id: 'fixture', label: 'Fixture' }]);
  ai.configure({ model: 'fixture', confirmedFree: true, minuteLimit: 5, dailyLimit: 10 });
  ai.setProductionSnapshot((id) => productionContext(db, services, id));
  const conversation = ai.data.create(project, 'Fixture');
  ai.send(conversation.id, 'Suggest a visual motif for the opening.');
  const system = await sent;
  assert.equal(queried, 5);
  for (const expected of ['"seconds":38.6', '"sceneCount":4', '"revision":8',
    '"typography":"automatic"', '"approved":1', '38.60 s', '"language":"Somali"', 'Scoped evidence']) {
    assert.ok(system.includes(expected), expected);
  }
  for (const forbidden of ['Separate private project', 'Other project evidence', 'Unrelated general evidence', 'test-key']) assert.ok(!system.includes(forbidden));
});
