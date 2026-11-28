import { sceneMatchScore } from './plan.ts';
import type { FootageKind, MediaCandidate } from '../../media-contracts.ts';
import { cleanTitle, footageExclusion, searchRelevance, type FootageQuery } from './search-terms.ts';

export interface ProviderResults {
  items: MediaCandidate[];
  received: number;
  rejected: Record<string, number>;
}
export function reject(rejected: Record<string, number>, reason: string): [] {
  rejected[reason] = (rejected[reason] ?? 0) + 1;
  return [];
}
export function rankFootage(result: ProviderResults, query: FootageQuery, duration: number, scene = '') {
  const rejected = { ...result.rejected };
  const rejectedClips: { title: string; reason: string }[] = [];
  const rejectClip = (item: MediaCandidate, reason: string) => {
    rejectedClips.push({ title: item.title, reason });
    return reject(rejected, reason);
  };
  const items = result.items.flatMap((item) => {
    const evidence = cleanTitle(item.title + ' ' + (item.description ?? ''));
    const exclusion = footageExclusion(evidence, query.product, query.text + ' ' + scene);
    if (exclusion) return rejectClip(item, exclusion);
    const score = searchRelevance(evidence, query, scene);
    if (!score) return rejectClip(item, query.kind === 'exact' ? 'Exact product absent from metadata' : 'Insufficient scene or visual relevance');
    const sceneScore = scene ? sceneMatchScore(scene, evidence) : 0;
    if (scene && query.kind !== 'manual' && !sceneScore) return rejectClip(item, 'Weak match for this scene');
    const kind: FootageKind = score.demo ? 'product-demo' : score.product ? 'product-related' : 'stock';
    return [{ item: { ...item, footageKind: kind, relevance: score.matches + Math.min(12, sceneScore) + (score.demo ? 30 : 0) + (duration > 0 && (item.duration ?? 0) >= duration ? 1 : 0) } }];
  }).sort((a, b) => b.item.relevance - a.item.relevance).map(({ item }) => item);
  const seen = new Set<string>();
  const uniqueItems = items.filter((item) => {
    const title = cleanTitle(item.title) + '|' + Math.sign((item.width ?? 0) - (item.height ?? 0));
    if (seen.has(title)) { rejectClip(item, 'Duplicate candidate title'); return false; }
    seen.add(title);
    return true;
  });
  return { ...result, items: uniqueItems, rejected, rejectedClips };
}

export const compareFootage = (a: MediaCandidate, b: MediaCandidate) => (b.relevance ?? 0) - (a.relevance ?? 0);
