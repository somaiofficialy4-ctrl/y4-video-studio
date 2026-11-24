import { createHash } from 'node:crypto';
import type { ScriptVersion } from '../../research-contracts.ts';
import { sections, wordCount } from '../../research-contracts.ts';
import type { MediaAsset, MediaScene, Orientation } from '../../media-contracts.ts';
import { englishVisuals, searchWords } from './search-terms.ts';

export function planScenes(script: ScriptVersion, duration: number): MediaScene[] {
  const texts = sections.flatMap((key) => {
    const text = script.narration[key].trim();
    if (key !== 'body' || wordCount(text) < 35) return [text];
    const sentences = text.split(/(?<=[.!?])\s+/);
    if (sentences.length < 2) return [text];
    const split = Math.ceil(sentences.length / 2);
    return [sentences.slice(0, split).join(' '), sentences.slice(split).join(' ')];
  }).filter(Boolean);
  const total = texts.reduce((sum, text) => sum + wordCount(text), 0);
  let start = 0;
  return texts.map((narration, index) => {
    const end = index === texts.length - 1 ? duration : start + duration * wordCount(narration) / total;
    const scene = { index, start, end, narration, landscape: null, portrait: null };
    start = end;
    return scene;
  });
}

export function sceneKey(scene: Pick<MediaScene, 'index' | 'narration'>) {
  return createHash('sha256').update(JSON.stringify([scene.index, scene.narration])).digest('hex');
}
export function matchScenes(scenes: MediaScene[], assets: MediaAsset[], topic: string): MediaScene[] {
  const used = new Map<string, number>();
  const projectTerms = new Set(searchWords(topic));
  const match = (scene: MediaScene, orientation: Orientation) => {
    const words = new Set(searchWords([scene.narration, ...englishVisuals(scene.narration)].join(' ')))
    const key = sceneKey(scene);
    const candidates = assets.flatMap((asset) => {
      if (asset.status !== 'approved' || asset.rights === 'unverified' ||
        (orientation === 'landscape' ? asset.width <= asset.height : asset.width >= asset.height)) return [];
      const terms = searchWords(asset.title + ' ' + (asset.source ?? ''));
      const targeted = asset.sceneTargets?.includes(key) ?? false;
      const score = (targeted ? 30 : 0) + terms.filter((term) => words.has(term)).length * 3 +
        (asset.footageKind === 'stock' ? 0 : terms.filter((term) => projectTerms.has(term)).length);
      // A clip shorter than the planned segment does not cover it.
      return score > 0 && asset.duration + 0.15 >= scene.end - scene.start
        ? [{ asset, score: score - (used.get(asset.id) ?? 0) * 2 }] : [];
    }).sort((a, b) => b.score - a.score);
    const selected = candidates[0]?.asset.id;
    if (selected) used.set(selected, (used.get(selected) ?? 0) + 1);
    return selected ?? null;
  };
  return scenes.map((scene) => ({ ...scene, landscape: match(scene, 'landscape'), portrait: match(scene, 'portrait') }));
}
