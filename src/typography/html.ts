import type { CSSProperties } from 'react';
import { familyName } from './catalog.ts';
import { textMotion, type TitleLayout } from './layout.ts';

export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);
export const styleCss = (styles: CSSProperties) => Object.entries(styles)
  .filter(([, value]) => value !== undefined)
  .map(([key, value]) => `${key.replace(/^Webkit/, '-webkit').replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase())}:${typeof value === 'number' &&
    !['opacity', 'fontWeight', 'lineHeight'].includes(key) ? `${value}px` : value}`).join(';');

export function markupTitle(plan: TitleLayout, scale: number, fps: number, elapsed: number,
  sheet: Map<string, string>, asset: (id: string) => string | undefined) {
  for (const { id, weights: [min, max] } of plan.faces) {
    if (sheet.has(id)) continue;
    const source = asset(id);
    if (!source || !/^[a-z0-9-]+\.(ttf|otf|woff2?)$/.test(source)) continue;
    sheet.set(id, `@font-face{font-family:"${familyName(id)}";src:url("${source}");font-weight:${min === max ? min : `${min} ${max}`};font-display:block}`);
  }
  const animation = plan.animation;
  const part = animation && `title-${animation.id}-${Math.round(plan.intensity * 100)}`;
  if (animation && part && !sheet.has(part)) {
    const keys = Array.from({ length: animation.frames + 1 }, (_, frame) =>
      `${frame * 100 / animation.frames}%{${styleCss(textMotion(animation, frame, plan.intensity, scale))}}`).join('');
    sheet.set(part, `@keyframes ${part}{${keys}}`);
  }
  const spans = plan.lines.map(({ line, style }, index) => {
    const delay = animation ? (animation.delay + index * animation.stagger) / plan.speed - elapsed : 0;
    return `<span style="${escapeHtml(styleCss(style))}${animation ? `;animation:${part} ${animation.frames / fps / plan.speed}s linear ${delay / fps}s both` : ''}">${escapeHtml(line)}</span>`;
  }).join('');
  const label = plan.label ? `<div style="${escapeHtml(styleCss(plan.labelStyle))}">${escapeHtml(plan.label)}</div>` : '';
  return `<div data-typography-title style="${escapeHtml(styleCss(plan.surface))}">${label}<h1 aria-label="${escapeHtml(plan.title)}" style="${escapeHtml(styleCss(plan.typography))}">${spans}</h1></div>`;
}
