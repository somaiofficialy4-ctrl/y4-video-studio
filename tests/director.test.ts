import type { VoiceService } from '../src/main/voice/service.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { StudioDatabase } from '../src/main/database.ts';
import { ResearchData } from '../src/main/research/data.ts';
import { DirectorService } from '../src/main/director/service.ts';
import { proposeLooks } from '../src/main/director/looks.ts';
import { defaultDesign, type DesignState, type Format } from '../src/design/contracts.ts';
import type { DesignService } from '../src/main/design/service.ts';
import type { MediaService } from '../src/main/media/service.ts';
import type { TimelineService } from '../src/main/timeline/service.ts';
import type { TimelineState } from '../src/timeline/contracts.ts';
import type { MediaState } from '../src/media-contracts.ts';

function fixture() {
  const db = new StudioDatabase(':memory:');
  const project = db.create({ title: 'AI news', category: 'AI', notes: '' }).id;
  const research = new ResearchData(db.db);
  const media = { scenes: [], voice: 'accepted', voiceDuration: 58 } as unknown as MediaState;
  const timeline = { content: null, epoch: 0, issues: [], previewScenes: [] } as unknown as TimelineState;
  const design = { approval: 'approved', revision: 1, preview: { frames: 1830 }, settings: defaultDesign, issues: [],
    recommendation: 'news', reason: '', manifest: { title: 'Go’aamada AI', scenes: [] } } as unknown as DesignState;
  const renders = new Set<Format>();
  let runs = 0;
  let imports = 0;
  let fingerprint = 'inputs-1';
  const reopen = (voice?: VoiceService) => new DirectorService(db, {
    state: () => design, gallery: () => ({ favorites: [], recent: [] }), productionReviewInputs: () => ({ fingerprint }),
    hasReviewRender: (_project: string, format: Format) => renders.has(format),
    reviewFindings: () => [{ check: 'black', from: 3, to: 4, detail: 'Inspect interval' }],
  } as unknown as DesignService, {
    state: () => media, plan: () => {
      runs++;
      media.scenes.push({ index: 0, start: 0, end: 59, narration: 'Wararka AI', clips: [], covered: 0,
        mode: 'automatic', suggestions: [] });
    },
  } as unknown as MediaService, { state: () => timeline, change: () => { imports++; timeline.content = { source: { script: 1, voice: 'accepted', storyboard: 'fixture' }, narrationFrames: 1740, scenes: [] }; } } as unknown as TimelineService, voice);
  return { db, project, research, media, timeline, design, renders, reopen, runs: () => runs, imports: () => imports, revise: () => { fingerprint += 'new'; } };
}

function script(f: ReturnType<typeof fixture>) {
  const blank = { hook: [], body: [], close: [] };
  f.research.addVersion(f.project, 0, { narration: { hook: 'Ma ogtahay', body: 'Sharaxaad', close: 'Gunaanad' },
    onScreen: 'Follow Me', citations: blank }, 'approved', 'manual');
}

test('Director gates local work, rejects replay, and recovers an interrupted operation without repeating completed work', (t) => {
  const f = fixture(); t.after(() => f.db.close());
  const director = f.reopen();
  let plan = director.propose(f.project, 0, 'custom', 'Fadlan dib u eeg qoraalka', 'landscape');
  assert.equal(plan.language, 'Somali');
  assert.equal(plan.focus, 'script');
  const correction = director.propose(f.project, plan.revision, 'custom', 'Review preview correction for scene 2', 'portrait');
  assert.equal(correction.focusScene, 1);
  plan = correction;
  assert.equal(plan.next, undefined);
  const beforeScript = plan.progress.completed;
  script(f);
  const afterScript = director.state(f.project)!;
  assert.equal(afterScript.progress.completed, beforeScript + 1);
  assert.equal(afterScript.steps.find(({ stage }) => stage === 'script')?.ready, false);
  assert.ok(afterScript.progress.blockers.some((detail) => detail.includes('factual claims')));
  plan = director.change(f.project, plan.revision, 'approve');
  assert.equal(plan.next, undefined);
  plan = director.change(f.project, plan.revision, 'confirm-facts', plan.factToken);
  const pending = plan.next!;
  assert.equal(pending.action, 'storyboard');
  assert.throws(() => director.change(f.project, plan.revision, 'apply', 'incorrect'));
  plan = director.change(f.project, plan.revision, 'apply', pending.token);
  assert.equal(f.runs(), 1);
  assert.throws(() => director.change(f.project, plan.revision, 'apply', pending.token));
  f.db.db.prepare("UPDATE director_plans SET payload=json_set(payload,'$.pending','storyboard') WHERE project=?").run(f.project);
  const restarted = f.reopen();
  plan = restarted.state(f.project)!;
  assert.equal(plan.status, 'interrupted');
  assert.equal(plan.next, undefined);
  plan = restarted.change(f.project, plan.revision, 'resume');
  plan = restarted.change(f.project, plan.revision, 'pause');
  assert.equal(plan.status, 'paused');
  plan = restarted.change(f.project, plan.revision, 'cancel');
  assert.equal(plan.status, 'cancelled');
  assert.equal(f.runs(), 1);
});

test('final approval requires actual review evidence for both orientations and becomes outdated when inputs change', (t) => {
  const f = fixture(); t.after(() => f.db.close());
  const director = f.reopen();
  script(f);
  f.timeline.content = { source: { script: 1, voice: 'accepted', storyboard: 'fixture' }, narrationFrames: 1770, scenes: [] };
  let plan = director.propose(f.project, 0, 'provided-script', 'Check the preview', 'portrait');
  plan = director.change(f.project, plan.revision, 'approve');
  plan = director.change(f.project, plan.revision, 'confirm-facts', plan.factToken);
  assert.throws(() => director.change(f.project, plan.revision, 'review', plan.reviewToken, 'portrait'));
  f.renders.add('portrait');
  plan = director.change(f.project, plan.revision, 'review', plan.reviewToken, 'portrait');
  assert.throws(() => director.change(f.project, plan.revision, 'finalize', plan.reviewToken));
  assert.throws(() => director.exportApproval(f.project), /both orientation reviews/);
  f.renders.add('landscape');
  plan = director.change(f.project, plan.revision, 'review', plan.reviewToken, 'landscape');
  plan = director.change(f.project, plan.revision, 'finalize', plan.reviewToken);
  assert.equal(plan.finalCurrent, true);
  assert.equal(f.reopen().exportApproval(f.project), director.exportApproval(f.project));
  assert.deepEqual(plan.history?.map(({ kind }) => kind), ['portrait', 'landscape', 'final']);
  assert.equal(plan.history?.[0].findings?.[0].check, 'black');
  f.revise();
  assert.equal(director.state(f.project)?.finalCurrent, false);
  assert.throws(() => director.exportApproval(f.project), /both orientation reviews/);
  assert.deepEqual(director.state(f.project)?.reviewed, []);
  assert.ok(f.reopen().state(f.project)?.history?.every(({ current }) => !current));
});

test('scene proposals use catalog typography and preserve project and scene overrides', (t) => {
  const f = fixture(); t.after(() => f.db.close());
  const scene = { index: 0, from: 0, frames: 100, narration: 'Wararka AI', clips: [], motion: true };
  const saved = { ...scene, index: 1, from: 100, template: 'demo' as const, typography: { design: 'automatic' } };
  f.timeline.content = { source: { script: 1, voice: '', storyboard: '' }, narrationFrames: 200, scenes: [scene, saved] };
  f.timeline.previewScenes = [scene, saved];
  const proposed = proposeLooks(f.timeline, f.design, 'landscape', [], []);
  assert.equal(proposed.length, 1);
  assert.ok(proposed[0].typography?.animation && proposed[0].typography?.effect && proposed[0].typography?.font);
  assert.deepEqual(proposeLooks(f.timeline, { ...f.design, settings: { ...defaultDesign, template: 'demo',
    typography: { design: 'automatic' } } }, 'portrait', [], []), []);
});

test('automatic production waits for voice, persists pause, and plans an approved take once without clearing editorial review', (t) => {
  const f = fixture();
  t.after(() => f.db.close());
  script(f);
  f.media.voice = null;
  f.media.voiceDuration = null;
  const director = f.reopen();
  let plan = director.propose(f.project, 0, 'custom', '', 'landscape');
  plan = director.change(f.project, plan.revision, 'approve');
  const workflow = { stage: 2, mode: 'Automatic', automaticStarted: true, paused: false, archived: false, format: 'landscape' } as const;
  f.db.saveWorkflow(f.project, workflow);
  director.advanceAutomatic();
  assert.equal(f.runs(), 0);
  f.media.voice = 'approved-voice';
  f.media.voiceDuration = 58.008;
  f.db.saveWorkflow(f.project, { ...workflow, paused: true });
  f.reopen().advanceAutomatic();
  assert.equal(f.runs(), 0);
  f.db.saveWorkflow(f.project, workflow);
  const resumed = f.reopen();
  resumed.advanceAutomatic();
  f.timeline.canImport = true;
  resumed.advanceAutomatic();
  resumed.advanceAutomatic();
  assert.equal(f.runs(), 1);
  assert.equal(f.imports(), 1);
  assert.ok(f.timeline.content);
  plan = resumed.state(f.project)!;
  assert.deepEqual(plan.activity?.map(({ action, status }) => [action, status]), [['storyboard', 'completed'], ['timeline', 'completed']]);
  assert.equal(plan.editorial?.approved, false);
  assert.equal(plan.steps.find(({ stage }) => stage === 'narration')?.ready, false);
  assert.throws(() => resumed.exportApproval(f.project), /factual claims/);
  plan = resumed.change(f.project, plan.revision, 'confirm-facts', plan.factToken);
  assert.equal(plan.editorial?.approved, true);
  assert.deepEqual(plan.editorial?.history.map(({ revision }) => revision), [1]);
});

test('checked project evidence can bind to the approved script without changing its revision or take', (t) => {
  const f = fixture();
  t.after(() => f.db.close());
  const director = f.reopen();
  script(f);
  const url = 'https://fixture.example/ai-news';
  const report = { id: 'report-fixture', query: 'AI news', created: 1, notes: [], sources: [{
    url, title: 'AI news about testing', kind: 'official' as const, publisher: 'Fixture', published: null,
    excerpt: 'AI news about technology testing and results.',
  }], claims: [{ text: 'AI news about technology testing and results.', sourceUrl: url, status: 'unverified' as const }] };
  f.research.addReport(f.project, null, report);
  let plan = director.propose(f.project, 0, 'custom', '', 'landscape');
  plan = director.change(f.project, plan.revision, 'approve');
  assert.throws(() => director.attachEditorialEvidence(f.project, 1, [url]), /claims you checked/);
  f.research.verify(report.id, 0, true);
  plan = director.attachEditorialEvidence(f.project, 1, [url]);
  assert.equal(plan.factMode, 'cited');
  assert.equal(plan.editorial?.approved, false);
  assert.equal(f.research.versions(f.project).length, 1);
  assert.equal(f.media.voice, 'accepted');
  plan = director.change(f.project, plan.revision, 'confirm-facts', plan.factToken);
  assert.equal(plan.editorial?.approved, true);
  f.research.verify(report.id, 0, false);
  assert.equal(director.state(f.project)?.editorial?.approved, false);
  assert.throws(() => director.attachEditorialEvidence(f.project, 2, [url]), /current approved/);
});

test('explicit Director narration authorization is scoped and replay-safe through the shared provider service', async (t) => {
  const f = fixture(); t.after(() => f.db.close());
  script(f);
  f.media.voiceDuration = null;
  f.media.voice = null;
  let calls = 0;
  const voice = {
    state: () => ({ approved: { revision: 1 }, busy: false, versions: [], provider: 'gemini',
      preferredGemini: { voice: 'Charon', style: '', pronunciation: '' },
      geminiSettings: { voice: 'Charon', style: '', pronunciation: '' }, rate: 0 }),
    generateSelected: (input: { provider: string; confirmed: boolean }) => {
      assert.equal(input.provider, 'gemini');
      assert.equal(input.confirmed, true);
      calls++;
      return Promise.resolve();
    },
  } as unknown as VoiceService;
  const director = f.reopen(voice);
  let plan = director.propose(f.project, 0, 'custom', 'Generate narration', 'portrait');
  await assert.rejects(director.generateVoice(f.project, plan.revision, 'unapproved'));
  plan = director.change(f.project, plan.revision, 'approve');
  plan = director.change(f.project, plan.revision, 'confirm-facts', plan.factToken);
  assert.equal(plan.voice?.provider, 'gemini');
  const before = plan;
  plan = await director.generateVoice(f.project, before.revision, before.voice!.token);
  assert.equal(plan.voice, undefined);
  await assert.rejects(f.reopen(voice).generateVoice(f.project, before.revision, before.voice!.token));
  assert.equal(calls, 1);
});

test('failed Director narration requires fresh explicit authorization before retry', async (t) => {
  const f = fixture();
  t.after(() => f.db.close());
  script(f);
  f.media.voice = null;
  f.media.voiceDuration = null;

  let calls = 0;

  const voice = {
    state: () => ({
      approved: { revision: 1 },
      busy: false,
      versions: [],
      provider: 'gemini',
      preferredGemini: {
        voice: 'Charon', style: '', pronunciation: '',
      },
      geminiSettings: {
        voice: 'Charon', style: '', pronunciation: '',
      },
      rate: 0,
    }),
    generateSelected: async (input: {
      provider: string;
      confirmed: boolean;
    }) => {
      assert.equal(input.provider, 'gemini');
      assert.equal(input.confirmed, true);
      calls++;
      if (calls === 1) {
        throw new Error('Mock provider failure');
      }
    },
  } as unknown as VoiceService;

  const director = f.reopen(voice);

  let plan = director.propose(
    f.project, 0, 'custom',
    'Generate narration', 'portrait',
  );

  plan = director.change(
    f.project, plan.revision, 'approve',
  );

  plan = director.change(
    f.project, plan.revision,
    'confirm-facts', plan.factToken,
  );

  assert.ok(plan.voice);
  const first = plan;

  await assert.rejects(
    director.generateVoice(
      f.project, first.revision, first.voice!.token,
    ),
    /Mock provider failure/,
  );

  assert.equal(calls, 1);

  plan = director.state(f.project)!;
  assert.equal(plan.status, 'interrupted');
  assert.match(plan.localError ?? '', /Narration generation failed/);

  await assert.rejects(
    director.generateVoice(
      f.project, first.revision, first.voice!.token,
    ),
  );

  director.advanceAutomatic();
  assert.equal(calls, 1);

  plan = director.change(
    f.project, plan.revision, 'resume',
  );

  assert.equal(plan.status, 'active');
  assert.equal(plan.localError, undefined);
  assert.ok(plan.voice);

  await assert.rejects(
    director.generateVoice(
      f.project, plan.revision, 'invalid-token',
    ),
  );

  assert.equal(calls, 1);

  plan = await director.generateVoice(
    f.project, plan.revision, plan.voice!.token,
  );

  assert.equal(calls, 2);
  assert.equal(plan.voice, undefined);
});

test('cancelled Director narration can be explicitly authorized again without replaying the old request', async (t) => {
  const f = fixture();
  t.after(() => f.db.close());
  script(f);
  f.media.voice = null;
  f.media.voiceDuration = null;

  let calls = 0;
  let cancellations = 0;
  let rejectPending: ((error: Error) => void) | undefined;

  const voice = {
    state: () => ({
      approved: { revision: 1 },
      busy: false,
      versions: [],
      provider: 'gemini',
      preferredGemini: {
        voice: 'Charon', style: '', pronunciation: '',
      },
      geminiSettings: {
        voice: 'Charon', style: '', pronunciation: '',
      },
      rate: 0,
    }),
    generateSelected: async () => {
      calls++;
      if (calls === 1) {
        await new Promise<void>((_resolve, reject) => {
          rejectPending = reject;
        });
      }
    },
    cancel: () => {
      cancellations++;
      rejectPending?.(new Error('Mock cancellation'));
    },
  } as unknown as VoiceService;

  const director = f.reopen(voice);
  let plan = director.propose(
    f.project, 0, 'custom', '', 'portrait',
  );

  plan = director.change(
    f.project, plan.revision, 'approve',
  );

  plan = director.change(
    f.project, plan.revision,
    'confirm-facts', plan.factToken,
  );

  const first = plan;
  assert.ok(first.voice);

  const pending = director.generateVoice(
    f.project, first.revision, first.voice!.token,
  );

  const rejected = assert.rejects(
    pending, /Mock cancellation/,
  );

  plan = director.state(f.project)!;
  assert.equal(plan.running, true);

  plan = director.change(
    f.project, plan.revision, 'cancel',
  );

  await rejected;

  assert.equal(plan.status, 'cancelled');
  assert.equal(cancellations, 1);
  assert.equal(calls, 1);
  assert.equal(director.state(f.project)?.status, 'cancelled');

  plan = director.propose(
    f.project, plan.revision,
    'custom', '', 'portrait',
  );

  plan = director.change(
    f.project, plan.revision, 'approve',
  );

  assert.ok(plan.voice);

  await assert.rejects(
    director.generateVoice(
      f.project, first.revision, first.voice!.token,
    ),
  );

  assert.equal(calls, 1);

  plan = await director.generateVoice(
    f.project, plan.revision, plan.voice!.token,
  );

  assert.equal(calls, 2);
  assert.equal(plan.voice, undefined);
});

test('interrupted narration after restart requires a new explicit authorization', async (t) => {
  const f = fixture();
  t.after(() => f.db.close());
  script(f);
  f.media.voice = null;
  f.media.voiceDuration = null;

  let calls = 0;

  const voice = {
    state: () => ({
      approved: { revision: 1 },
      busy: false,
      versions: [],
      provider: 'gemini',
      preferredGemini: {
        voice: 'Charon', style: '', pronunciation: '',
      },
      geminiSettings: {
        voice: 'Charon', style: '', pronunciation: '',
      },
      rate: 0,
    }),
    generateSelected: async () => {
      calls++;
    },
  } as unknown as VoiceService;

  const director = f.reopen(voice);

  let plan = director.propose(
    f.project, 0, 'custom', '', 'portrait',
  );

  plan = director.change(
    f.project, plan.revision, 'approve',
  );

  plan = director.change(
    f.project, plan.revision,
    'confirm-facts', plan.factToken,
  );

  const first = plan;
  assert.ok(first.voice);

  f.db.db.prepare(`
    UPDATE director_plans
    SET payload=json_set(
      payload,'$.pending','voice','$.voiceAttempt',1
    )
    WHERE project=?
  `).run(f.project);

  const restarted = f.reopen(voice);

  plan = restarted.state(f.project)!;

  assert.equal(plan.status, 'interrupted');
  assert.equal(plan.running, false);
  assert.match(plan.localError ?? '', /Narration was interrupted/);

  restarted.advanceAutomatic();
  assert.equal(calls, 0);

  await assert.rejects(
    restarted.generateVoice(
      f.project, first.revision, first.voice!.token,
    ),
  );

  plan = restarted.change(
    f.project, plan.revision, 'resume',
  );

  assert.ok(plan.voice);
  assert.equal(calls, 0);

  plan = await restarted.generateVoice(
    f.project, plan.revision, plan.voice!.token,
  );

  assert.equal(calls, 1);
  assert.equal(plan.voice, undefined);
});
