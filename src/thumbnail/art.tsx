import type { CSSProperties } from 'react';
import { useTitleFonts } from '../typography/title.tsx';
import { titleLayout } from '../typography/layout.ts';
import { fontFile } from '../typography/catalog.ts';
import { editorialGraphic } from '../design/editorial-visual.ts';
import { platformPresets, type ThumbnailSpec } from '../publishing-contracts.ts';
import { thumbnailById, thumbnailSize } from './catalog.ts';

export type ThumbnailArtProps = {
  spec: ThumbnailSpec; image?: string; logo?: string; fontRoot?: string; guides?: boolean; staticHtml?: boolean; encoded?: boolean;
};
export function thumbnailLayout(spec: ThumbnailSpec) {
  const design = thumbnailById.get(spec.template)!;
  const size = thumbnailSize[spec.format];
  const [image, title, graphic] = design[spec.format];
  const [left, top, right, bottom] = platformPresets[spec.platform].safe;
  const x = Math.min(Math.max(left, title[0]), 100 - right - 12);
  const titleTop = top + 8;
  const y = Math.min(Math.max(titleTop, title[1]), 100 - bottom - 12);
  const height = Math.min(Math.max(title[3], 20), 100 - y - bottom);
  const movedY = spec.typography.position === 'top' ? titleTop : spec.typography.position === 'bottom' ? 100 - bottom - height :
    spec.typography.position === 'center' ? Math.max(titleTop, (100 - height) / 2) : y;
  const layout = titleLayout({ settings: spec.typography, title: spec.headline, label: '', category: design.category,
    box: { x, y: movedY, w: Math.min(Math.max(18, title[2]), 100 - right - x), h: height },
    ...size, motion: 0, scale: 1 });
  return { design, size, image, graphic, layout };
}

const box = ([x, y, w, h]: readonly number[]): CSSProperties =>
  ({ position: 'absolute', left: x + '%', top: y + '%', width: w + '%', height: h + '%' });
const radii = { flat: 0, browser: 20, device: 42, film: 4, glass: 36, inset: 12 };
export function ThumbnailArt({ spec, image, logo, fontRoot = './typography-fonts/', guides = false, staticHtml = false, encoded = false }: ThumbnailArtProps) {
  const { size, design, image: imageBox, graphic, layout } = thumbnailLayout(spec);
  const [left, top, right, bottom] = platformPresets[spec.platform].safe;
  useTitleFonts(layout, encoded, fontRoot);
  return <div style={{ ...size, position: 'relative', overflow: 'hidden', background: spec.background,
    color: '#0f283e', fontFamily: 'sans-serif' }}>
    {staticHtml && <style>{layout.faces.map((face) =>
      `@font-face{font-family:"Y4-${face.id}";src:url("${fontRoot}${fontFile(face.id)}");font-weight:${Math.min(...face.weights)} ${Math.max(...face.weights)};font-display:block}`).join('')}</style>}
    <div style={{ ...box(graphic), backgroundColor: '#e0f2fe', overflow: 'hidden', opacity: .72 }} aria-hidden="true">
      {editorialGraphic(design, 0, 1, '#38bdf8', '#e0f2fe').map((style, i) => <div key={i} style={style} />)}
    </div>
    <div style={{ ...box(imageBox), overflow: 'hidden', background: 'linear-gradient(130deg,#e0f2fe,#38bdf8)',
      border: '3px solid #a8c4d3', borderRadius: radii[design.frame], boxSizing: 'border-box',
      boxShadow: design.frame === 'flat' ? undefined : '0 12px 24px #15314830' }}>
      {image ? <img alt="" src={image} style={{ width: '100%', height: '100%', objectFit: spec.framing,
        objectPosition: `${spec.x}% ${spec.y}%`, transformOrigin: `${spec.x}% ${spec.y}%`, transform: `scale(${spec.zoom / 100})` }} /> :
        <div aria-hidden="true" style={{ position: 'absolute', inset: '15%', overflow: 'hidden' }}>
          {editorialGraphic(design, 1, 3, '#227aa3', '#f4fbff').map((style, i) => <div key={i} style={style} />)}
        </div>}
    </div>
    <div style={layout.surface}>
      <div style={{ ...layout.typography, whiteSpace: 'pre' }}>
        {layout.lines.map(({ line, style }, i) => <span key={i} style={style}>{line}</span>)}
      </div>
    </div>
    {logo && <img alt="Y4" src={logo} style={{ position: 'absolute', top: top + '%', [spec.logo]: (spec.logo === 'right' ? right : left) + '%',
      width: '9%', height: '7%', objectFit: 'contain', objectPosition: spec.logo + ' center' }} />}
    {guides && <div style={{ position: 'absolute', inset: `${top}% ${right}% ${bottom}% ${left}%`, border: '3px dashed #175c7d', pointerEvents: 'none' }} />}
  </div>;
}
