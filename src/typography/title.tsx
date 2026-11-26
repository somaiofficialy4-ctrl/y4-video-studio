import { useEffect } from 'react';
import { cancelRender, continueRender, delayRender, staticFile } from 'remotion';
import { familyName, fontFile, type ImportedFont, type RegisteredFont } from './catalog.ts';
import { textMotion, type TitleLayout } from './layout.ts';

const loaded = new Map<string, Promise<void>>();

function loadFace(faceInfo: RegisteredFont | ImportedFont, encoded: boolean, root?: string) {
  const { id } = faceInfo;
  const url = 'url' in faceInfo ? faceInfo.url : root ? root + fontFile(id) : encoded ? staticFile(fontFile(id)) : `./typography-fonts/${fontFile(id)}`;
  const cached = loaded.get(url);
  if (cached) return cached;
  const [min, max] = faceInfo.weights;
  const face = new FontFace(familyName(id), `url("${url}")`, { weight: min === max ? String(min) : `${min} ${max}` });
  const pending = face.load().then((result) => { (document.fonts as FontFaceSet & Set<FontFace>).add(result); });
  loaded.set(url, pending);
  return pending;
}

export function useTitleFonts(plan: TitleLayout, encoded: boolean, root?: string) {
  const fonts = JSON.stringify(plan.faces.map((face) => ({ id: face.id, weights: face.weights, ...('url' in face ? { url: face.url } : {}) })));
  useEffect(() => {
    const selected = JSON.parse(fonts) as (RegisteredFont | ImportedFont)[];
    if (!selected.length) return;
    const handle = encoded ? delayRender('Load local typography fonts') : undefined;
    void Promise.all(selected.map((face) => loadFace(face, encoded, root))).catch((error: unknown) => {
      if (encoded) cancelRender(error instanceof Error ? error : String(error));
    }).then(() => { if (handle !== undefined) continueRender(handle); });
  }, [fonts, encoded, root]);
}

export function StyledTitle({ plan, frame, encoded }: { plan: TitleLayout; frame: number; encoded: boolean }) {
  useTitleFonts(plan, encoded);
  return <div data-typography-title style={plan.surface}>
    {plan.label && <div style={plan.labelStyle}>{plan.label}</div>}
    <h1 aria-label={plan.title} style={plan.typography}>
      {plan.lines.map(({ line, style }, i) => <span key={i} style={{ ...style,
        ...(plan.animation && textMotion(plan.animation, frame * plan.speed - plan.animation.delay - i * plan.animation.stagger, plan.intensity, 1)),
      }}>{line}</span>)}
    </h1>
  </div>;
}
