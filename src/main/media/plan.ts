import { createHash } from 'node:crypto';
import type { ScriptVersion } from '../../research-contracts.ts';
import { sections, wordCount } from '../../research-contracts.ts';
import { maxSceneClips, type MediaAsset, type SceneClip, type SceneTiming } from '../../media-contracts.ts';
import { englishVisuals, namedProducts, searchWords } from './search-terms.ts';

export function planScenes(script: ScriptVersion, duration: number): SceneTiming[] {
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
    const scene = { index, start, end, narration };
    start = end;
    return scene;
  });
}

export function sceneKey(scene: Pick<SceneTiming, 'index' | 'narration'>) {
  return createHash('sha256').update(JSON.stringify([scene.index, scene.narration])).digest('hex');
}
export function eligibleClip(asset: MediaAsset): boolean {
  return asset.status === 'approved' && asset.rights !== 'unverified' &&
    Number.isFinite(asset.duration) && asset.duration >= 1 && asset.width > 0 && asset.height > 0;
}

const generic = new Set(['background', 'abstract', 'demo', 'tutorial', 'clip', 'screen', 'generation',
  'interface', 'recording', 'technology', 'software', 'stock', 'computer']);
const terms = (text: string) => searchWords(text).filter((term) => !generic.has(term) && !/^\d+$/.test(term));

export function suggestClips(scene: SceneTiming, assets: MediaAsset[]): SceneClip[] {
  const products = namedProducts(scene.narration).map((name) => name.toLowerCase());
  const visuals = englishVisuals(scene.narration);
  const narration = new Set(terms(scene.narration));
  const candidates = assets.flatMap((asset) => {
    if (!eligibleClip(asset)) return [];
    const text = [asset.title, asset.description].filter(Boolean).join(' ');
    const assetProducts = namedProducts(text).map((name) => name.toLowerCase());
    const evidence = new Set(searchWords(text));
    const product = products.some((name) => assetProducts.some((candidate) =>
      name === candidate || name === 'google ' + candidate || candidate === 'google ' + name));
    const visualMatches = visuals.filter((phrase) => searchWords(phrase).every((word) => evidence.has(word)));
    const overlap = terms(text).filter((word) => narration.has(word)).length;
    // A scene search can rank a match higher, but broad search fallbacks cannot establish relevance.
    if (!product && ((products.length && assetProducts.length) || (!visualMatches.length && overlap < 2))) return [];
    const score = (product ? 20 : 0) + visualMatches.reduce((sum, phrase) =>
      sum + (phrase === 'artificial intelligence' ? 2 : 5), 0) + overlap +
      (asset.sceneTargets?.includes(sceneKey(scene)) ? 3 : 0);
    return [{ asset, score }];
  }).sort((a, b) => b.score - a.score || b.asset.duration - a.asset.duration || a.asset.id.localeCompare(b.asset.id));
  let remaining = scene.end - scene.start;
  const selected = [];
  for (const { asset } of candidates.slice(0, maxSceneClips)) {
    if (remaining <= 0.000001) break;
    selected.push(asset);
    remaining -= asset.duration;
  }
  return fitClips(scene, selected);
}

function framing(asset: MediaAsset, target: number) {
  const aspect = asset.width / asset.height;
  // Fit mismatched footage inside the frame when a center crop would hide substantial content.
  return Math.min(aspect / target, target / aspect) >= 0.75 ? 'cover' : 'contain';
}

export function fitClips(scene: SceneTiming, assets: MediaAsset[]): SceneClip[] {
  // Redistribute the time left by short clips across longer clips to avoid a tiny final cut.
  let remaining = scene.end - scene.start;
  const byLength = [...assets].sort((a, b) => a.duration - b.duration);
  const durations = new Map(byLength.map((asset, index) => {
    const duration = Math.min(asset.duration, remaining / (byLength.length - index));
    remaining -= duration;
    return [asset.id, duration];
  }));
  return assets.map((asset) => ({
    assetId: asset.id, sourceIn: 0, duration: durations.get(asset.id)!,
    framing: { landscape: framing(asset, 16 / 9), portrait: framing(asset, 9 / 16) },
  }));
}
