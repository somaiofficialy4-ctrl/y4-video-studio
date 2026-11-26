import type { CSSProperties } from 'react';
import type { DesignSettings, Format } from './contracts.ts';
import type { EditorialRecipe } from './editorial-recipes.ts';
import { defaultStyle, fonts, sizedArea } from './style.ts';

type Box = readonly [number, number, number, number];
const place = ([x, y, w, h]: Box): CSSProperties => ({
  position: 'absolute', left: `${x}%`, top: `${y}%`, width: `${w}%`, height: `${h}%`,
});

const frameStyle = {
  flat: { radius: 7, bar: 0, border: '#bfced6', shadow: '' },
  browser: { radius: 18, bar: 45, border: '#83a5ba', shadow: '' },
  device: { radius: 48, bar: 33, border: '#10283e', shadow: '0 12px 20px #10283e38' },
  film: { radius: 4, bar: 12, border: '#10283e', shadow: '' },
  glass: { radius: 29, bar: 0, border: '#b3d3e1', shadow: '0 18px 32px #10283e30' },
  inset: { radius: 2, bar: 0, border: '#8aabbd', shadow: '0 7px 0 #b5ccda' },
} as const;

const treatments = {
  report: { font: 'system', weight: 820, spacing: '-.04em', lineHeight: 1.04 },
  technical: { font: 'mono', weight: 700, spacing: '-.055em', lineHeight: 1.08 },
  feature: { font: 'editorial', weight: 700, spacing: '-.045em', lineHeight: 1.04 },
  quiet: { font: 'system', weight: 570, spacing: '-.025em', lineHeight: 1.10 },
} as const;

export function editorialDefaults(recipe?: EditorialRecipe) {
  return recipe?.treatment ? { ...defaultStyle, font: treatments[recipe.treatment].font, background: 'white' as const } : defaultStyle;
}

export function editorialLayout(recipe: EditorialRecipe, format: Format, settings: DesignSettings, scale: number) {
  const [screen, title, graphic] = recipe[format];
  const custom = settings.style ?? defaultStyle;
  const frame = frameStyle[recipe.frame];
  const { x, y, w, h } = sizedArea({ x: screen[0], y: screen[1], w: screen[2], h: screen[3] }, custom.frameSize);
  const portrait = format === 'portrait';
  const nominal = portrait ? 59 : title[2] < 26 ? 59 : 76;
  const headlineSize = recipe.treatment && title[2] <= 34 ? Math.min(nominal, 57) : nominal;
  const footerTitle = title[3] <= 13;
  const treatment = recipe.treatment && treatments[recipe.treatment];
  const font = settings.style?.font ?? treatment?.font ?? (recipe.motif === 'folio' || recipe.frame === 'film' ? 'editorial' :
    recipe.motif === 'stack' ? 'mono' : 'system');
  return {
    screen: { x, y, w, h }, bar: frame.bar * scale,
    stage: { ...place([x, y, w, h]), background: '#10283e',
      borderRadius: (custom.radius ?? frame.radius) * scale, border: `${3 * scale}px solid ${frame.border}`,
      boxShadow: scale === 1 ? frame.shadow : undefined, overflow: 'hidden' } satisfies CSSProperties,
    headline: { ...place(title), overflow: 'hidden', color: '#10283e' } satisfies CSSProperties,
    label: { fontSize: (footerTitle ? 19 : 24) * scale, color: '#16573f', fontWeight: 750, letterSpacing: '.07em' } satisfies CSSProperties,
    title: { margin: `${5 * scale}px 0 0`, fontFamily: fonts[font],
      fontSize: Math.min(headlineSize, footerTitle ? 58 : headlineSize) * custom.textSize * scale / 100,
      wordSpacing: '.075em', fontWeight: treatment?.weight ?? 850, letterSpacing: treatment?.spacing ?? '-.038em',
      lineHeight: treatment?.lineHeight ?? 1.03, overflowWrap: 'anywhere' } satisfies CSSProperties,
    graphic: { ...place(graphic), overflow: 'hidden' } satisfies CSSProperties,
  };
}

export function editorialGraphic(recipe: EditorialRecipe, scene: number, count: number, accent: string, gradient: string,
  motif = recipe.motif) {
  const coordinate = (box: Box, rest: CSSProperties = {}) => ({ ...place(box), ...rest });
  const rule = (box: Box, background = accent) => coordinate(box, { background });
  const step = Math.min(scene, Math.max(0, count - 1));
  switch (motif) {
    case 'index':
      return Array.from({ length: 4 }, (_, i) => rule([3 + i * 24, 13, 18, 71], i === step % 4 ? accent : gradient));
    case 'compare':
      return [rule([4, 11, 42, 78], step % 2 ? gradient : accent), rule([53, 11, 42, 78], step % 2 ? accent : gradient),
        rule([47, 2, 3, 96], '#10283e')];
    case 'route':
      return [rule([5, 47, 88, 5], '#10283e'), ...[5, 42, 80].map((x, i) => coordinate([x, 25, 14, 48],
        { background: i === step % 3 ? accent : gradient, borderRadius: '42%' }))];
    case 'focus':
      return [coordinate([6, 9, 87, 82], { border: `3px solid ${accent}`, borderRadius: '22%' }),
        rule([46, 25, 7, 48], '#10283e'), rule([32, 45, 35, 7], '#10283e')];
    case 'folio':
      return [rule([4, 16, 90, 5], '#10283e'), rule([4, 38, 65, 11]), rule([4, 64, 82, 21], gradient)];
    case 'signal':
      return [rule([3, 8, 15, 84], '#177557'), rule([22, 13, 74, 21], gradient),
        rule([22, 43, 74, 17], accent), rule([22, 72, 50, 11], '#10283e')];
    case 'sequence':
      return [rule([8, 17, 4, 70], '#10283e'), ...[6, 35, 64].map((y, i) =>
        rule([19, y, 75, 22], i === step % 3 ? accent : gradient))];
    case 'aperture':
      return [0, 1, 2, 3, 4].map((i) => coordinate([4 + i * 19, 12, 15, 76], {
        background: i === step % 5 ? accent : gradient,
        clipPath: 'polygon(18% 0, 100% 0, 82% 100%, 0 100%)',
      }));
    case 'timeline': {
      const markers = Math.max(1, Math.min(count, 6));
      const active = Math.floor(step * markers / Math.max(count, 1));
      return [rule([4, 49, 92, 3], '#10283e'), ...Array.from({ length: markers }, (_, i) =>
        coordinate([4 + i * 92 / markers, i % 2 ? 47 : 20, 7, 32], {
          background: i === active ? accent : gradient, border: '1px solid #10283e', borderRadius: '35%',
        }))];
    }
    case 'brackets':
      return [coordinate([8, 12, 84, 76], { borderInline: `4px solid ${accent}` }),
        rule([16, 32, 68, 3], '#10283e'), rule([16 + step % 4 * 13, 49, 26, 32], gradient)];
    case 'stack':
      return [coordinate([6, 15, 71, 49], { background: gradient, transform: 'skewY(-10deg)' }),
        coordinate([16, 29, 71, 49], { border: `2px solid ${accent}`, transform: 'skewY(-10deg)' }),
        coordinate([24, 41, 71, 49], { border: '2px solid #10283e', transform: 'skewY(-10deg)' })];
  }
}

export function editorialEntrance(recipe: EditorialRecipe, remaining: number, scale = 1): CSSProperties {
  if (remaining === 0 && recipe.treatment) return {};
  switch (recipe.reveal) {
    case 'rise': return { transform: `translateY(${24 * remaining * scale}px)`, opacity: 1 - .37 * remaining };
    case 'sweep': return { clipPath: `inset(0 ${28 * remaining}% 0 0)`, opacity: 1 - .18 * remaining };
    case 'depth': return { transform: `perspective(650px) rotateY(${-8 * remaining}deg) scale(${1 - .065 * remaining})` };
    case 'lateral': return { transform: `translateX(${-38 * remaining * scale}px)`, opacity: 1 - .4 * remaining };
    case 'shutter': return { clipPath: `inset(${20 * remaining}% 0 ${20 * remaining}% 0)`, opacity: 1 - .3 * remaining };
    case 'still': return {};
  }
}

export function editorialGraphicLayers(recipe: EditorialRecipe, format: Format, scene: number, count: number,
  accent: string, gradient: string) {
  const shapes = editorialGraphic(recipe, scene, count, accent, gradient);
  if (!recipe.treatment) return [{ style: { display: 'contents' }, shapes }];
  if (!recipe.chapterMotif || recipe.chapterMotif === recipe.motif) return [{ style: place([0, 0, 100, 100]), shapes }];
  const [, , w, h] = recipe[format][2];
  const vertical = w * (format === 'portrait' ? 9 : 16) < h * (format === 'portrait' ? 16 : 9);
  return [
    { style: place(vertical ? [0, 0, 100, 65] : [0, 0, 65, 100]), shapes },
    { style: place(vertical ? [0, 71, 100, 29] : [71, 0, 29, 100]),
      shapes: editorialGraphic(recipe, scene, count, accent, gradient, recipe.chapterMotif) },
  ];
}
