import { createHash } from 'node:crypto';
import type { ScriptVersion } from '../../research-contracts.ts';
import { sections, wordCount } from '../../research-contracts.ts';
import { isFollowMe, maxSceneClips, type MediaAsset, type SceneClip, type SceneTiming } from '../../media-contracts.ts';
import { conflictingFootage, footageExclusion, englishVisuals, namedProducts, sceneProducts, sceneFootageQueries, searchRelevance, cleanTitle, searchWords } from './search-terms.ts';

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
    const scene = { index, start, end, narration,
      ...(index === texts.length - 1 && isFollowMe(narration) ? { branding: true } : {}) };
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

export function sceneMatchScore(narration: string, evidenceText: string): number {
  if (footageExclusion(evidenceText, undefined, narration)) return 0;
  const products = sceneProducts(narration).map((name) => name.toLowerCase());
  if ((products.length || englishVisuals(narration).length) && conflictingFootage(narration, evidenceText)) return 0;
  const explicitAI = /\b(?:ai|artificial intelligence|caqliga macmalka|garaadka macmalka|sirdoonka macmalka)\b/i.test(narration);
  const ambiguousGemini = /\b(?:constellation|zodiac|horoscope|nasa|astronaut)\b/i;
  if (products.some((name) => name.includes('gemini')) && ambiguousGemini.test(evidenceText) && !ambiguousGemini.test(narration)) return 0;
  const suppliedProducts = namedProducts(evidenceText).map((name) => name.toLowerCase());
  const words = new Set(terms(narration));
  const product = products.some((name) =>
    searchRelevance(cleanTitle(evidenceText), { text: name, kind: 'exact', product: name }, narration)?.product);
  if (products.length && suppliedProducts.length && !product) return 0;
  const suppliedVisuals = englishVisuals(evidenceText);
  const visualMatches = englishVisuals(narration).filter((phrase) =>
    (phrase !== 'business' || !products.length) && (phrase !== 'artificial intelligence' || !products.length || explicitAI) &&
    (suppliedVisuals.includes(phrase) || searchRelevance(cleanTitle(evidenceText), { text: phrase, kind: 'broader' }, narration)));
  const overlap = terms(evidenceText).filter((word) => words.has(word)).length;
  if (!product && !visualMatches.length && overlap < 2) return 0;
  return (product ? 20 : 0) + visualMatches.reduce((sum, phrase) =>
    sum + (phrase === 'artificial intelligence' ? 2 : 5), 0) + overlap;
}

export function suggestClips(scene: SceneTiming, assets: MediaAsset[], used: ReadonlySet<string> = new Set(), topic = ''): SceneClip[] {
  if (scene.branding) return [];
  const required = sceneFootageQueries(scene.narration, topic).find(({ kind }) => kind === 'exact')?.product;
  const candidates = assets.flatMap((asset) => {
    if (!eligibleClip(asset)) return [];
    const evidence = [asset.title, asset.description].filter(Boolean).join(' ');
    if (asset.flow) return !footageExclusion(evidence, undefined, scene.narration) &&
      asset.flow.sceneKey === sceneKey(scene) ? [{ asset, score: -1 }] : [];
    const isRecording = asset.footageKind === 'official-recording' || asset.footageKind === 'authorized-promo' || asset.kind === 'recording';
    if (footageExclusion(evidence, isRecording ? undefined : required, scene.narration)) return [];
    const relevance = sceneMatchScore(required ? scene.narration + ' ' + required : scene.narration,
      evidence + (required && isRecording ? ' interface screen recording' : ''));
    if (!relevance) return [];
    const priority = asset.footageKind === 'official-recording' || asset.footageKind === 'authorized-promo' ? 60 :
      asset.footageKind === 'product-demo' ? 40 : asset.footageKind === 'product-related' ? 15 : 0;
    const score = relevance + priority - (used.has(asset.id) ? 18 : 0) + (asset.sceneTargets?.includes(sceneKey(scene)) ? 3 : 0);
    return [{ asset, score }];
  }).sort((a, b) => b.score - a.score || b.asset.duration - a.asset.duration || a.asset.id.localeCompare(b.asset.id));
  let remaining = scene.end - scene.start;
  const selected = [];
  const seen = new Set<string>();
  for (const { asset } of candidates) {
    if (remaining <= 0.000001 || selected.length >= maxSceneClips) break;
    const label = cleanTitle(asset.title);
    if (seen.has(label) || (asset.source && seen.has(asset.source))) continue;
    seen.add(label);
    if (asset.source) seen.add(asset.source);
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
