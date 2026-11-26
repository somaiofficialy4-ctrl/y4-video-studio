import { hyperframesEditions, remotionEditions } from '../design/catalog-editions.ts';
import { categories } from '../design/catalog.ts';
import type { Engine } from '../design/catalog.ts';

function editions(engine: Engine, entries: typeof remotionEditions | typeof hyperframesEditions, seen: Set<string>) {
  return categories.flatMap((category) => {
    const layouts = [];
    for (const { id, recipe } of entries) {
      if (recipe.category !== category) continue;
      const key = JSON.stringify([recipe.landscape, recipe.portrait, recipe.frame, recipe.motif]);
      if (seen.has(key)) continue;
      seen.add(key);
      layouts.push({ id, engine, ...recipe });
      if (layouts.length === 6) break;
    }
    return layouts;
  });
}

const seen = new Set<string>();
export const thumbnailCatalog = [
  ...editions('Remotion', remotionEditions, seen), ...editions('HyperFrames', hyperframesEditions, seen),
];
export const thumbnailById = new Map(thumbnailCatalog.map((entry) => [entry.id as string, entry]));
export const thumbnailSize = { landscape: { width: 1280, height: 720 }, portrait: { width: 1080, height: 1920 } };
