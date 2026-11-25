import { fps, outroStart, totalFrames, type DesignScene } from '../design/contracts.ts';
import { provenance } from '../design/planning.ts';
import { isFollowMe, type MediaAsset } from '../media-contracts.ts';
import type { TimelineContent, TimelineIssue } from './contracts.ts';

export const toFrame = (seconds: number) => Math.round(seconds * fps);
export const isBrandingScene = (content: TimelineContent, index: number) => {
  const last = content.scenes.at(-1);
  return last?.index === index && isFollowMe(last.narration);
};
export const sourceFrames = (seconds: number) => Math.floor(seconds * fps + 0.001);

export function reviewTimeline(content: TimelineContent, assets: ReadonlyMap<string, MediaAsset>, voice: string | null,
  revision: number | undefined, duration: number | null): TimelineIssue[] {
  const issues: TimelineIssue[] = [];
  const add = (code: TimelineIssue['code'], message: string) => issues.push({ code, message });
  if (voice !== content.source.voice || revision !== content.source.script || duration === null ||
      toFrame(duration) !== content.narrationFrames) {
    add('source', 'The approved script or narration changed. Reimport the current Storyboard.');
  }
  if (duration === null || duration < outroStart / fps || duration > totalFrames / fps) {
    const measured = duration === null ? 'Narration is unavailable.' : `Approved narration is ${duration.toFixed(2)} s.`;
    add('narration', `${measured} Approve a 58–60 second take and aim for 58 s so the branded outro plays on its own.`);
  }
  const last = content.scenes.at(-1);
  if (!last || last.from + last.frames !== content.narrationFrames) {
    add('narration', 'The scene sequence does not end at the measured narration frame.');
  }
  let sceneEnd = 0;
  for (const scene of content.scenes) {
    const name = `Scene ${scene.index + 1}`;
    const end = scene.from + scene.frames;
    if (scene.from > sceneEnd) add('gap', `${name} starts after a scene gap.`);
    if (scene.from < sceneEnd) add('overlap', `${name} overlaps a prior scene.`);
    if (end > totalFrames || scene.from < 0 || scene.frames < 1) add('bounds', `${name} is outside the 1,800-frame project.`);
    sceneEnd = Math.max(sceneEnd, end);
    if (isBrandingScene(content, scene.index)) continue;
    if (!scene.clips.length) add('missing', `${name} has no moving footage.`);
    let cursor = scene.from;
    let placedUntil = scene.from;
    for (const clip of [...scene.clips].sort((a, b) => a.from - b.from)) {
      const asset = assets.get(clip.asset);
      const clipEnd = clip.from + clip.frames;
      if (!asset) add('missing', `${name} has a clip that is missing or no longer approved.`);
      if (clip.from < scene.from || clipEnd > end || clip.frames < 1 || clip.trim < 0 ||
          (asset && clip.trim + clip.frames > sourceFrames(asset.duration))) {
        add('bounds', `${name} has a clip outside its scene or source bounds.`);
      }
      if (clip.from < placedUntil && clip.from >= scene.from) add('overlap', `${name} has overlapping clips at frame ${clip.from}.`);
      placedUntil = Math.max(placedUntil, clipEnd);
      if (!asset) continue;
      const playableEnd = Math.min(clipEnd, clip.from + sourceFrames(asset.duration) - clip.trim, end);
      if (playableEnd <= Math.max(scene.from, clip.from)) continue;
      if (clip.from > cursor && cursor < end) add('gap', `${name} has a footage gap at frames ${cursor}–${Math.min(end, clip.from) - 1}.`);
      cursor = Math.max(cursor, playableEnd);
    }
    if (cursor < end) add('gap', `${name} needs moving footage at frames ${cursor}–${end - 1}.`);
  }
  return issues;
}

export function projectTimeline(content: TimelineContent, assets: ReadonlyMap<string, MediaAsset>): DesignScene[] {
  // Invalid edits remain visible in the editor. Give the Design Studio player a bounded,
  // non-overlapping projection until the user resolves those diagnostics.
  let until = 0;
  return content.scenes.flatMap<DesignScene>((scene) => {
    const from = Math.max(scene.from, until, 0);
    const end = Math.min(totalFrames, scene.from + scene.frames);
    if (end <= from) return [];
    until = end;
    if (isBrandingScene(content, scene.index)) return [{ index: scene.index, from, frames: end - from, clips: [], branding: true }];
    let cursor = from;
    const clips = [...scene.clips].sort((a, b) => a.from - b.from).flatMap((clip) => {
      const asset = assets.get(clip.asset);
      if (!asset) return [];
      const clipFrom = Math.max(from, cursor, clip.from);
      const trim = clip.trim + clipFrom - clip.from;
      const frames = Math.min(end, clip.from + clip.frames, clipFrom + sourceFrames(asset.duration) - trim) - clipFrom;
      if (frames <= 0) return [];
      cursor = clipFrom + frames;
      return [{ id: asset.id, from: clipFrom, frames, trim, width: asset.width, height: asset.height,
        framing: clip.framing, provenance: provenance(asset) }];
    });
    return [{ index: scene.index, from, frames: end - from, clips, motion: scene.motion }];
  });
}
