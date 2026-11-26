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

export function editorialLayout(recipe: EditorialRecipe, format: Format, settings: DesignSettings, scale: number) {
  const [screen, title, graphic] = recipe[format];
  const custom = settings.style ?? defaultStyle;
  const frame = frameStyle[recipe.frame];
  const { x, y, w, h } = sizedArea({ x: screen[0], y: screen[1], w: screen[2], h: screen[3] }, custom.frameSize);
  const portrait = format === 'portrait';
  const nominal = portrait ? 59 : title[2] < 26 ? 59 : 76;
  const footerTitle = title[3] <= 13;
  const font = settings.style?.font ?? (recipe.motif === 'folio' || recipe.frame === 'film' ? 'editorial' :
    recipe.motif === 'stack' ? 'mono' : 'system');
  return {
    screen: { x, y, w, h }, bar: frame.bar * scale,
    stage: { ...place([x, y, w, h]), background: '#10283e',
      borderRadius: (custom.radius ?? frame.radius) * scale, border: `${3 * scale}px solid ${frame.border}`,
      boxShadow: scale === 1 ? frame.shadow : undefined, overflow: 'hidden' } satisfies CSSProperties,
    headline: { ...place(title), overflow: 'hidden', color: '#10283e' } satisfies CSSProperties,
    label: { fontSize: (footerTitle ? 19 : 24) * scale, color: '#16573f', fontWeight: 750, letterSpacing: '.07em' } satisfies CSSProperties,
    title: { margin: `${5 * scale}px 0 0`, fontFamily: fonts[font],
      fontSize: Math.min(nominal, footerTitle ? 58 : nominal) * custom.textSize * scale / 100,
      fontWeight: 850, letterSpacing: '-.038em', lineHeight: 1.03, overflowWrap: 'anywhere' } satisfies CSSProperties,
    graphic: { ...place(graphic), overflow: 'hidden' } satisfies CSSProperties,
  };
}

export function editorialGraphic(recipe: EditorialRecipe, scene: number, count: number, accent: string, gradient: string) {
  const coordinate = (box: Box, rest: CSSProperties = {}) => ({ ...place(box), ...rest });
  const rule = (box: Box, background = accent) => coordinate(box, { background });
  const step = Math.min(scene, Math.max(0, count - 1));
  switch (recipe.motif) {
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
    case 'stack':
      return [coordinate([6, 15, 71, 49], { background: gradient, transform: 'skewY(-10deg)' }),
        coordinate([16, 29, 71, 49], { border: `2px solid ${accent}`, transform: 'skewY(-10deg)' }),
        coordinate([24, 41, 71, 49], { border: '2px solid #10283e', transform: 'skewY(-10deg)' })];
  }
}

export function editorialEntrance(recipe: EditorialRecipe, remaining: number, scale = 1): CSSProperties {
  switch (recipe.reveal) {
    case 'rise': return { transform: `translateY(${24 * remaining * scale}px)`, opacity: 1 - .37 * remaining };
    case 'sweep': return { clipPath: `inset(0 ${28 * remaining}% 0 0)`, opacity: 1 - .18 * remaining };
    case 'depth': return { transform: `perspective(650px) rotateY(${-8 * remaining}deg) scale(${1 - .065 * remaining})` };
    case 'still': return {};
  }
}
