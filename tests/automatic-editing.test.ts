import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cameraAt, entryAt } from '../src/design/camera.ts';
import { defaultDesign, fps, outroStart, totalFrames, type DesignClip } from '../src/design/contracts.ts';
import { walkthroughHtml } from '../src/design/hyperframes.ts';
import { sequenceStoryboard } from '../src/design/planning.ts';
import { defaultStyle } from '../src/design/style.ts';
import { productionCoverageIssue } from '../src/design/timing.ts';
import { fitClips, suggestClips } from '../src/main/media/plan.ts';
import type { MediaAsset, SceneTiming } from '../src/media-contracts.ts';
import { sourceFrames, toFrame } from '../src/timeline/planning.ts';

const stock = (id: string, duration: number): MediaAsset => ({
  id, title: 'Smartphone ' + id, duration, width: 1920, height: 1080, codec: 'h264', project: 'fixture',
  kind: 'local', source: null, license: 'Original', rights: 'user-authorized', status: 'approved',
});
const scene = { index: 0, start: 0, end: 8, narration: 'Ma ogtahay telefoonka?' };

function sequence(timings: SceneTiming[], assets: MediaAsset[]) {
  const used = new Set<string>();
  return sequenceStoryboard({ voice: 'approved', ready: true, voiceDuration: 58, assets,
    officialSources: [], scenesPending: [], reviewClips: [], assignable: assets.map(({ id }) => id),
    scenes: timings.map((timing) => {
      const clips = suggestClips(timing, assets, used);
      for (const clip of clips) used.add(clip.assetId);
      return { ...timing, mode: 'automatic', clips, suggestions: [], covered: 0 };
    }) });
}

test('ordered Somali actions retain two distinct recordings even when one covers the whole scene', () => {
  const feature = { ...scene, narration: 'Gemini wuxuu kuu sharxayaa khaladaadka koodhka. Dir dukumentiyada.' };
  const capture = (id: string, description: string): MediaAsset => ({
    ...stock(id, 24), title: 'Google Gemini Help', kind: 'recording', footageKind: 'official-recording',
    source: 'https://fixture.org/', recordedPage: 'https://fixture.org/help', description,
  });
  const files = capture('a', 'Upload PDF files');
  const debug = capture('z', 'Debug code errors');
  const clips = suggestClips(feature, [files, debug]);
  assert.deepEqual(clips.map(({ assetId }) => assetId), ['z', 'a']);
  assert.deepEqual(clips, suggestClips(feature, [debug, files]));
  assert.ok(clips[0].duration > clips[1].duration);
  assert.equal(toFrame(clips[0].duration + clips[1].duration), 240);
  assert.ok(clips.every((clip) => clip.sourceIn === 0 && clip.edit === 'detail'));
  assert.deepEqual(suggestClips(feature, [{ ...files, status: 'pending' }, { ...debug, rights: 'unverified' }]), []);
  assert.deepEqual(fitClips(feature, [files, debug]).map(({ assetId, sourceIn, edit }) => [assetId, sourceIn, edit]),
    [['a', 0, undefined], ['z', 0, undefined]]);
});

test('automatic cuts conserve measured boundaries, stay within real source frames and never fill the silent outro', () => {
  for (const split of [5.016, 5.017, 15.233, 21.987]) {
    const timings = [{ ...scene, end: split }, { ...scene, index: 1, start: split, end: 58 }];
    const assets = [stock('a', 23.019), stock('b', 20.019), stock('c', 19.999), stock('d', 18.024)];
    const result = sequence(timings, assets);
    assert.deepEqual(result.issues, []);
    assert.equal(productionCoverageIssue(58, result.scenes), null);
    assert.equal(result.scenes[1].from, toFrame(split));
    assert.equal(result.scenes[0].clips[0].trim, Math.floor((sourceFrames(assets[0].duration) - toFrame(split)) / 2));
    for (const clip of result.scenes.flatMap((part) => part.clips)) {
      assert.ok(clip.trim >= 0 && clip.trim + clip.frames <= sourceFrames(assets.find(({ id }) => id === clip.id)!.duration));
      assert.ok(clip.from + clip.frames <= outroStart);
    }
  }
  assert.equal(totalFrames - outroStart, 2 * fps);
  assert.deepEqual(suggestClips({ ...scene, branding: true }, [stock('a', 10)]), []);
  const short = sequence([{ ...scene, end: 58 }], [stock('short', 57.99)]);
  assert.equal(short.scenes[0].clips[0].frames, 1739);
  assert.ok(short.issues.some((issue) => issue.includes('more approved')));
});

const clip: DesignClip = { id: 'shot', from: 30, frames: 120, trim: 15, edit: 'motion',
  width: 1920, height: 1080, framing: { landscape: 'cover', portrait: 'contain' }, provenance: 'Stock footage' };

test('automatic camera adapts to the actual stage, respects reduced motion and keeps software controls visible', () => {
  for (const format of ['portrait', 'landscape'] as const) {
    const shot = format === 'portrait' ? { ...clip, width: 1080, height: 1920, framing: { portrait: 'cover' as const, landscape: 'contain' as const } } : clip;
    const at = (frame: number, strength = 1) => cameraAt(shot, format, shot.width / shot.height, defaultStyle, strength, frame);
    assert.notEqual(at(0).position, at(119).position);
    assert.ok(at(119).scale > 1 && at(119).scale <= 1.045);
    assert.deepEqual(at(119, 0), at(0, 0));
    assert.equal(cameraAt(shot, format, .2, defaultStyle, 1, 119).cover, false);
    assert.equal(cameraAt({ ...shot, edit: 'detail' }, format, shot.width / shot.height, defaultStyle, 1, 119).scale, 1);
  }
});

test('short and detail cuts stay clean, scene entries obey settings and partial HyperFrames proofs retain offsets', () => {
  assert.equal(entryAt(clip, 30, defaultDesign, 0).length, 9);
  assert.equal(entryAt(clip, 0, defaultDesign, 0).length, 5);
  assert.equal(entryAt(clip, 0, defaultDesign, 5).opacity, 1);
  assert.ok(entryAt(clip, 30, { ...defaultDesign, transition: 'wipe' }, 0).inset > 0);
  for (const shot of [{ ...clip, frames: 12 }, { ...clip, edit: 'detail' as const }, { ...clip, from: 0 }]) {
    assert.equal(entryAt(shot, 0, defaultDesign, 0).length, 0);
  }
  for (const format of ['landscape', 'portrait'] as const) {
    const html = (motion: boolean) => walkthroughHtml({ format, from: 45, frames: 90, outroFrom: outroStart,
      scale: 1, asset: () => 'local.mp4', settings: defaultDesign,
      manifest: { title: 'fixture', narrationFrames: 150, scenes: [{ index: 0, from: 30, frames: 120, motion, clips: [clip] }] } });
    assert.match(html(true), /data-media-start="1"/);
    assert.match(html(true), /animation:camera-1 .*linear -0\.5s both/);
    assert.doesNotMatch(html(false), /animation:camera-/);
    assert.match(html(true), /muted playsinline data-volume="0"/);
  }
});

test('half-frame scene starts cannot round a full source up to a nonexistent frame', () => {
  for (let i = 0; i < 60; i++) {
    const split = (i + .5) / fps;
    const assets = [stock('intro', 60), stock('b', 1.778), stock('c', 1.424)];
    const result = sequence([{ ...scene, end: split }, { ...scene, index: 1, start: split, end: 58 }], assets);
    const clips = result.scenes[1].clips;
    assert.deepEqual(clips.map(({ from, frames }) => [from, frames]), [[toFrame(split), 53], [toFrame(split) + 53, 42]]);
    assert.ok(result.issues.some((issue) => issue.includes('more approved')));
  }
});

test('HyperFrames disables animation in empty slots of static scenes', () => {
  const html = walkthroughHtml({
    format: 'landscape', from: 0, frames: 120,
    outroFrom: outroStart, scale: 1,
    asset: () => 'local.mp4', settings: defaultDesign,
    manifest: {
      title: 'fixture', narrationFrames: 120,
      scenes: [{
        index: 0, from: 0, frames: 120,
        motion: false, clips: []
      }]
    }
  });
  assert.doesNotMatch(html, /class="clip shot[^"]*\banimated\b/);
});

test('HyperFrames disables animation in empty slots of static scenes', () => {
  const html = walkthroughHtml({
    format: 'landscape', from: 0, frames: 120,
    outroFrom: outroStart, scale: 1,
    asset: () => 'local.mp4', settings: defaultDesign,
    manifest: {
      title: 'fixture', narrationFrames: 120,
      scenes: [{
        index: 0, from: 0, frames: 120,
        motion: false, clips: []
      }]
    }
  });
  assert.doesNotMatch(html, /class="clip shot[^"]*\banimated\b/);
});
