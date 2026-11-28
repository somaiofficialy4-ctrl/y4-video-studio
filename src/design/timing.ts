import { narrationLimit, narrationMinimum } from '../voice-contracts.ts';
import { fps, outroStart, totalFrames, type DesignScene } from './contracts.ts';

export const outroFrames = totalFrames - outroStart;

export interface PreviewTiming {
  outroFrom: number;
  frames: number;
}

export function previewTiming(narrationSeconds: number | null, scenes: readonly DesignScene[]): PreviewTiming {
  const narrationEnd = Math.ceil((narrationSeconds ?? 0) * fps - 1e-8);
  const last = scenes.at(-1);
  const sceneEnd = scenes.reduce((end, scene) => Math.max(end, scene.from + scene.frames), 0);
  // A standalone spoken CTA already has a storyboard scene. Keep the audio intact and
  // use its planned boundary for branding, with at least two seconds of visible outro.
  const productionFloor = narrationTimingIssue(narrationSeconds) ? 0 : outroStart;
  const outroFrom = last?.branding ? last.from : Math.max(productionFloor, sceneEnd, narrationEnd);
  return { outroFrom, frames: Math.max(sceneEnd, narrationEnd, outroFrom + outroFrames) };
}

export function narrationTimingIssue(seconds: number | null) {
  if (seconds !== null && Number.isFinite(seconds) && seconds >= narrationMinimum && seconds <= narrationLimit) {
    return null;
  }
  const measured = seconds === null ? 'Narration is unavailable.' : `Approved narration is ${seconds.toFixed(2)} s.`;
  return `${measured} For a 60-second export, approve a 57.5–58 second take and replan its moving footage. The branded outro starts at 58 seconds and requires silence.`;
}

export function productionCoverageIssue(narrationSeconds: number, scenes: readonly DesignScene[]) {
  let sceneEnd = 0;
  for (const scene of scenes) {
    const end = scene.from + scene.frames;
    if (scene.from !== sceneEnd || scene.frames < 1 || end > totalFrames) {
      return 'Replan consecutive production scenes to fit the approved narration within 1,800 frames.';
    }
    if (scene.branding && scene === scenes.at(-1) && scene.clips.length === 0) {
      sceneEnd = end;
      continue;
    }
    const gap = `Scene ${scene.index + 1} needs continuous approved moving footage. Correct its gaps or clip timing.`;
    let clipEnd = scene.from;
    for (const clip of scene.clips) {
      if (clip.from !== clipEnd || clip.frames < 1 || clip.trim < 0 || clip.from + clip.frames > end) {
        return gap;
      }
      clipEnd += clip.frames;
    }
    if (clipEnd !== end) return gap;
    sceneEnd = end;
  }
  if (sceneEnd !== Math.round(narrationSeconds * fps)) {
    return 'Replan the scenes to cover the full approved narration.';
  }
  return null;
}
