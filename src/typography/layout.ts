import type { CSSProperties } from 'react';
import { animationsById, designsById, effectsById, familyName, fontById, type ImportedFont } from './catalog.ts';
import type { TypographySettings } from './settings.ts';

export type TitleBox = { x: number; y: number; w: number; h: number };
type Animation = NonNullable<ReturnType<typeof animationsById.get>>;
const glyphs = Array.from({ length: 95 }, (_, index) => String.fromCharCode(index + 32)).join('') + '‘’“”–—';

export function suggestTypography(title: string, category: string, narrow: boolean, topic = '') {
  const context = [category, title, topic].join(' ');
  const direction = /cyber|amni|security|digniin/i.test(context) ? 'advisory' :
    /gaming|game|ciyaar/i.test(context) ? 'arcade' :
    /documentary|archive|taariikh|history/i.test(context) ? 'archive' :
    /comparison|kala door|review/i.test(context) ? 'benchmark' :
    /news|warar|dispatch/i.test(context) ? 'dispatch' : 'signal';
  return `${direction}-${narrow || title.length > 60 ? 'two-line-deck' : 'lead'}`;
}

function splitLines(text: string, limit: number, units: (text: string) => number) {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/u)) {
    if (line && units(line + ' ' + word) > limit) {
      lines.push(line);
      line = '';
    }
    if (units(word) > limit) {
      for (const letter of word) {
        if (line && units(line + letter) > limit) {
          lines.push(line);
          line = '';
        }
        line += letter;
      }
    } else line += (line ? ' ' : '') + word;
  }
  if (line) lines.push(line);
  return lines;
}

// The same frame function drives the React styles and HyperFrames' sampled CSS keyframes.
export function textMotion(animation: Animation, frame: number, intensity: number, scale: number) {
  const raw = Math.max(0, Math.min(1, frame / animation.frames));
  const left = (1 - raw) ** animation.ease * intensity;
  const move = 40 * left * scale;
  const base = { opacity: 1 - .75 * left };
  switch (animation.axis) {
    case 1: return { ...base, transform: `translateY(${move}px)` };
    case 2: return { ...base, transform: `translateY(${-move}px)` };
    case 3: return { ...base, transform: `translateX(${-move}px)` };
    case 4: return { ...base, transform: `translateX(${move}px)` };
    case 5: return { ...base, transform: `scale(${1 - .18 * left})` };
    case 6: return { ...base, transform: `scale(${1 + .12 * left})` };
    case 7: return { ...base, transform: `rotate(${-6 * left}deg)` };
    case 8: return { ...base, clipPath: `inset(0 ${left * 52}% 0 0)` };
    case 9: return { ...base, filter: `blur(${left * 7 * scale}px)` };
    default: return base;
  }
}

export function reserveTitle(box: TitleBox, footage: TitleBox): TitleBox {
  const right = box.x + box.w;
  const bottom = box.y + box.h;
  if (right <= footage.x || footage.x + footage.w <= box.x ||
      bottom <= footage.y || footage.y + footage.h <= box.y) return box;
  const options = [
    { ...box, w: footage.x - box.x },
    { ...box, x: footage.x + footage.w, w: right - footage.x - footage.w },
    { ...box, h: footage.y - box.y },
    { ...box, y: footage.y + footage.h, h: bottom - footage.y - footage.h },
  ].filter(({ w, h }) => w > 0 && h > 0);
  return options.sort((a, b) => b.w * b.h - a.w * a.h)[0] ?? box;
}

export function titleLayout({ settings, title, label, category, box, width, height, scale, motion, topic, tallFootage, imported = [] }: {
  settings: TypographySettings; title: string; label: string; category: string; box: TitleBox;
  width: number; height: number; scale: number; motion: number; topic?: string; tallFootage?: boolean; imported?: readonly ImportedFont[];
}) {
  const right = Math.min(box.x + box.w, width < height ? 92 : 96);
  const bottom = Math.min(box.y + box.h, width < height ? 88 : 95);
  const x = Math.max(5, Math.min(box.x, right - 1));
  const y = Math.max(9, Math.min(box.y, bottom - 1));
  const safe = { x, y, w: right - x, h: bottom - y };
  const design = designsById.get(settings.design) ??
    designsById.get(suggestTypography(title, category, safe.w < 55 || !!tallFootage, topic))!;
  const face = (id: string) => imported.find((entry) => entry.id === id) ?? fontById.get(id);
  const selected = face(settings.font ?? design.font);
  const pair = face(settings.pairing ?? design.pairing);
  const effect = settings.effect ? effectsById.get(settings.effect) : undefined;
  const animation = settings.animation ? animationsById.get(settings.animation) : animationsById.get('rise-measured');
  const intensity = motion ? (settings.intensity ?? 82) / 100 : 0;
  const speed = (settings.speed ?? 100) / 100;
  const tracking = settings.tracking === undefined ? design.tracking : settings.tracking / 100;
  const leading = (settings.leading === undefined ? design.leading : settings.leading / 100);
  const weight = Math.max(selected?.weights[0] ?? 100, Math.min(selected?.weights[1] ?? 900, settings.weight ?? design.weight));
  const font = selected ? `"${familyName(selected.id)}", sans-serif` : 'system-ui, sans-serif';
  const pairing = pair ? `"${familyName(pair.id)}", sans-serif` : 'system-ui, sans-serif';
  const units = (line: string) => Array.from(line).reduce((sum, letter) => {
    const advance = selected?.widths[glyphs.indexOf(letter)] ?? (/[MW]/.test(letter) ? 900 : /[il!' ]/.test(letter) ? 355 : 650);
    return sum + Math.max(.14, advance / 1000 + tracking + (letter === ' ' ? .075 : 0));
  }, 0) * 1.1;
  const pad = settings.panel || (effect?.mode ?? 0) >= 6 || ['frame', 'panel'].includes(design.form) ? 15 : 5;
  const usableWidth = width * safe.w / 100 - 2 * pad;
  const usableHeight = height * safe.h / 100 - 2 * pad;
  const showLabel = !!label && (usableHeight >= 86 || label.includes(' · '));
  const labelHeight = showLabel ? 31 : 0;
  const longestWord = Math.max(1, ...title.split(/\s+/u).map(units));
  let textSize = Math.min(Math.min(width < height ? 125 : 152, Math.floor(usableHeight / leading)) *
    (settings.size ?? 100) / 100, usableWidth / longestWord);
  let lines = [title];
  while (textSize > 8) {
    const available = usableWidth / textSize;
    const preferred = design.lines >= 2 ? units(title) * (1.11 / design.lines) : Infinity;
    lines = splitLines(title, Math.min(available, Math.max(longestWord, available * .65, preferred)), units);
    if (lines.length * textSize * leading + labelHeight + textSize * .12 <= usableHeight) break;
    textSize--;
  }
  const ink = settings.color ?? '#10283e';
  const tint = settings.gradient ?? '#175c7d';
  const decoration = effect?.decoration;
  const position = settings.position ?? 'center';
  const align = settings.align ?? design.align;
  const surface: CSSProperties = {
    position: 'absolute', left: `${x}%`, top: `${y}%`, width: `${safe.w}%`, height: `${safe.h}%`,
    boxSizing: 'border-box', padding: pad * scale, display: 'flex', flexDirection: 'column',
    justifyContent: position === 'top' ? 'flex-start' : position === 'bottom' ? 'flex-end' : 'center',
    textAlign: align, color: ink, overflow: 'hidden',
    background: effect?.mode === 6 ? '#e0f2feda' : effect?.mode === 7 ? '#f4f3ec' :
      effect?.mode === 8 || settings.panel ? '#e0f2fe' : design.form === 'panel' ? '#f0f9ff' : undefined,
    border: ['frame', 'split'].includes(design.form) || effect?.mode === 9 || decoration === 3 ? `${2 * scale}px solid #7aa4b8` : undefined,
    borderLeft: design.form === 'rail' || decoration === 2 ? `${5 * scale}px solid #38bdf8` : undefined,
    borderTop: design.form === 'rule' ? `${2 * scale}px solid #38bdf8` : undefined,
    outline: decoration === 3 ? `${scale}px dashed #7aa4b8` : undefined,
    outlineOffset: decoration === 3 ? -4 * scale : undefined,
    boxShadow: decoration === 4 ? `inset 0 0 0 ${2 * scale}px #7aa4b8` : undefined,
    borderRadius: decoration === 4 || effect?.mode === 6 ? 20 * scale : undefined,
    textDecoration: decoration === 1 ? 'underline #38bdf8' : undefined,
    textUnderlineOffset: decoration === 1 ? '.12em' : undefined,
  };
  const typography: CSSProperties = {
    margin: 0, fontFamily: font, fontSize: Math.max(8, textSize) * scale, fontWeight: weight,
    lineHeight: leading, letterSpacing: `${tracking}em`, wordSpacing: '.075em', fontKerning: 'none', whiteSpace: 'nowrap',
    textShadow: effect?.mode === 1 || settings.shadow ? `${3 * scale}px ${3 * scale}px #9cc8de` :
      effect?.mode === 3 ? `1px 1px #79b3cb, 2px 2px #79b3cb, 3px 3px #96bbcc` :
        effect?.mode === 5 ? `0 0 ${9 * scale}px #7dd3fc` : undefined,
    WebkitTextStroke: effect?.mode === 2 || settings.outline ? `${scale}px #175c7d` : undefined,
  };
  const labelStyle: CSSProperties = {
    fontFamily: pairing, fontSize: 21 * scale, lineHeight: 1, marginBottom: 7 * scale, fontWeight: 700,
    color: '#16573f', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
  };
  const displayLines = lines.map((line, index) => {
    const keyword = design.form === 'lead' ? index === 0 : design.form === 'close' ? index === lines.length - 1 :
      design.emphasis === 'first' ? index === 0 : design.emphasis === 'last' ? index === lines.length - 1 :
        design.emphasis === 'split' && index % 2 === 1;
    const gradient = effect?.mode === 4 || design.emphasis === 'gradient' || settings.gradient !== undefined;
    return { line, style: {
      color: gradient ? 'transparent' : keyword ? tint : undefined,
      backgroundColor: settings.highlight && (keyword || index === 0) ? '#e0f2fe' : undefined,
      fontVariantNumeric: design.id.startsWith('benchmark-') ? 'tabular-nums' : undefined,
      backgroundImage: gradient ? `linear-gradient(115deg,${ink},${tint})` : undefined,
      backgroundClip: gradient ? 'text' : undefined,
      display: 'block',
    } satisfies CSSProperties };
  });
  return { surface, typography, title, labelStyle, safe,
    fit: { availableWidth: usableWidth, availableHeight: usableHeight,
      width: Math.max(0, ...lines.map(units)) * Math.max(8, textSize),
      height: lines.length * Math.max(8, textSize) * leading + labelHeight },
 label: showLabel ? label : '', lines: displayLines,
    faces: [...new Map([selected, pair].flatMap((entry) => entry ? [[entry.id, entry] as const] : [])).values()],
    animation: intensity ? animation : undefined, intensity, speed, textSize };
}

export type TitleLayout = ReturnType<typeof titleLayout>;
