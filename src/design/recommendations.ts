import { catalog, type DesignCategory, type TemplateId } from './catalog.ts';
import type { DesignClip, Format } from './contracts.ts';

const editorialCues: { category: DesignCategory; terms: RegExp; reason: string }[] = [
  { category: 'Programming and Development', terms: /\b(?:programming|coding|terminal|git|python|javascript|barnaamij-samaynta)\b/i,
    reason: 'The script describes code or a development workflow.' },
  { category: 'Technology History', terms: /\b(?:history|historical|chronology|evolution|taariikh|taariikhda)\b/i,
    reason: 'Chapter markers help follow this historical sequence.' },
  { category: 'Documentary Technology', terms: /\b(?:documentary|archive|archival|retrospective|dokumentari)\b/i,
    reason: 'A wide film panel suits archive and documentary footage.' },
  { category: 'Mobile App Showcase', terms: /\b(?:mobile|smartphone|android|ios|iphone|mobilka)\b/i,
    reason: 'A device frame suits the mobile app discussed in the script.' },
];

export function rankTemplates({ primary, reason, clips, format, recent, favorites, topic = '', compact = true, limit = 3 }: {
  primary: TemplateId; reason: string; clips: readonly Pick<DesignClip, 'width' | 'height' | 'provenance'>[];
  format: Format; topic?: string; recent: readonly TemplateId[]; favorites: readonly TemplateId[]; compact?: boolean; limit?: number;
}) {
  const ratio = format === 'landscape' ? 16 / 9 : 9 / 16;
  const matching = clips.some(({ width, height }) => Math.min(width / height / ratio, ratio / (width / height)) >= 0.75);
  const interfaceClips = clips.some(({ provenance }) => provenance === 'Website recording' || provenance === 'Product footage');
  return catalog.map((entry) => {
    const reasons: string[] = [];
    let score = 0;
    if (entry.id === primary) { score += 24; reasons.push(reason); }
    const cue = editorialCues.find(({ category, terms }) => category === entry.category && terms.test(topic));
    if (cue) { score += 23; reasons.push(cue.reason); }
    if (entry.category === 'Mobile App Showcase' && clips.some(({ width, height }) => height > width)) {
      score += 8;
      reasons.push('Tall moving footage fits the phone frame.');
    }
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
    if (recent.includes(entry.id)) score -= Math.max(2, 14 - recent.indexOf(entry.id));
    return { id: entry.id, score, reason: reasons.join(' ') || 'An alternative from the local template gallery.' };
  }).sort((left, right) => right.score - left.score || left.id.localeCompare(right.id)).slice(0, limit);
}
