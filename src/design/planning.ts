import type { Project } from '../contracts.ts';
import type { MediaScene, MediaState, MediaAsset } from '../media-contracts.ts';
import { fps, type DesignScene, type DesignClip, type Template } from './contracts.ts';

import { narrationTimingIssue } from './timing.ts';

export function recommend(project: Pick<Project, 'category' | 'title' | 'notes'>, narration: string, assets: MediaAsset[]) {
  const topic = `${project.title} ${project.notes} ${narration}`;
  const result = (template: Template, reason: string) => ({ template, reason });
  if (/\b(?:vs\.?|versus|comparison|compare|isbarbardhig|barbardhig)\b/i.test(topic)) {
    return result('comparison', 'The brief or narration compares alternatives.');
  }
  if (project.category === 'Cybersecurity' || /\b(?:phishing|ransomware|breach|malware|vulnerability|cve-\d+)\b/i.test(topic)) {
    return result('alert', 'The topic covers a security risk.');
  }
  if (/\b(?:news|breaking|released|launches|announced|wararka|war cusub)\b/i.test(topic)) {
    return result('news', 'The brief or narration describes a news event.');
  }
  if (assets.some(({ kind, footageKind }) => kind === 'recording' || footageKind === 'product-demo') ||
    /\b(?:tutorial|walkthrough|how to use|step by step|sida loo)\b/i.test(topic)) {
    return result('demo', 'The project has demonstration footage or step-by-step narration.');
  }
  if (project.category === 'AI' || /\b(?:ai|gemini|chatgpt|caqliga macmalka)\b/i.test(topic)) {
    return result('showcase', 'The topic introduces an AI product or capability.');
  }
  return result('explainer', 'The topic is best presented as a visual explanation.');
}

export function provenance(asset: MediaAsset): DesignClip['provenance'] {
  if (asset.flow || asset.kind === 'generated') return 'AI illustration';
  if (asset.kind === 'recording') return 'Website recording';
  if (asset.footageKind === 'product-demo' || asset.footageKind === 'authorized-promo') return 'Product footage';
  if (asset.footageKind === 'stock' || asset.provider) return 'Stock footage';
  return 'Approved footage';
}

const frame = (seconds: number) => Math.round(seconds * fps);
const durationLabel = (frames: number) => (frames / fps).toFixed(2);

function sequenceScene(scene: MediaScene, assets: Map<string, MediaAsset>, issues: string[]): DesignScene {
  let cursor = scene.start;
  const from = frame(scene.start);
  const end = frame(scene.end);
  if (scene.branding) return { index: scene.index, from, frames: Math.max(0, end - from), clips: [], branding: true };
  const clips: DesignClip[] = [];
  let nextFrame = from;
  for (const clip of scene.clips) {
    const asset = assets.get(clip.assetId);
    const start = nextFrame;
    cursor += clip.duration;
    // Rounding a fractional scene start again after adding a whole-frame cut
    // can move a half-frame tie by one frame. Keep planned cuts in frame space.
    nextFrame = Math.min(end, clip.cutFrames === undefined ? frame(cursor) : start + clip.cutFrames);
    const frames = nextFrame - start;
    if (frames <= 0) continue;
    if (!asset || clip.sourceIn < 0 || clip.sourceIn + clip.duration > asset.duration + 0.001 ||
        (clip.edit && frame(clip.sourceIn) + frames > Math.floor(asset.duration * fps + .001))) {
      issues.push(`Scene ${scene.index + 1} has unavailable approved moving footage.`);
      continue;
    }
    clips.push({ id: asset.id, from: start, frames, trim: frame(clip.sourceIn),
      width: asset.width, height: asset.height, framing: clip.framing, ...(clip.edit ? { edit: clip.edit } : {}), provenance: provenance(asset) });
  }
  const missing = end - from - clips.reduce((sum, clip) => sum + clip.frames, 0);
  if (missing > 0) issues.push(`Scene ${scene.index + 1} needs ${durationLabel(missing)} s more approved moving footage.`);
  return { index: scene.index, from, frames: Math.max(0, end - from), clips };
}

export function sequenceStoryboard(media: MediaState) {
  const issues: string[] = [];
  const narrationSeconds = media.voiceDuration ?? 0;
  const narrationFrames = frame(narrationSeconds);
  if (!media.voice) issues.push('Approve the current narration.');
  else {
    const issue = narrationTimingIssue(media.voiceDuration);
    if (issue) issues.push(issue);
  }
  if (media.voice && !media.scenes.length) issues.push('Plan and assign moving footage in Storyboard.');
  const approved = new Set(media.assignable);
  const assets = new Map(media.assets.filter((asset) => asset.status === 'approved' && approved.has(asset.id)).map((asset) => [asset.id, asset]));
  const scenes = media.scenes.map((scene) => sequenceScene(scene, assets, issues));
  if (scenes.length && (scenes.some((scene, index) =>
    scene.frames < 1 || scene.from !== (index ? scenes[index - 1].from + scenes[index - 1].frames : 0)) ||
    scenes.at(-1)!.from + scenes.at(-1)!.frames !== narrationFrames)) {
    issues.push('Replan the Storyboard so consecutive scenes cover the full approved narration.');
  }
  return { scenes, issues, narrationFrames, assets: [...assets.values()] };
}
