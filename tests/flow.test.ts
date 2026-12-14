import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { flowCost, flowModels, type FlowDraft } from '../src/flow-contracts.ts';
import { StudioDatabase } from '../src/main/database.ts';
import { FlowService } from '../src/main/flow/service.ts';
import { validateFlowWorkflow } from '../src/main/flow/workflow.ts';
import { MediaService } from '../src/main/media/service.ts';
import { suggestClips, planScenes } from '../src/main/media/plan.ts';
import { ResearchData } from '../src/main/research/data.ts';
import { VoiceService } from '../src/main/voice/service.ts';
import { muuse } from '../src/voice-contracts.ts';

function fixture() {
  const folder = mkdtempSync(join(tmpdir(), 'y4-flow-test-'));
  const path = join(folder, 'projects.sqlite');
  const db = new StudioDatabase(path);
  const project = db.create({ title: 'Gemini explainer', category: 'AI', notes: '' }).id;
  const data = new ResearchData(db.db);
  const content = { narration: { hook: 'Ma ogtahay Gemini iyo caqliga macmalka?', body: 'Gemini iyo caqliga macmalka.', close: 'La wadaag asxaabta.' },
    citations: { hook: [], body: [], close: [] }, onScreen: 'Follow Me' };
  const script = data.addVersion(project, 0, content, 'approved', 'review');
  const media = new MediaService(db, join(folder, 'media'), async () => { throw new Error('Unexpected browser'); },
    async (_source, preview) => {
      writeFileSync(preview, 'fixture');
      return { duration: 6, width: 640, height: 360, codec: 'h264' };
    });
  const clock = { date: new Date('2026-11-25T10:00:00Z') };
  const flow = new FlowService(db, media, () => clock.date);
  const draft: FlowDraft = { project, revision: script.revision, scene: 0, purpose: 'video',
    model: 'omni-12', seconds: 6, resolution: '360p', visualDirection: 'Abstract blue particles' };
  return { folder, path, db, project, media, clock, flow, draft, script, data };
}

test('Flow prices Plus generations per output and retires legacy Veo choices on schedule', (t) => {
  const f = fixture();
  t.after(() => { f.db.close(); rmSync(f.folder, { recursive: true, force: true }); });
  assert.equal(Object.keys(flowModels).length, 7);
  for (const model of ['banana-lite', 'banana-21', 'banana-pro'] as const) {
    assert.equal(flowCost({ ...f.draft, model, seconds: 0 }), 0);
  }
  assert.equal(flowCost({ ...f.draft, seconds: 12, resolution: '720p' }), 42);
  assert.equal(flowCost({ ...f.draft, model: 'veo-lite' }), 10);
  assert.equal(flowCost({ ...f.draft, model: 'veo-fast' }), 20);
  assert.equal(flowCost({ ...f.draft, model: 'veo-quality', seconds: 8 }), 100);
  assert.throws(() => flowCost({ ...f.draft, model: 'veo-quality' }), /duration/);
  assert.equal(f.flow.prepare({ ...f.draft, model: 'veo-fast' }).credits, 20);
  f.clock.date = new Date('2026-12-05T00:00:00Z');
  assert.throws(() => f.flow.prepare({ ...f.draft, model: 'veo-fast' }), /retired/);
});

test('Flow reserves credits globally, rolls allowances over, and persists approvals and projects', (t) => {
  const f = fixture();
  t.after(() => { f.db.close(); rmSync(f.folder, { recursive: true, force: true }); });
  assert.throws(() => f.flow.approve(f.draft, 6), /balance/);
  f.flow.configure({ balance: 20, daily: 10, monthly: 12 });
  assert.throws(() => f.flow.approve(f.draft, 5), /estimate changed/);
  const first = f.flow.approve(f.draft, 6);
  assert.match(f.flow.open(f.project, first.id), /Ma ogtahay Gemini/);
  assert.equal(f.flow.credits().balance, 14);
  assert.throws(() => f.flow.configure({ balance: 14, daily: 10, monthly: 12 }), /Settle/);
  assert.throws(() => f.flow.approve(f.draft, 6), /allowances/);
  const other = f.db.create({ title: 'Another project', notes: '', category: 'AI' }).id;
  assert.throws(() => f.flow.open(other, first.id), /not found/);
  f.flow.settle(f.project, first.id, true);
  assert.throws(() => f.flow.settle(f.project, first.id, true), /closed/);
  f.clock.date = new Date('2026-11-26T10:00:00Z');
  assert.equal(f.flow.credits().dayUsed, 0);
  const second = f.flow.approve(f.draft, 6);
  f.clock.date = new Date('2026-12-01T10:00:00Z');
  assert.equal(f.flow.credits().monthUsed, 6);
  f.flow.settle(f.project, second.id, false);
  assert.equal(f.flow.credits().balance, 14);
  assert.equal(f.flow.credits().monthUsed, 0);
  f.flow.configure({ daily: 30, monthly: 90 });
  const reopened = new StudioDatabase(f.path);
  try {
    const flow = new FlowService(reopened, f.media, () => f.clock.date);
    assert.equal(flow.credits().balance, 14);
    assert.equal(flow.get(f.project, first.id).status, 'used');
    assert.equal(reopened.open(f.project).title, 'Gemini explainer');
  } finally { reopened.close(); }
});

test('Generated Flow imports keep purpose, provenance and a shared scene clip across formats', async (t) => {
  const f = fixture();
  t.after(() => { f.db.close(); rmSync(f.folder, { recursive: true, force: true }); });
  const voice = new VoiceService(f.db, join(f.folder, 'voice'), {
    check: async () => ({ voice: muuse, available: true, ffmpeg: true, ffprobe: true, message: 'fixture' }),
    synthesize: async (_input, output) => { writeFileSync(output, 'audio'); },
    process: async (_input, wav, mp3) => { writeFileSync(wav, 'audio'); writeFileSync(mp3, 'audio'); return 18; },
  });
  const take = await voice.generate(f.project, f.script.revision, false);
  voice.review(f.project, take.id, 'approved');
  f.flow.configure({ balance: 50, daily: 50, monthly: 200 });
  const job = f.flow.approve(f.draft, 6);
  const local = join(f.folder, 'video.mp4');
  writeFileSync(local, 'fixture');
  await assert.rejects(f.flow.import(f.project, job.id, local), /Record the generation/);
  f.flow.settle(f.project, job.id, true);
  const clip = await f.flow.import(f.project, job.id, local);
  assert.equal(clip.kind, 'generated');
  assert.equal(clip.footageKind, undefined);
  assert.equal(clip.flow?.scene, 0);
  assert.equal(clip.status, 'pending');
  assert.equal((await f.flow.import(f.project, job.id, local)).id, clip.id);
  f.media.review(f.project, clip.id, true, '');
  const state = f.media.state(f.project);
  const shared = state.scenes[0].clips[0];
  assert.equal(shared.assetId, clip.id);
  assert.equal(shared.sourceIn, 0);
  assert.deepEqual(shared.framing, { landscape: 'cover', portrait: 'contain' });
  assert.ok(state.scenes.slice(1).every(({ clips }) => clips.length === 0));
  const scene = planScenes(f.script, 18)[0];
  const authentic = { ...clip, id: 'real', status: 'approved' as const, title: 'Gemini artificial intelligence product demo', flow: undefined, footageKind: 'product-demo' as const, duration: 18 };
  assert.deepEqual(suggestClips(scene, [f.media.review(f.project, clip.id, true, ''), authentic]).map(({ assetId }) => assetId), ['real']);
  f.media.review(f.project, clip.id, false, '');
  assert.equal(f.media.state(f.project).scenes[0].clips.length, 0);

  const thumbnail = f.flow.approve({ ...f.draft, purpose: 'thumbnail', model: 'banana-lite', scene: null, seconds: 0 }, 0);
  f.flow.settle(f.project, thumbnail.id, true);
  const image = join(f.folder, 'image.png');
  await promisify(execFile)('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=white:s=320x180', '-frames:v', '1',
    '-threads', '1', '-update', '1', image], { timeout: 10_000 });
  const saved = await f.flow.import(f.project, thumbnail.id, image);
  assert.equal(saved.flow?.purpose, 'thumbnail');
  assert.equal(f.media.preview(saved.id).contentType, 'image/png');
  f.media.review(f.project, saved.id, true, '');
  assert.ok(!f.media.state(f.project).assignable.includes(saved.id));

  f.data.addVersion(f.project, f.script.revision, f.script, 'draft', 'manual');
  await assert.rejects(f.flow.import(f.project, job.id, local), /Approve the current script/);
  assert.throws(() => f.media.review(f.project, clip.id, true, ''), /previous script/);
});


test('Advanced Flow workflow validates all seven operations', () => {
  const base = {
    sourceRightsConfirmed: true,
    browserCompatibilityConfirmed: true,
    outputCount: 1,
    browserCredits: 6,
  };

  const cases = [
    { operation: 'generate', sourceAssetIds: [] },
    { operation: 'image-to-video', sourceAssetIds: ['image-1'] },
    { operation: 'first-last-frame', sourceAssetIds: ['image-1', 'image-2'] },
    { operation: 'ingredients', sourceAssetIds: ['image-1', 'image-2', 'image-3'] },
    { operation: 'edit', sourceAssetIds: ['video-1'] },
    { operation: 'extend', sourceAssetIds: ['video-1'] },
    { operation: 'upscale', sourceAssetIds: ['video-1'], upscaleResolution: '1080p' },
  ];

  for (const item of cases) {
    const result = validateFlowWorkflow({ ...base, ...item });
    assert.equal(result?.operation, item.operation);
    assert.deepEqual(result?.sourceAssetIds, item.sourceAssetIds);
    assert.equal(result?.browserCredits, 6);
  }

  assert.equal(validateFlowWorkflow(undefined), undefined);
});

test('Advanced Flow rejects malformed and unauthorized workflows', () => {
  const base = {
    operation: 'image-to-video',
    sourceAssetIds: ['image-1'],
    sourceRightsConfirmed: true,
    browserCompatibilityConfirmed: true,
    outputCount: 1,
    browserCredits: 6,
  };

  const invalid = [
    { operation: 'unknown' },
    { sourceAssetIds: [] },
    { sourceAssetIds: ['image-1', 'image-1'] },
    { sourceAssetIds: ['../private'] },
    { sourceAssetIds: ['a', 'b', 'c', 'd'] },
    { sourceRightsConfirmed: false },
    { browserCompatibilityConfirmed: false },
    { outputCount: 2 },
    { browserCredits: -1 },
    { browserCredits: 101 },
    { browserCredits: 1.5 },
    { browserCredits: NaN },
    { browserCredits: Infinity },
    { browserCredits: '6' },
    { upscaleResolution: '1080p' },
    { operation: 'first-last-frame' },
    { operation: 'generate' },
  ];

  for (const item of invalid) {
    assert.throws(() => validateFlowWorkflow({ ...base, ...item }));
  }

  assert.throws(() => validateFlowWorkflow(null));
  assert.throws(() => validateFlowWorkflow([]));
});

test('Advanced Flow upscale permits only 720p and 1080p', () => {
  const base = {
    operation: 'upscale',
    sourceAssetIds: ['video-1'],
    sourceRightsConfirmed: true,
    browserCompatibilityConfirmed: true,
    outputCount: 1,
    browserCredits: 0,
  };

  for (const resolution of ['720p', '1080p']) {
    assert.equal(
      validateFlowWorkflow({ ...base, upscaleResolution: resolution })?.upscaleResolution,
      resolution,
    );
  }

  for (const resolution of ['360p', '4K', '2160p', undefined]) {
    assert.throws(() =>
      validateFlowWorkflow({ ...base, upscaleResolution: resolution }),
    );
  }
});


test('Advanced Flow preserves source provenance and protects exports', async (t) => {
  const f = fixture();
  t.after(() => {
    f.db.close();
    rmSync(f.folder, { recursive: true, force: true });
  });

  f.flow.configure({ balance: 50, daily: 50, monthly: 100 });

  const original = f.flow.approve(f.draft, 6);
  f.flow.settle(f.project, original.id, true);

  const local = join(f.folder, 'original.mp4');
  writeFileSync(local, 'original-video-fixture');

  const source = await f.flow.import(f.project, original.id, local);

  const advanced: FlowDraft = {
    ...f.draft,
    seconds: 4,
    workflow: {
      operation: 'extend',
      sourceAssetIds: [source.id],
      sourceRightsConfirmed: true,
      browserCompatibilityConfirmed: true,
      outputCount: 1,
      browserCredits: 4,
    },
  };

  assert.throws(() => f.flow.prepare(advanced), /Approve the source/);

  f.media.review(f.project, source.id, true, '');

  assert.ok(f.flow.state(f.project).sources?.some(item => item.id === source.id));

  assert.equal(f.flow.prepare(advanced).credits, 4);
  assert.match(f.flow.prepare(advanced).prompt, /Extend the supplied video by 4 seconds/);

  assert.throws(() => f.flow.prepare({
    ...advanced, seconds: 11,
  }), /extension/);

  assert.throws(() => f.flow.prepare({
    ...advanced,
    workflow: {
      ...advanced.workflow!,
      operation: 'image-to-video',
    },
  }), /Source media does not match/);

  assert.throws(() => f.flow.prepare({
    ...advanced,
    workflow: {
      ...advanced.workflow!,
      sourceAssetIds: ['missing-source'],
    },
  }), /not found/);

  assert.throws(() => f.flow.approve(advanced, 3), /estimate changed/);

  const job = f.flow.approve(advanced, 4);
  assert.equal(f.flow.credits().balance, 40);

  const other = f.db.create({
    title: 'Unrelated project',
    notes: '',
    category: 'AI',
  }).id;

  assert.throws(() =>
    f.flow.exportableSource(other, job.id, source.id),
  /not found/);

  const destination = join(f.folder, 'exported.mp4');

  assert.equal(
    await f.flow.exportSource(f.project, job.id, source.id, destination),
    true,
  );

  assert.equal(readFileSync(destination, 'utf8'), 'original-video-fixture');

  await assert.rejects(
    f.flow.exportSource(f.project, job.id, source.id, destination),
  );

  assert.equal(readFileSync(destination, 'utf8'), 'original-video-fixture');

  const invalid = join(f.folder, 'wrong.png');

  await assert.rejects(
    f.flow.exportSource(f.project, job.id, source.id, invalid),
    /extension/,
  );

  assert.equal(existsSync(invalid), false);

  f.flow.settle(f.project, job.id, true);

  assert.throws(() =>
    f.flow.exportableSource(f.project, job.id, source.id),
  /active Flow approval/);

  const output = join(f.folder, 'extended.mp4');
  writeFileSync(output, 'extended-video-fixture');

  const saved = await f.flow.import(f.project, job.id, output);

  assert.equal(saved.status, 'pending');
  assert.equal(saved.kind, 'generated');
  assert.equal(saved.flow?.requestId, job.id);
  assert.equal(saved.flow?.workflow?.operation, 'extend');
  assert.deepEqual(saved.flow?.workflow?.sourceAssetIds, [source.id]);

  const upscale: FlowDraft = {
    ...advanced,
    seconds: 0,
    workflow: {
      ...advanced.workflow!,
      operation: 'upscale',
      upscaleResolution: '1080p',
      browserCredits: 0,
    },
  };

  assert.equal(f.flow.prepare(upscale).credits, 0);
  assert.match(f.flow.prepare(upscale).prompt, /1080p/);

  assert.throws(() => f.flow.prepare({
    ...upscale, seconds: 6,
  }), /original video duration/);

  const reserved = f.flow.approve(upscale, 0);

  f.media.review(f.project, source.id, false, '');

  assert.throws(() => f.flow.open(f.project, reserved.id));

  const rejected = join(f.folder, 'rejected.mp4');

  await assert.rejects(
    f.flow.exportSource(f.project, reserved.id, source.id, rejected),
  );

  assert.equal(existsSync(rejected), false);
});
