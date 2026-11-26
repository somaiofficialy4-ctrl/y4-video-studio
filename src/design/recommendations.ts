import { catalog, type TemplateId } from './catalog.ts';
import type { DesignClip, Format } from './contracts.ts';

export function rankTemplates({ primary, reason, clips, format, recent, favorites, compact = true }: {
  primary: TemplateId; reason: string; clips: readonly Pick<DesignClip, 'width' | 'height' | 'provenance'>[];
  format: Format; recent: readonly TemplateId[]; favorites: readonly TemplateId[]; compact?: boolean;
}) {
  const ratio = format === 'landscape' ? 16 / 9 : 9 / 16;
  const matching = clips.some(({ width, height }) => Math.min(width / height / ratio, ratio / (width / height)) >= 0.75);
  const interfaceClips = clips.some(({ provenance }) => provenance === 'Website recording' || provenance === 'Product footage');
  return catalog.map((entry) => {
    const reasons: string[] = [];
    let score = 0;
    if (entry.id === primary) { score += 24; reasons.push(reason); }
    if (entry.category === 'Website Demonstration' && interfaceClips) {
      score += 11;
      reasons.push('Browser framing suits the assigned interface footage.');
    }
    if (matching && ['demo', 'showcase'].includes(entry.id)) {
      score += 5;
      reasons.push('The assigned footage fits this orientation’s video frame.');
    }
    if (compact && entry.engine === 'Remotion') {
      score += 3;
      reasons.push('Supports live playback for a whole-video design.');
    }
    if (favorites.includes(entry.id)) { score += 4; reasons.push('Saved in your favorites.'); }
    if (recent.includes(entry.id)) score -= Math.max(1, 6 - recent.indexOf(entry.id));
    return { id: entry.id, score, reason: reasons.join(' ') || 'An alternative from the local template gallery.' };
  }).sort((left, right) => right.score - left.score || left.id.localeCompare(right.id)).slice(0, 3);
}
