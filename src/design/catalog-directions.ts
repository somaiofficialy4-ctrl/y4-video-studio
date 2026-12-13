import { editionLayouts } from './edition-layouts.ts';
import type { DesignCategory } from './catalog.ts';
import type { EditorialRecipe } from './editorial-recipes.ts';
import type { Format } from './contracts.ts';

type Rect = EditorialRecipe['landscape'][number];
type Layout = EditorialRecipe['landscape'];

interface Direction {
  name: string;
  layout: number;
  style: Pick<EditorialRecipe, 'motif' | 'frame' | 'reveal' | 'treatment'>;
}

const directions: readonly Direction[] = [
  { name: 'Lead Column', layout: 0, style: { motif: 'folio', frame: 'flat', reveal: 'rise', treatment: 'report' } },
  { name: 'Screen Desk', layout: 1, style: { motif: 'index', frame: 'browser', reveal: 'sweep', treatment: 'technical' } },
  { name: 'Film Window', layout: 2, style: { motif: 'aperture', frame: 'film', reveal: 'shutter', treatment: 'feature' } },
  { name: 'Side Notes', layout: 3, style: { motif: 'sequence', frame: 'inset', reveal: 'lateral', treatment: 'report' } },
  { name: 'Focus Sheet', layout: 4, style: { motif: 'focus', frame: 'flat', reveal: 'still', treatment: 'quiet' } },
  { name: 'Layer Study', layout: 5, style: { motif: 'stack', frame: 'glass', reveal: 'depth', treatment: 'feature' } },
  { name: 'Progress Strip', layout: 6, style: { motif: 'timeline', frame: 'flat', reveal: 'lateral', treatment: 'technical' } },
  { name: 'Pocket Edition', layout: 7, style: { motif: 'route', frame: 'device', reveal: 'rise', treatment: 'report' } },
  { name: 'Contrast Board', layout: 8, style: { motif: 'compare', frame: 'inset', reveal: 'shutter', treatment: 'technical' } },
  { name: 'Signal Panel', layout: 9, style: { motif: 'signal', frame: 'glass', reveal: 'sweep', treatment: 'technical' } },
  { name: 'Picture Essay', layout: 10, style: { motif: 'folio', frame: 'film', reveal: 'depth', treatment: 'quiet' } },
  { name: 'Reference Card', layout: 11, style: { motif: 'brackets', frame: 'browser', reveal: 'lateral', treatment: 'report' } },
  { name: 'Scene Atlas', layout: 12, style: { motif: 'timeline', frame: 'inset', reveal: 'rise', treatment: 'feature' } },
  { name: 'Split Screen', layout: 13, style: { motif: 'compare', frame: 'flat', reveal: 'sweep', treatment: 'quiet' } },
  { name: 'Detail View', layout: 7, style: { motif: 'brackets', frame: 'device', reveal: 'depth', treatment: 'technical' } },
  { name: 'Process Map', layout: 4, style: { motif: 'route', frame: 'browser', reveal: 'lateral', treatment: 'technical' } },
  { name: 'Chapter Board', layout: 3, style: { motif: 'sequence', frame: 'glass', reveal: 'shutter', treatment: 'feature' } },
  { name: 'Contact Sheet', layout: 10, style: { motif: 'index', frame: 'film', reveal: 'rise', treatment: 'report' } },
  { name: 'Projection', layout: 2, style: { motif: 'stack', frame: 'glass', reveal: 'depth', treatment: 'technical' } },
  { name: 'Open Frame', layout: 6, style: { motif: 'aperture', frame: 'flat', reveal: 'still', treatment: 'quiet' } },
];

// Each orientation chooses the placement of the footage, headline, and scene graphic independently.
const compositions: readonly Record<Format, Layout>[] = [
  { landscape: [[39,14,55,72],[6,21,29,39],[6,66,29,18]], portrait: [[6,36,88,39],[8,12,84,21],[8,80,84,10]] },
  { landscape: [[6,13,60,71],[70,27,24,43],[8,88,84,6]], portrait: [[6,16,88,45],[8,67,84,22],[8,90,84,5]] },
  { landscape: [[6,34,88,45],[12,10,76,21],[12,84,76,9]], portrait: [[5,42,90,34],[10,13,80,23],[12,81,76,12]] },
  { landscape: [[6,33,71,57],[6,10,88,20],[81,39,13,47]], portrait: [[6,32,69,48],[7,10,87,19],[79,37,15,40]] },
  { landscape: [[37,16,57,68],[6,16,27,33],[6,55,27,28]], portrait: [[9,44,82,46],[9,12,82,20],[9,35,82,6]] },
  { landscape: [[17,13,77,58],[16,75,78,19],[5,18,9,48]], portrait: [[14,18,80,46],[8,69,84,23],[5,20,6,42]] },
  { landscape: [[6,13,55,73],[65,15,29,43],[65,63,29,21]], portrait: [[8,16,84,41],[8,63,84,20],[8,87,84,7]] },
  { landscape: [[45,10,26,81],[6,24,34,45],[76,20,18,61]], portrait: [[26,38,48,52],[8,11,84,22],[79,46,14,38]] },
  { landscape: [[7,36,55,55],[6,11,88,21],[66,36,28,55]], portrait: [[7,33,86,38],[7,10,86,20],[7,76,86,17]] },
  { landscape: [[44,32,50,59],[6,32,34,52],[6,12,88,16]], portrait: [[8,49,84,43],[8,24,84,21],[8,12,84,8]] },
  { landscape: [[6,12,88,56],[6,72,62,22],[72,72,22,19]], portrait: [[6,14,88,48],[6,66,62,27],[72,68,22,23]] },
  { landscape: [[37,10,57,80],[6,37,27,45],[6,13,27,19]], portrait: [[8,38,84,37],[8,77,84,18],[8,13,84,20]] },
  { landscape: [[6,25,56,65],[66,11,28,43],[66,59,28,31]], portrait: [[8,35,84,42],[8,10,84,20],[8,82,84,10]] },
  { landscape: [[53,11,41,75],[6,18,42,52],[6,75,42,15]], portrait: [[8,11,84,49],[8,72,84,22],[8,63,84,6]] },
];

export type FootageShape = 'wide' | 'tall' | 'balanced';
type Alignment = 'left' | 'right';
type Graphic = EditorialRecipe['motif'];

function directionLayout(direction: Direction, format: Format, alignment: Alignment, shape: FootageShape, crop: number): Layout {
  const [screen, headline, graphic] = compositions[direction.layout][format];
  const [x, y, width, height] = screen;
  // Keep screenshot-oriented footage tall and archive/cinema footage wide within its reserved region.
  const w = (shape === 'tall' ? Math.min(width, format === 'portrait' ? 56 : 34) : width) - crop;
  const h = shape === 'wide' ? Math.min(height, format === 'portrait' ? 36 : 61) : height;
  const stage: Rect = [x + Math.floor((width - w) / 2), y + Math.floor((height - h) / 2), w, h];
  const align = ([left, top, span, depth]: Rect): Rect =>
    [alignment === 'right' ? 100 - left - span : left, top + (alignment === 'right' ? 1 : 0), span, depth];
  return [align(stage), align(headline), align(graphic)];
}

export interface CategoryBrief {
  name: string;
  category: DesignCategory;
  label: string;
  inset: number;
  remotion: number;
  hyperframes: number;
  shape: FootageShape;
  motif: Graphic;
  // Order the 20 directions for editorial fit. Both engines use the same brief with separate compositions.
  first: number;
  next: number;
}

export function authorCategory<C extends CategoryBrief, E extends 'rm' | 'hf'>(brief: C, engine: E) {
  const count = 20 - (engine === 'rm' ? brief.remotion : brief.hyperframes);
  return Array.from({ length: count }, (_, slot) => {
    const direction = directions[(brief.first + slot * brief.next + (engine === 'hf' ? 7 : 0)) % directions.length];
    const alignment = engine === 'hf' ? 'right' : 'left';
    const id = `${engine}-edition-${brief.category.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')}-${slot + 1}` as const;
    return {
      id,
      recipe: {
        name: `${brief.name} · ${direction.name}`, category: brief.category as C['category'], label: brief.label,
        ...direction.style,
        chapterMotif: brief.motif,
        landscape: directionLayout(direction, 'landscape', alignment, brief.shape, brief.inset),
        portrait: directionLayout(direction, 'portrait', alignment, brief.shape, brief.inset),
        ...editionLayouts.get(id),
      } satisfies EditorialRecipe,
    };
  });
}
