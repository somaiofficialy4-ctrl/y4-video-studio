import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { flowCost, flowModels, type FlowDraft } from '../src/flow-contracts.ts';
import { StudioDatabase } from '../src/main/database.ts';
import { FlowService } from '../src/main/flow/service.ts';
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
