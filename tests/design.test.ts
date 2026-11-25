import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { dimensions, defaultDesign, fps, outroStart, templates, totalFrames } from '../src/design/contracts.ts';
import { recommend, sequenceStoryboard } from '../src/design/planning.ts';
import { layouts, transitionAt } from '../src/design/visuals.ts';
import { DesignService } from '../src/main/design/service.ts';
import { mediaResponse } from '../src/main/design/files.ts';
import { StudioDatabase } from '../src/main/database.ts';
import { sceneKey } from '../src/main/media/plan.ts';
import { MediaService } from '../src/main/media/service.ts';
import { ResearchData } from '../src/main/research/data.ts';
import { VoiceService } from '../src/main/voice/service.ts';
import type { MediaAsset } from '../src/media-contracts.ts';
import { muuse } from '../src/voice-contracts.ts';

test('Local recommendations use the topic, narration, and assigned demonstrations', () => {
  const project = { title: 'Interfaces', category: 'Technology' as const, notes: '' };
  assert.equal(recommend(project, '', []).template, 'explainer');
  assert.equal(recommend(project, 'sida loo sameeyo', []).template, 'demo');
  assert.equal(recommend(project, 'Gemini iyo caqliga macmalka', []).template, 'showcase');
  assert.equal(recommend(project, 'War cusub', []).template, 'news');
  assert.equal(recommend(project, 'Malware', []).template, 'alert');
  assert.equal(recommend({ ...project, title: 'Linux vs Windows' }, '', []).template, 'comparison');
  assert.equal(recommend(project, '', [{ kind: 'recording' } as MediaAsset]).template, 'demo');
});

test('Six templates have distinct bounded responsive frames and non-overlapping cut effects', () => {
  assert.equal(totalFrames, 1800);
  assert.equal(fps, 30);
  assert.equal(outroStart, 1740);
  assert.deepEqual(dimensions, { landscape: { width: 1920, height: 1080 }, portrait: { width: 1080, height: 1920 } });
  for (const format of ['landscape', 'portrait'] as const) {
    const placements = Object.keys(templates).map((name) => layouts[name as keyof typeof templates][format]);
    assert.equal(new Set(placements.map(({ stage }) => JSON.stringify(stage))).size, 6);
    for (const { stage, headline } of placements) for (const box of [stage, headline]) {
      assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.w <= 100 && box.y + box.h <= 100);
    }
  }
  assert.ok(transitionAt(0, 60, 60, 'slide').shift > 0);
  assert.ok(transitionAt(59, 60, 60, 'wipe').inset > 0);
  assert.ok(transitionAt(0, 60, 60, 'fade').opacity < 1);
  assert.deepEqual(transitionAt(30, 60, 60, 'slide'), { opacity: 1, shift: 0, inset: 0 });
  assert.deepEqual(transitionAt(0, 60, 0, 'wipe'), { opacity: 1, shift: 0, inset: 0 });
});

test('Design persists, requires complete inputs, preserves clip order, and invalidates stale approval', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'y4-design-test-'));
  const path = join(dir, 'studio.sqlite');
  const db = new StudioDatabase(path);
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  const project = db.create({ title: 'Y4 design', category: 'Technology', notes: '' }).id;
  const voice = new VoiceService(db, join(dir, 'voice'), {
    check: async () => ({ voice: muuse, available: true, ffmpeg: true, ffprobe: true, message: 'fixture' }),
    synthesize: async (_input, output) => { writeFileSync(output, 'voice'); },
    process: async (_input, wav, mp3) => { writeFileSync(wav, 'voice'); writeFileSync(mp3, 'voice'); return 59.01; },
  });
  const media = new MediaService(db, join(dir, 'clips'), async () => { throw new Error('unexpected recording'); },
    async (_source, preview) => {
      writeFileSync(preview, 'preview');
      return { duration: 60, width: 640, height: 360, codec: 'h264' };
    });
  const brand = join(dir, 'brand');
  const design = new DesignService(db, media, voice, brand);
  assert.match(design.state(project).issues.join(' '), /current narration.*original Y4/);
  assert.throws(() => design.approve(project, 0), /Approve a script/);
  const script = new ResearchData(db.db).addVersion(project, 0, {
    narration: { hook: 'Ma ogtahay Gemini?', body: 'Waxaan eegaynaa shaqada.', close: 'La wadaag asxaabta.' },
    citations: { hook: [], body: [], close: [] }, onScreen: 'Follow Me',
  }, 'approved', 'review');
  const take = await voice.generate(project, script.revision, false);
  voice.review(project, take.id, 'approved');
  const saved = design.save(project, 0, { ...defaultDesign, template: 'demo', logoPosition: 'right', transition: 'wipe' });
  assert.equal(saved.settings.template, 'demo');
  assert.throws(() => design.save(project, 0, defaultDesign), /changed/);
  const plan = media.plan(project);
  assert.ok(design.state(project).issues.some((issue) => /more approved moving footage/.test(issue)));
  const list: MediaAsset[] = [];
  for (let i = 0; i < 4; i++) {
    const source = join(dir, `clip-${i}.mp4`);
    writeFileSync(source, String(i));
    const asset = i === 0 ? await media.importFlow(project, source, {
      scene: 0, revision: script.revision, purpose: 'video', model: 'omni-12', requestId: 'fixture', sceneKey: sceneKey(plan.scenes[0]),
    }, () => {}) : await media.importVideo(project, source, `Owned clip ${i}`, null, 'Owned footage');
    list.push(media.review(project, asset.id, true, ''));
  }
  media.assign({ project, voice: take.id, scene: 0, assets: [list[1].id, list[0].id] });
  media.assign({ project, voice: take.id, scene: 1, assets: [list[2].id] });
  media.assign({ project, voice: take.id, scene: 2, assets: [list[3].id] });
  const sequence = sequenceStoryboard(media.state(project));
  assert.equal(sequence.narrationFrames, 1770);
  assert.deepEqual(sequence.scenes[0].clips.map(({ id }) => id), [list[1].id, list[0].id]);
  assert.equal(sequence.scenes[0].clips[0].frames, sequence.scenes[0].clips[1].from);
  assert.equal(sequence.scenes[0].clips[1].provenance, 'AI illustration');
  assert.deepEqual(sequence.scenes[0].clips[1].framing, { landscape: 'cover', portrait: 'contain' });
  assert.deepEqual(sequence.issues, []);

  const logo = join(dir, 'original.png');
  await promisify(execFile)('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=0x38bdf8:s=48x48', '-frames:v', '1',
    '-threads', '1', '-update', '1', logo], { timeout: 10_000 });
  const branded = await design.importLogo(project, saved.revision, logo);
  assert.match(branded.manifest.logo!, /^y4-media:\/\/design\/logo\//);
  assert.deepEqual(branded.issues, []);
  const approved = design.approve(project, branded.revision);
  assert.equal(approved.approval, 'approved');

  const reopened = new StudioDatabase(path);
  try {
    const restored = new DesignService(reopened, media, voice, brand);
    assert.deepEqual(restored.state(project), approved);
  } finally { reopened.close(); }
  media.review(project, list[1].id, false, '');
  const outdated = design.state(project);
  assert.equal(outdated.approval, 'outdated');
  assert.ok(outdated.issues.some((line) => /Scene 1 needs/.test(line)));
  assert.throws(() => design.approve(project, outdated.revision), /Scene 1/);
  assert.match(sequenceStoryboard({ ...media.state(project), voiceDuration: 55 }).issues[0], /55.00 s/);
});

test('Local composition files support bounded range playback', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'y4-design-range-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'sample');
  writeFileSync(path, 'abcdef');
  const file = { path, contentType: 'audio/wav' };
  const suffix = mediaResponse(file, new Request('http://localhost/', { headers: { range: 'bytes=-2' } }));
  assert.equal(suffix.status, 206);
  assert.equal(suffix.headers.get('content-range'), 'bytes 4-5/6');
  assert.equal(await suffix.text(), 'ef');
  assert.equal(mediaResponse(file, new Request('http://localhost/', { headers: { range: 'bytes=8-' } })).status, 416);
  assert.equal(mediaResponse(file, new Request('http://localhost/', { method: 'HEAD' })).body, null);
});
