import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { dimensions, defaultDesign, fps, outroStart, templates, totalFrames } from '../src/design/contracts.ts';
import { recommend, sequenceStoryboard } from '../src/design/planning.ts';
import { defaultStyle, sizedArea } from '../src/design/style.ts';
import { hyperframesArea, isHyperFramesTemplate, walkthroughHtml } from '../src/design/hyperframes.ts';
import { narrationTimingIssue, previewTiming, productionCoverageIssue } from '../src/design/timing.ts';
import { layouts, transitionAt } from '../src/design/visuals.ts';
import { templateId } from '../src/main/design/gallery.ts';
import { DesignService } from '../src/main/design/service.ts';
import { mediaResponse } from '../src/main/design/files.ts';
import { StudioDatabase } from '../src/main/database.ts';
import { planScenes, sceneKey } from '../src/main/media/plan.ts';
import { MediaService } from '../src/main/media/service.ts';
import { ResearchData } from '../src/main/research/data.ts';
import { TimelineService } from '../src/main/timeline/service.ts';
import { VoiceService } from '../src/main/voice/service.ts';
import type { MediaAsset } from '../src/media-contracts.ts';
import { muuse } from '../src/voice-contracts.ts';
import type { ScriptVersion } from '../src/research-contracts.ts';
import { projectTimeline, reviewTimeline, toFrame } from '../src/timeline/planning.ts';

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

test('Remotion templates have distinct bounded responsive frames and non-overlapping cut effects', () => {
  assert.equal(totalFrames, 1800);
  assert.equal(fps, 30);
  assert.equal(outroStart, 1740);
  assert.deepEqual(dimensions, { landscape: { width: 1920, height: 1080 }, portrait: { width: 1080, height: 1920 } });
  for (const format of ['landscape', 'portrait'] as const) {
    const placements = Object.keys(templates).map((name) => layouts[name as keyof typeof templates][format]);
    assert.equal(new Set(placements.map(({ stage }) => JSON.stringify(stage))).size, Object.keys(templates).length);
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
    process: async (_input, wav, mp3) => { writeFileSync(wav, 'voice'); writeFileSync(mp3, 'voice'); return 58; },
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
    citations: { hook: [], body: [], close: [] }, onScreen: 'Sida Gemini u shaqeeyo\nFollow Me',
  }, 'approved', 'review');
  const take = await voice.generate(project, script.revision, false);
  voice.review(project, take.id, 'approved');
  const saved = design.save(project, 0, { ...defaultDesign, template: 'demo', logoPosition: 'right', transition: 'wipe' });
  assert.equal(saved.settings.template, 'demo');
  assert.throws(() => design.save(project, 0, defaultDesign), /changed/);
  const plan = media.plan(project);
  const draftTimeline = new TimelineService(db, media, voice);
  const draft = draftTimeline.change(project, 0, 'import');
  assert.ok(draft.content?.scenes.every(({ clips, fillFromStoryboard }) => clips.length === 0 && fillFromStoryboard));
  const customized = draftTimeline.change(project, draft.epoch, { kind: 'design', scene: 0, template: 'demo' });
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
  media.plan(project);
  const automatic = draftTimeline.change(project, customized.epoch, 'reconcile');
  const opening = automatic.content!.scenes[0];
  assert.equal(opening.template, 'demo');
  assert.equal(opening.clips[0].edit, 'motion');
  const removed = draftTimeline.change(project, automatic.epoch, { kind: 'remove', scene: 0, clip: opening.clips[0].id });
  assert.deepEqual(removed.content!.scenes[0].clips, []);
  const afterRemoval = draftTimeline.change(project, removed.epoch, 'undo');
  assert.deepEqual(afterRemoval.content, automatic.content);
  const restoredDraft = draftTimeline.change(project, afterRemoval.epoch, 'undo');
  assert.deepEqual(restoredDraft.content, customized.content);
  media.assign({ project, voice: take.id, scene: 0, assets: [list[1].id, list[0].id] });
  media.assign({ project, voice: take.id, scene: 1, assets: [list[2].id] });
  media.assign({ project, voice: take.id, scene: 2, assets: [list[3].id] });
  assert.equal(draftTimeline.state(project).canReconcile, true);
  const redone = draftTimeline.change(project, restoredDraft.epoch, 'redo');
  const manualGap = draftTimeline.change(project, redone.epoch, 'redo');
  const protectedEdit = draftTimeline.change(project, manualGap.epoch, 'reconcile');
  assert.deepEqual(protectedEdit.content!.scenes[0].clips, [], 'Reconciliation must not refill a manual deletion');
  assert.ok(protectedEdit.content!.scenes[1].clips.length);
  const prior = draftTimeline.change(project, protectedEdit.epoch, 'undo');
  const beforeRemoval = draftTimeline.change(project, prior.epoch, 'undo');
  const beforeAutomatic = draftTimeline.change(project, beforeRemoval.epoch, 'undo');
  const filled = draftTimeline.change(project, beforeAutomatic.epoch, 'reconcile');
  assert.ok(filled.content?.scenes.every(({ clips }) => clips.length));
  assert.equal(filled.content?.scenes[0].template, 'demo');
  assert.equal(filled.canReconcile, false);
  const undone = draftTimeline.change(project, filled.epoch, 'undo');
  assert.ok(undone.canRedo && undone.content?.scenes.every(({ clips }) => !clips.length));
  const sequence = sequenceStoryboard(media.state(project));
  assert.equal(sequence.narrationFrames, 1740);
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
  assert.equal(approved.manifest.title, 'Sida Gemini u shaqeeyo');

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

  media.review(project, list[1].id, true, '');
  media.assign({ project, voice: take.id, scene: 0, assets: [list[1].id, list[0].id] });
  const baseline = design.approve(project, approved.revision);
  const timeline = new TimelineService(db, media, voice);
  const timelineDesign = new DesignService(db, media, voice, brand, undefined, timeline);
  assert.equal(timelineDesign.state(project).approval, 'outdated');
  const imported = timeline.change(project, undone.epoch, 'import');
  const [first, second] = imported.content!.scenes;
  assert.deepEqual(first.clips.map(({ asset }) => asset), [list[1].id, list[0].id]);
  assert.equal(timelineDesign.state(project).approval, 'outdated');
  assert.deepEqual(imported.issues, []);
  assert.match(imported.narrationUrl!, /design\/voice/);
  assert.equal(timeline.change(project, imported.epoch, 'import').epoch, imported.epoch);
  const accepted = timelineDesign.approve(project, baseline.revision);
  const production = timelineDesign.productionInputs(project, accepted.revision);
  const part = first.clips[0];
  const gap = timeline.change(project, imported.epoch, { kind: 'clip', scene: first.index, clip: part.id,
    from: part.from + 1, frames: part.frames, trim: part.trim });
  assert.ok(gap.issues.some(({ code }) => code === 'gap'));
  assert.ok(gap.issues.some(({ code }) => code === 'overlap'));
  assert.throws(() => production.revalidate(), /changed/);
  assert.throws(() => timelineDesign.productionInputs(project, accepted.revision), /gap|overlap/);
  assert.throws(() => timelineDesign.approve(project, accepted.revision), /gap|overlap/);
  assert.throws(() => timeline.change(project, imported.epoch, 'undo'), /changed/);

  const disk = new StudioDatabase(path);
  try {
    const anotherMedia = new MediaService(disk, join(dir, 'clips'), async () => { throw new Error('unexpected recording'); });
    const another = new TimelineService(disk, anotherMedia, voice);
    assert.deepEqual(another.state(project), gap);
    const restored = another.change(project, gap.epoch, 'undo');
    assert.deepEqual(restored.content, imported.content);
    assert.equal(restored.canRedo, true);
    const again = another.change(project, restored.epoch, 'redo');
    assert.deepEqual(again.content, gap.content);
    const undone = another.change(project, again.epoch, 'undo');
    const edit = another.change(project, undone.epoch, { kind: 'scene', scene: first.index, frames: first.frames - 1, motion: false });
    assert.equal(edit.canRedo, false);
    assert.ok(edit.history.some(({ version }) => version === gap.version));
    assert.equal(edit.content!.scenes[1].from, second.from - 1);
    assert.equal(edit.content!.scenes[1].clips[0].from, second.clips[0].from - 1);
    assert.ok(edit.issues.some(({ code }) => code === 'narration'));
    assert.equal(timelineDesign.state(project).manifest.scenes[0].motion, false);
    assert.throws(() => another.change(project, edit.epoch, { kind: 'add', scene: second.index, asset: list[0].id,
      from: second.from, frames: 15, trim: 0 }), /for this scene/);
    const complete = another.change(project, edit.epoch, 'import');
    assert.deepEqual(complete.content, imported.content);
    assert.equal(timelineDesign.state(project).approval, 'outdated');
    const styled = another.change(project, complete.epoch, { kind: 'design', scene: first.index, template: 'hf-interface-walkthrough' });
    assert.deepEqual(styled.content!.scenes[0].clips, first.clips);
    assert.equal(styled.previewScenes[0].template, 'hf-interface-walkthrough');
    const afterRestart = new StudioDatabase(path);
    try {
      const reloaded = new TimelineService(afterRestart, anotherMedia, voice);
      assert.equal(reloaded.state(project).content!.scenes[0].template, 'hf-interface-walkthrough');
      const reset = reloaded.change(project, styled.epoch, { kind: 'design', scene: first.index, template: null });
      assert.equal(reset.content!.scenes[0].template, undefined);
      const undoReset = reloaded.change(project, reset.epoch, 'undo');
      assert.equal(undoReset.content!.scenes[0].template, 'hf-interface-walkthrough');
      const automatic = reloaded.change(project, undoReset.epoch, { kind: 'design-all', mode: 'automatic', format: 'portrait' });
      assert.ok(automatic.content!.scenes.every(({ template }) => template));
      assert.deepEqual(automatic.content!.scenes.map(({ clips }) => clips), imported.content!.scenes.map(({ clips }) => clips));
      const wholeVideo = reloaded.change(project, automatic.epoch, { kind: 'design-all', mode: 'reset', format: 'portrait' });
      assert.ok(wholeVideo.content!.scenes.every(({ template }) => template === undefined));
      // Reconstruct the stored approval used before edition revisions entered the fingerprint.
      const priorHash = () => {
        const state = timelineDesign.state(project);
        return createHash('sha256').update(JSON.stringify([state.settings, state.recommendation,
          script.revision, take.id, state.manifest, state.timelineEpoch])).digest('hex');
      };
      const original = timelineDesign.approve(project, timelineDesign.state(project).revision);
      assert.equal(timelineDesign.productionInputs(project, original.revision).fingerprint, priorHash());
      reloaded.change(project, wholeVideo.epoch, { kind: 'design', scene: first.index, template: templateId('rm-edition-gaming-news-3') });
      db.db.prepare('UPDATE project_designs SET approval=? WHERE project=?').run(priorHash(), project);
      assert.equal(timelineDesign.state(project).approval, 'outdated');
      assert.equal(timelineDesign.approve(project, original.revision).approval, 'approved');
    } finally { afterRestart.close(); }
    media.review(project, list[1].id, false, '');
    assert.ok(another.state(project).issues.some(({ code }) => code === 'missing'));
    voice.review(project, take.id, 'rejected');
    assert.ok(another.state(project).issues.some(({ code }) => code === 'source'));
    assert.equal(another.state(project).narrationUrl, null);
  } finally { disk.close(); }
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

test('a final Follow Me scene uses branding without requiring footage in Storyboard or Timeline', () => {
  const scenes = planScenes({ narration: { hook: 'Ma ogtahay?', body: 'Waxaan eegaynaa shaqada.', close: 'Follow Me' } } as ScriptVersion, 59);
  assert.equal(scenes.at(-1)?.branding, true);
  const storyboard = sequenceStoryboard({ voice: 'voice', voiceDuration: 59, assignable: [], assets: [], ready: true, officialSources: [], reviewClips: [], scenesPending: [],
    scenes: scenes.map((scene) => ({ ...scene, clips: [], suggestions: [], covered: 0, mode: 'automatic' })) });
  assert.equal(storyboard.scenes.at(-1)?.branding, true);
  assert.equal(storyboard.issues.some((issue) => issue.includes('Scene 3')), false);
  const timeline = { source: { script: 1, voice: 'voice', storyboard: 'fixture' }, narrationFrames: toFrame(59),
    scenes: scenes.map((scene) => ({ index: scene.index, narration: scene.narration, from: toFrame(scene.start),
      frames: toFrame(scene.end) - toFrame(scene.start), clips: [], motion: true })) };
  assert.equal(projectTimeline(timeline, new Map()).at(-1)?.branding, true);
  assert.equal(reviewTimeline(timeline, new Map(), 'voice', 1, 59).some(({ message }) => message.includes('Scene 3')), false);
  assert.equal(outroStart, 1740);
});

test('draft timing preserves the full take and placed footage and shares the outro with a standalone spoken CTA', () => {
  const coverage = [{ index: 0, from: 0, frames: 1135, clips: [] }];
  const cta = { index: 1, from: 1135, frames: 23, clips: [], branding: true };
  assert.deepEqual(previewTiming(38.6, [...coverage, cta]), { outroFrom: 1135, frames: 1195 });
  assert.deepEqual(previewTiming(38.6, []), { outroFrom: 1158, frames: 1218 });
  assert.deepEqual(previewTiming(3.01, []), { outroFrom: 91, frames: 151 });
  assert.deepEqual(previewTiming(59, []), { outroFrom: 1770, frames: 1830 });
  assert.deepEqual(previewTiming(63, [{ ...coverage[0], frames: 1891 }]), { outroFrom: 1891, frames: 1951 });
  assert.deepEqual(previewTiming(63, [...coverage, { ...cta, frames: 755 }]), { outroFrom: 1135, frames: 1890 });
  assert.match(narrationTimingIssue(38.6)!, /38.60 s.*57.5–58/);
  assert.equal(narrationTimingIssue(58), null);
  assert.match(narrationTimingIssue(58.01)!, /requires silence/);
  assert.match(narrationTimingIssue(63)!, /63.00 s.*57.5–58/);
  assert.equal(narrationTimingIssue(58), null);
  assert.match(narrationTimingIssue(60)!, /requires silence/);
  assert.ok(narrationTimingIssue(60.001));
  const longPlan = { source: { script: 1, voice: 'voice', storyboard: 'fixture' }, narrationFrames: 1890,
    scenes: [{ index: 0, from: 0, frames: 1890, clips: [], motion: true, narration: 'Example' }] };
  assert.equal(projectTimeline(longPlan, new Map())[0].frames, 1890);
  assert.ok(reviewTimeline(longPlan, new Map(), 'voice', 1, 63).some(({ code }) => code === 'narration'));
});

test('production coverage rejects missing or discontinuous scenes and footage', () => {
  const clip = { id: 'asset', from: 0, frames: 1740, trim: 0, width: 640, height: 360,
    framing: { portrait: 'contain', landscape: 'cover' }, provenance: 'Approved footage' } as const;
  const scene = { index: 0, from: 0, frames: 1740, clips: [clip] };
  assert.equal(productionCoverageIssue(58, [scene]), null);
  assert.match(productionCoverageIssue(58, [])!, /full approved narration/);
  assert.match(productionCoverageIssue(58, [{ ...scene, from: 1 }])!, /consecutive/);
  assert.match(productionCoverageIssue(58, [{ ...scene, clips: [] }])!, /continuous approved moving footage/);
  assert.match(productionCoverageIssue(58, [{ ...scene, clips: [{ ...clip, from: 1 }] }])!, /continuous approved moving footage/);
});

test('HyperFrames walkthrough uses local timed footage, escaped headlines and an explicit branded outro in both formats', () => {
  for (const format of ['landscape', 'portrait'] as const) {
    const manifest = { title: '<script>alert(1)</script>', narrationFrames: 60, scenes: [
      { index: 0, from: 0, frames: 60, clips: [{ id: 'clip', from: 0, frames: 60, trim: 30, width: 640, height: 360,
        framing: { landscape: 'cover' as const, portrait: 'contain' as const }, provenance: 'Product footage' as const }] },
    ] };
    const html = walkthroughHtml({ manifest, format, settings: defaultDesign, from: 15, frames: 105, outroFrom: 60,
      scale: 1, asset: (id) => id === 'clip' ? 'asset-0.mp4' : 'asset-1.png' });
    assert.match(html, new RegExp(`data-width="${dimensions[format].width}" data-height="${dimensions[format].height}"`));
    assert.match(html, /data-media-start="1\.5"/);
    assert.match(html, /id="follow-me" data-start="1\.5" data-duration="2"/);
    assert.match(html, /<strong>Follow Me<\/strong>/);
    assert.match(html, /&lt;script&gt;alert/);
    assert.doesNotMatch(html, /<script>/);
  }
});


test('Custom frame sizing stays in bounds and HyperFrames renders the requested controls', () => {
  const base = { x: 3, y: 3, w: 94, h: 94 };
  assert.deepEqual(sizedArea(base, 105), base);
  const html = walkthroughHtml({
    manifest: { title: 'Fixture', scenes: [], narrationFrames: 30 }, format: 'landscape', from: 0, frames: 90,
    outroFrom: 30, scale: 1, asset: () => undefined,
    settings: { ...defaultDesign, style: { ...defaultStyle, font: 'editorial', textSize: 120, radius: 42,
      background: 'white', graphics: false } },
  });
  assert.match(html, /--radius:42px/);
  assert.match(html, /font-family:Georgia, serif;font-size:86\.4px/);
  assert.match(html, /\.shot\{background:white\}/);
  assert.doesNotMatch(html, /header::after/);
});


test('Phone and history HyperFrames entries have distinct structures and responsive footage placement', () => {
  const manifest = { title: 'Fixture', narrationFrames: 90, scenes: [{ index: 0, from: 0, frames: 90, clips: [] }] };
  for (const format of ['portrait', 'landscape'] as const) {
    const html = (template: 'hf-phone-review' | 'hf-history-rail') => walkthroughHtml({
      manifest, format, from: 0, frames: 150, outroFrom: 90, scale: 1, asset: () => undefined, settings: { ...defaultDesign, template },
    });
    const phone = html('hf-phone-review');
    const history = html('hf-history-rail');
    assert.match(phone, /class="speaker"/);
    assert.doesNotMatch(phone, /<ol class="chapters">/);
    assert.match(history, /<ol class="chapters"><li class="active">Cutubka 1/);
    assert.notDeepEqual(hyperframesArea('hf-phone-review', format), hyperframesArea('hf-history-rail', format));
    for (const source of [phone, history]) assert.match(source, /<strong>Follow Me<\/strong>/);
    assert.equal(isHyperFramesTemplate('hf-phone-review'), true);
  }
});
