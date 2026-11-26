import { createHash } from 'node:crypto';
import { catalog } from '../../design/catalog.ts';
import type { DesignState, Format } from '../../design/contracts.ts';
import { outroStart } from '../../design/contracts.ts';
import { rankTemplates } from '../../design/recommendations.ts';
import { projectTemplate } from '../../design/segments.ts';
import type { SceneLook } from '../../director-contracts.ts';
import type { TimelineState } from '../../timeline/contracts.ts';
import { designsById, fonts, textAnimations, textDesigns, textEffects } from '../../typography/catalog.ts';
import { suggestTypography } from '../../typography/layout.ts';

export const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const entries = new Map(catalog.map((entry) => [entry.id, entry]));
const pick = <T,>(items: readonly T[], seed: number) => items[seed % items.length];
export function proposeLooks(timeline: TimelineState, design: DesignState, format: Format,
  favorites: readonly SceneLook['template'][], recent: readonly SceneLook['template'][], rejected: readonly string[] = []) {
  const result: SceneLook[] = [];
  const scenes = timeline.content?.scenes ?? [];
  const used = new Set(scenes.flatMap((scene) => scene.template ? [scene.template] : []));
  const beforeOutro = scenes.findLast(({ from }) => from < outroStart);
  const hasPostOutroCut = timeline.previewScenes.some((scene) => scene.from > outroStart && !scene.branding);
  const prior = new Set<string>();
  const fallback = projectTemplate(design);
  for (const scene of scenes) {
    const visual = timeline.previewScenes.find(({ index }) => index === scene.index);
    if (!visual || visual.branding || scene.from >= outroStart) continue;
    const ranked = rankTemplates({
      primary: fallback, reason: design.reason, topic: scene.narration, clips: visual.clips, format,
      favorites: favorites.filter((id) => id !== undefined), recent: recent.filter((id) => id !== undefined), compact: false, limit: catalog.length,
    });
    const chosen = ranked.find(({ id }) => !used.has(id) && !rejected.includes(id))?.id ?? fallback;
    const template = scene.template ?? (design.settings.template === 'automatic' ? chosen : fallback);
    used.add(template);
    const category = entries.get(template)?.category ?? '';
    const typographyId = suggestTypography(design.manifest.title, category, format === 'portrait', scene.narration);
    const direction = designsById.get(typographyId)!;
    const seed = Number.parseInt(digest([scene.narration, format]).slice(0, 8), 16);
    const alternatives = (textDesigns.filter((item) => item.category === direction.category && !prior.has(item.id)));
    const style = alternatives.length ? pick(alternatives, seed) : direction;
    const compact = design.manifest.title.length >= 50 || format === 'portrait';
    const face = fonts.reduce<{ id: string; score: number }>((best, font, index) => {
      const affinity = font.category === style.category ? 32 : 0;
      const width = compact ? Math.min(24, Math.max(0, (790 - font.widths[77]) / 10)) : 0;
      const variety = ((seed ^ Math.imul(index + 1, 2654435761)) >>> 0) % 52;
      const score = affinity + width + variety;
      return score > best.score ? { id: font.id, score } : best;
    }, { id: style.font, score: -1 });
    prior.add(style.id);
    const look: SceneLook = { scene: scene.index };
    if (!scene.template && design.settings.template === 'automatic' && !(hasPostOutroCut && scene === beforeOutro)) look.template = template;
    if (!scene.typography && !design.settings.typography) look.typography = {
      design: style.id, font: face.id,
      animation: pick(textAnimations, seed >>> 4).id, effect: pick(textEffects, seed >>> 9).id,
    };
    if (look.template || look.typography) result.push(look);
  }
  return result;
}
