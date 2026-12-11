import { fps } from '../../design/contracts.ts';
import type { MediaAsset, SceneClip, SceneTiming } from '../../media-contracts.ts';
import { footageFeatures } from './search-terms.ts';

// Keep independent actions in spoken order. No transcription or invented word timestamps.
export function actionOrder(scene: SceneTiming, ranked: MediaAsset[]) {
  const actions = scene.narration.split(/(?:[,.!?;]+|\b(?:iyo|kadib|markaas)\b)/i)
    .map((part) => ({ features: footageFeatures(part), words: part.trim().split(/\s+/).length }))
    .filter(({ features }) => features.length);
  const weights = new Map<string, number>();
  if (actions.length > 1 && scene.end - scene.start >= 4) {
    const evidence = ranked.map((asset) => ({ asset, features: footageFeatures(asset.title + ' ' + (asset.description ?? '')) }));
    for (const action of actions) {
      const match = evidence.find(({ features }) => action.features.some((feature) => features.includes(feature)));
      if (match) weights.set(match.asset.id, (weights.get(match.asset.id) ?? 0) + action.words);
      if (weights.size >= Math.min(4, Math.floor((scene.end - scene.start) / 2))) break;
    }
  }
  return weights.size > 1 ? weights : new Map<string, number>();
}

export const usableFrames = (asset: MediaAsset) => Math.floor(asset.duration * fps + 0.001);

function detail(asset: MediaAsset) {
  return asset.kind === 'recording' || asset.footageKind === 'product-demo' ||
    /\b(?:screen recording|interface|walkthrough|tutorial|demo)\b/i.test(asset.title);
}

export function automaticCuts(scene: SceneTiming, assets: MediaAsset[], weights: Map<string, number>): SceneClip[] {
  const start = Math.round(scene.start * fps);
  const end = Math.round(scene.end * fps);
  let remaining = end - start;
  const mean = [...weights.values()].reduce((sum, n) => sum + n, 0) / weights.size || 1;
  const cuts = assets.map((asset) => ({
    asset, frames: 0, capacity: usableFrames(asset),
    weight: Math.max(.65, Math.min(1.6, (weights.get(asset.id) ?? mean) / mean)),
  }));
  // Fill constrained sources first. Redistribute their unfilled share without
  // changing the playback order, then give the last shot the rounding remainder.
  const constrained = [...cuts].sort((a, b) => a.capacity / a.weight - b.capacity / b.weight);
  let weight = cuts.reduce((sum, cut) => sum + cut.weight, 0);
  for (const cut of constrained) {
    cut.frames = Math.min(cut.capacity, Math.round(remaining * cut.weight / weight));
    weight -= cut.weight;
    remaining -= cut.frames;
  }
  let cursor = start;
  return cuts.flatMap(({ asset, frames, capacity }) => {
    if (frames < 1) return [];
    const screen = detail(asset);
    const fit = (target: number) => {
      const ratio = asset.width / asset.height / target;
      return Math.min(ratio, 1 / ratio) >= (screen ? .99 : .78) ? 'cover' as const : 'contain' as const;
    };
    // Retain the opening interaction in recordings. Center other excerpts in
    // the usable footage to avoid leading and trailing handles.
    const trim = screen || asset.flow ? 0 : Math.floor((capacity - frames) / 2);
    const left = scene.start + (cursor - start) / fps;
    cursor += frames;
    const duration = Math.min(cursor === end ? scene.end - left : frames / fps, asset.duration - trim / fps);
    return [{ assetId: asset.id, sourceIn: trim / fps, duration, cutFrames: frames, edit: screen ? 'detail' as const : 'motion' as const,
      framing: { landscape: fit(16 / 9), portrait: fit(9 / 16) } }];
  });
}
