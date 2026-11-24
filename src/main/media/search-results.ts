import type { FootageKind, MediaCandidate } from '../../media-contracts.ts';
import { cleanTitle, searchRelevance, type FootageQuery } from './search-terms.ts';

export interface ProviderResults {
  items: MediaCandidate[];
  received: number;
  rejected: Record<string, number>;
}
export function reject(rejected: Record<string, number>, reason: string): [] {
  rejected[reason] = (rejected[reason] ?? 0) + 1;
  return [];
}
export function rankFootage(result: ProviderResults, query: FootageQuery, duration: number) {
  const rejected = { ...result.rejected };
  const rejectedClips: { title: string; reason: string }[] = [];
  const rejectClip = (item: MediaCandidate, reason: string) => {
    rejectedClips.push({ title: item.title, reason });
    return reject(rejected, reason);
  };
  const items = result.items.flatMap((item) => {
    if (item.duration !== undefined && item.duration + 0.15 < duration) return rejectClip(item, 'Shorter than the scene');
    const evidence = cleanTitle(item.title + ' ' + (item.description ?? ''));
    const score = searchRelevance(evidence, query);
    if (!score) return rejectClip(item, query.kind === 'exact' ? 'Exact product absent from metadata' : 'No matching visual keywords');
    const kind: FootageKind = score.demo ? 'product-demo' : score.product ? 'product-related' : 'stock';
    return [{ item: { ...item, footageKind: kind }, score: score.matches + (score.demo ? 20 : 0) }];
  }).sort((a, b) => b.score - a.score).map(({ item }) => item);
  return { ...result, items, rejected, rejectedClips };
}
