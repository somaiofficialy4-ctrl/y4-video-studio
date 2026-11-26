import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AiService } from '../src/main/ai-service.ts';
import { StudioDatabase } from '../src/main/database.ts';
import { projectStatusLanguage, type ProductionSnapshot } from '../src/main/director/status.ts';
import { explicitSavedReference, localIntent } from '../src/main/research/lookup.ts';

const requests = [
  ['Dib u eeg xogta hadda ku kaydsan project-kan. Ii sheeg qoraalka jira, muddada codka, tirada scenes-ka, muuqaalada la ansixiyey iyo waxa ka dhiman. Waxba ha beddelin.', 'so'],
  ['Maxaa ka dhiman mashruucan si loo daabaco? Ii sheeg xaaladdiisa.', 'so'],
  ['Fiiri muuqaalada la ansixiyey iyo qoraalka hadda jira.', 'so'],
  ['Immisa ilbiriqsi ayuu codka la ansixiyey yahay?', 'so'],
  ['Ii sheeg timeline revision-ka iyo production blockers-ka ee project-kan.', 'so'],
  ['Summarize project readiness and list the saved storyboard.', 'en'],
  ['How long is the narration?', 'en'],
  ['Which storyboard footage is missing? Do not change the project.', 'en'],
  ['Show the current draft script and approved footage.', 'en'],
  ['Xogta mashruuca ii soo koob.', 'so'],
  ['Dib u eeg mashruuca. Answer in English.', 'en'],
] as const;

const snapshot: ProductionSnapshot = {
  script: { revision: 2, savedStatus: 'approved', approvedForProduction: true, imported: true, language: 'Somali',
    approvedHeadline: 'Cinwaanka', approvedNarrationExcerpts: undefined },
  narration: { accepted: { seconds: 38.6, provider: 'gemini', voice: 'Charon' }, acceptedForCurrentStoryboardSeconds: 38.6, savedTakes: 1 },
  storyboard: { sceneCount: 4, scenes: [] }, footage: { saved: 2, approved: 2, availableForStoryboard: 2 },
  timeline: { revision: 8, epoch: 8, sceneCount: 4, canUndo: true, canRedo: false, storyboardChanged: false, overrides: [] },
  design: { revision: 3, approval: 'draft', template: 'Fixture', typography: undefined, originalLogoAvailable: true, draftPreview: false },
  approvals: { directorPlan: 'active', reviewedOrientations: [], finalCurrent: false },
  productionBlockers: ['Approved narration is 38.60 s. For a 60-second export, approve a 58–60 second take.'],
};

test('Somali, English and mixed status questions use only the linked read-only snapshot and never call Gemini', (t) => {
  const db = new StudioDatabase(':memory:');
  const aim = db.create({ title: 'Content Import fixture', category: 'AI', notes: '' });
  db.create({ title: 'Unrelated fixture', category: 'AI', notes: '' });
  const ai = new AiService(db, { exists: () => false, secure: () => false, read: () => '' }, {
    models: async () => { throw new Error('Unexpected models request'); },
    stream: () => { throw new Error('Unexpected Gemini request'); },
  });
  t.after(() => { ai.close(); db.close(); });
  const scopes: string[] = [];
  ai.setProductionSnapshot((project) => { scopes.push(project); return snapshot; });
  const chat = ai.data.create(aim.id, 'Project status');
  for (const [prompt, language] of requests) {
    assert.equal(projectStatusLanguage(prompt), language, prompt);
    ai.send(chat.id, prompt);
    const reply = ai.snapshot(chat.id).messages.at(-1)!;
    assert.equal(reply.action, undefined);
    assert.match(reply.text, language === 'so' ? /Mashruuca:.*Content Import fixture/ : /Project:.*Content Import fixture/);
    assert.match(reply.text, /38\.60/);
    assert.match(reply.text, /Storyboard: 4/);
    assert.match(reply.text, language === 'so' ? /Timeline: nooca 8/ : /Timeline: revision 8/);
    assert.match(reply.text, /58–60/);
    assert.doesNotMatch(reply.text, /Research ID|Unrelated fixture/);
  }
  assert.deepEqual(scopes, requests.map(() => aim.id));
  assert.deepEqual(db.open(aim.id), aim);
  assert.equal(db.db.prepare('SELECT count(*) AS count FROM research_reports').get()?.count, 0);
  const unlinked = ai.data.create(null, 'No project');
  ai.send(unlinked.id, 'Ii sheeg xaaladda mashruuca.');
  assert.match(ai.snapshot(unlinked.id).messages.at(-1)!.text, /Ku xidh/);
  assert.equal(scopes.length, requests.length);
});

test('saved project data is not a research reference and actual research or production requests keep their routes', () => {
  assert.equal(localIntent(requests[0][0]), null);
  assert.equal(explicitSavedReference(requests[0][0]), false);
  assert.equal(localIntent('Qoraal ii samee adigoo isticmaalaya baaritaankii hore.'), 'script');
  assert.equal(localIntent('I tus baaritaankii Google Gemini ee kaydsanaa.'), 'view');
  assert.equal(localIntent('Show the saved research report.'), 'view');
  assert.equal(localIntent('Show the saved research for my draft script.'), 'view');
  for (const prompt of ['Qor qoraal cusub oo ku saabsan Linux.', 'Ii raadi muuqaallo cusub mashruucan.',
    'Generate a voiceover for this project.', 'Check the project and change the narration.',
    'Research the current Gemini storage limits.', 'Find sources for the project.', 'What project should I start?']) {
    assert.equal(projectStatusLanguage(prompt), null, prompt);
  }
});
