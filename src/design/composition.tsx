import { cameraAt, entryAt } from './camera.ts';
import { StyledTitle } from '../typography/title.tsx';
import { reserveTitle, titleLayout } from '../typography/layout.ts';
import { catalog } from './catalog.ts';
import { remotionRecipe } from './editorial-recipes.ts';
import { editorialDefaults, editorialEntrance, editorialGraphicLayers, editorialLayout } from './editorial-visual.ts';
import type { CSSProperties } from 'react';
import { AbsoluteFill, Easing, Html5Audio, Html5Video, Img, OffthreadVideo, Sequence, interpolate,
  useCurrentFrame, useVideoConfig } from 'remotion';
import { outroStart, totalFrames, type DesignClip, type DesignManifest, type DesignScene,
  type DesignSettings, type Format, type Template, type RemotionTemplateId } from './contracts.ts';
import type { PreviewTiming } from './timing.ts';
import { defaultStyle, fonts, sizedArea, type DesignStyle } from './style.ts';
import { layouts, transitionAt } from './visuals.ts';

export type DesignCompositionProps = {
  manifest: DesignManifest; settings: DesignSettings; template: RemotionTemplateId; format: Format;
  renderSources?: boolean;
  preview?: PreviewTiming;
};
const ink = '#101820';
const positive = '#15803D';
const warning = '#B91C1C';
const ease = Easing.bezier(0.2, 0.7, 0.15, 1);
const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease } as const;
const location = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }): CSSProperties => ({
  position: 'absolute', left: `${x}%`, top: `${y}%`, width: `${w}%`, height: `${h}%`,
});
const labels: Record<Template, string> = {
  news: 'Wararka Teknolojiyadda', showcase: 'Indhaha Ku Hay', demo: 'Sida Loo Adeegsado',
  documentary: 'Cutubka', terminal: 'Barnaamij-samaynta', comparison: 'Isbarbardhig', alert: 'Digniin Amni', explainer: 'Sidee Ayay U Shaqaysaa?',
};

function Logo({ src, right }: { src?: string; right: boolean }) {
  if (!src) return null;
  return <Img src={src} alt="Y4" data-y4-logo style={{ position: 'absolute', ...(right ? { right: '5.8%' } : { left: '5.8%' }),
    top: '4%', width: '9%', height: '5%', objectFit: 'contain', objectPosition: right ? 'right center' : 'left center' }} />;
}

function Outro({ manifest, settings, format, preview }: Pick<DesignCompositionProps, 'manifest' | 'settings' | 'format' | 'preview'>) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const progress = interpolate(frame, [0, 0.47 * fps], [0, 1], clamp);
  const text = interpolate(frame, [0.08 * fps, 0.6 * fps], [0, 1], clamp);
  const motion = settings.motion / 100;
  // Keep approved footage visible through its last frame, including a take that spans all 60 seconds.
  const remainingFootage = Math.max(0, manifest.narrationFrames - outroStart);
  const clear = preview || remainingFootage === 0 ? 1 : interpolate(frame, [remainingFootage - 1, remainingFootage + 8], [0, 1], clamp);
  const portrait = format === 'portrait';
  return <AbsoluteFill data-outro style={{ pointerEvents: 'none' }}>
    <AbsoluteFill style={{ background: `radial-gradient(ellipse at center, ${settings.gradient} 0%, white 75%)`, opacity: clear }} />
    <div style={{ position: 'absolute', left: `${(portrait ? 50 : 81) + (portrait ? 0 : -31 * clear)}%`,
      top: `${91 - 41 * clear}%`, translate: `-50% calc(-50% + ${(1 - progress) * 40 * motion}px)`,
      display: 'grid', justifyItems: 'center', gap: 9 + 17 * clear, padding: '22px 44px', borderRadius: 32,
      background: `rgba(255,255,255,${0.97 - clear * 0.97})`, opacity: clear === 1 ? 0.55 + progress * 0.45 : progress,
      boxShadow: clear > 0.8 ? undefined : '0 10px 40px #17374F23' }}>
      {manifest.logo && <Img src={manifest.logo} alt="Y4" data-outro-logo style={{ width: 144 + 106 * clear, height: 70 + 80 * clear,
        objectFit: 'contain', scale: 1 + (progress - 1) * 0.25 * motion }} />}
      <div style={{ color: ink, fontSize: 62 + 42 * clear, fontWeight: 850, letterSpacing: '-0.065em',
        opacity: clear === 1 ? 0.55 + text * 0.45 : text, whiteSpace: 'nowrap' }}>Follow Me</div>
      <div style={{ width: 160 * text, height: 7, borderRadius: 12, background: settings.accent }} />
    </div>
  </AbsoluteFill>;
}

function Gesture({ x, y, angle, strength, color, progress }: {
  x: number; y: number; angle: number; strength: number; color: string; progress: number;
}) {
  return <div aria-hidden="true" style={{ position: 'absolute', left: `${x}%`, top: `${y}%`,
    width: 70, height: 9, borderRadius: 10, background: color,
    transformOrigin: 'left center', rotate: `${angle}deg`, scale: `${0.48 + progress * 0.52} 1`,
    translate: `${(1 - progress) * -14 * strength}px 0` }}>
    <div style={{ position: 'absolute', right: 0, top: -10, width: 26, height: 26,
      borderRight: `8px solid ${color}`, borderTop: `8px solid ${color}`, rotate: '45deg' }} />
  </div>;
}

function Motif({ template, format, color, gradient, progress, alternate, index, playback }: {
  template: Template; format: Format; color: string; gradient: string; progress: number; alternate: boolean; index: number; playback: number;
}) {
  const portrait = format === 'portrait';
  const rule = { position: 'absolute', background: color, width: `${12 + 52 * progress}%`, height: 5, borderRadius: 18 } as const;
  switch (template) {
    case 'news':
      return <><div style={{ ...rule, bottom: '7%', left: '6%' }} />
        <div style={{ ...location({ x: 0, y: 26, w: 2, h: 46 }), background: color }} /></>;
    case 'showcase':
      return <div style={{ ...location({ x: portrait ? 14 : 29, y: 35, w: 60, h: 49 }), borderRadius: '50%',
        border: `9px solid ${color}`, opacity: 0.37, rotate: `${-13 + progress * 6}deg`, scale: 1.08 }} />;
    case 'demo':
      return <><div style={{ ...rule, top: portrait ? '29%' : '23%', left: '6%' }} />
        <div style={{ ...location({ x: 6, y: 91, w: 88, h: 2 }), background: gradient, borderRadius: 8 }} /></>;
    case 'comparison':
      return <div style={{ ...location(portrait ? { x: 9, y: 75, w: 82, h: 12 } :
        { x: alternate ? 9 : 76, y: 31, w: 15, h: 49 }), border: `4px solid ${color}`, borderRadius: 30,
        background: gradient, display: 'grid', placeItems: 'center', color: ink, fontSize: 82, fontWeight: 840,
        opacity: 0.75, translate: `0 ${(1 - progress) * 15}px` }}>{alternate ? 'A' : 'B'}</div>;
    case 'alert':
      return <><div style={{ ...location({ x: 5.5, y: 10, w: 0.7, h: 77 }), background: color, borderRadius: 5 }} />
        <div style={{ ...rule, bottom: '9.2%', left: '10%' }} /></>;
    case 'documentary':
      return <div style={{ ...location({ x: 5, y: portrait ? 78 : 88, w: 90, h: 7 }),
        display: 'grid', alignContent: 'center', gap: 8, borderTop: '1px solid #10283e35' }}>
        <span style={{ fontFamily: 'Georgia, serif', fontSize: 27, color: ink }}>Cutubka {index + 1}</span>
        <span style={{ height: 4, background: gradient }}><span style={{ display: 'block', width: `${100 * playback}%`,
          height: '100%', background: color }} /></span>
      </div>;
    case 'terminal':
      return <div aria-hidden="true" style={{ position: 'absolute', left: portrait ? '13%' : '73%',
        top: portrait ? '67%' : '24%', font: '700 33px monospace', color: '#177557', opacity: .55 + playback * .45 }}>
        &gt;_
      </div>;
    case 'explainer':
      return <div style={{ position: 'absolute', left: portrait ? '12%' : '7%', bottom: portrait ? '13%' : '23%',
        display: 'flex', gap: 13, alignItems: 'center' }}>
        {[0, 1, 2, 3].map((step) => <div key={step} style={{ width: step === index % 4 ? 48 : 14, height: 14,
          borderRadius: 10, background: step === index % 4 ? positive : color, opacity: step <= index % 4 ? 1 : 0.35 }} />)}
      </div>;
  }
}

function ClipImage({ clip, format, frameAspect, strength, renderSources, zoom, customization }: {
  clip: DesignClip; format: Format; frameAspect: number; strength: number; renderSources: boolean; zoom: number; customization: DesignStyle;
}) {
  const frame = useCurrentFrame();
  if (!clip.url) return null;
  const camera = clip.edit && cameraAt(clip, format, frameAspect, customization, strength, frame);
  const aspect = clip.width / clip.height;
  const cover = clip.framing[format] === 'cover' && Math.min(aspect / frameAspect, frameAspect / aspect) >= 0.78;
  const style: CSSProperties = {
    position: 'absolute', inset: 0, width: '100%', height: '100%',
    objectFit: (camera?.cover ?? cover) ? 'cover' : 'contain', objectPosition: camera ? camera.position : cover
      ? `${Math.max(0, Math.min(100, customization.focusX + (zoom - 0.5) * strength * 9))}% ${customization.focusY}%`
      : `${customization.focusX}% ${customization.focusY}%`,
    transformOrigin: camera?.position,
    scale: camera ? camera.scale : cover ? 1 + zoom * (strength * 0.045 + customization.cameraZoom / 100) : 1,
  };
  // The player uses light, muted H.264 proxies. Frame extraction uses approved originals.
  return renderSources ?
    <OffthreadVideo src={clip.url} trimBefore={clip.trim} muted style={style} /> :
    <Html5Video src={clip.url} trimBefore={clip.trim} muted pauseWhenBuffering style={style} data-clip-ratio={aspect.toFixed(2)} />;
}

function Shot({ clip, scene, slot, elapsed = 0, sceneFrames, manifest, settings, template, format, renderSources }: DesignCompositionProps & {
  clip?: DesignClip; scene: number; slot: number; elapsed?: number; sceneFrames?: number;
}) {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const editorial = remotionRecipe(template);
  const renderTitle = (box: { x: number; y: number; w: number; h: number }, footage: typeof box, label: string) => settings.typography &&
    <StyledTitle plan={titleLayout({ settings: settings.typography, title: manifest.title, label, box: reserveTitle(box, footage), width, height, scale: 1,
      imported: manifest.importedFonts, topic: manifest.scenes.find(({ index }) => index === scene)?.typographyContext, tallFootage: !!clip && clip.height > clip.width,
      category: editorial?.category ?? catalog.find(({ id }) => id === template)?.category ?? '', motion: settings.motion })}
      frame={frame + elapsed} encoded={!!renderSources} />;
  if (editorial) {
    const visual = editorialLayout(editorial, format, settings, 1);
    const custom = settings.style ?? editorialDefaults(editorial);
    const remaining = (1 - interpolate(frame + elapsed, [0, Math.round(fps * .45)], [0, 1], clamp)) * settings.motion / 100;
    const graphicRemaining = editorial.treatment
      ? (1 - interpolate(frame + elapsed, [3, Math.round(fps * .54)], [0, 1], clamp)) * settings.motion / 100
      : remaining;
    const sceneCount = manifest.scenes.filter(({ branding }) => !branding).length;
    const cut = clip?.edit ? entryAt(clip, clip.from - elapsed, settings, frame) : transitionAt(frame, clip?.frames ?? fps * 3, settings.motion, settings.transition);
    return <AbsoluteFill data-template={template} style={{ background: custom.background === 'white' ? 'white' :
      `linear-gradient(155deg, white 50%, ${settings.gradient})` }}>
      {settings.typography ? renderTitle(
        { x: editorial[format][1][0], y: editorial[format][1][1], w: editorial[format][1][2], h: editorial[format][1][3] }, visual.screen, editorial.label
      ) : <div style={{ ...visual.headline, ...editorialEntrance(editorial, remaining) }}>
        <div style={visual.label}>{editorial.label}</div><h1 style={visual.title}>{manifest.title}</h1>
      </div>}
      <div data-stage style={{ ...visual.stage, opacity: cut.opacity, clipPath: `inset(0 ${cut.inset}% 0 0)`,
        translate: `${cut.shift}px 0` }}>
        {visual.bar > 0 && <div aria-hidden="true" style={{ height: visual.bar, borderBottom: '2px solid #d9e6ef',
          color: '#e0f2fe', paddingLeft: 16, fontSize: 24, fontWeight: 700 }}>{editorial.frame === 'browser' ? '●  ●  ●' : ''}</div>}
        <div style={{ position: 'absolute', inset: `${visual.bar}px 0 0`, overflow: 'hidden' }}>
          {clip?.url ? <ClipImage clip={clip} format={format}
            frameAspect={(width * visual.screen.w / 100) / Math.max(1, height * visual.screen.h / 100 - visual.bar)}
            strength={settings.motion / 100} renderSources={!!renderSources} zoom={1 - remaining} customization={custom} /> :
            <div style={{ color: 'white', padding: 24, fontSize: 32 }}>Missing approved footage</div>}
        </div>
        {clip && <span data-provenance style={{ position: 'absolute', left: 14, top: visual.bar + 14, padding: '4px 8px',
          fontSize: 21, fontWeight: 700, background: 'white', color: ink, borderRadius: 5 }}>{clip.provenance}</span>}
      </div>
      {custom.graphics && <div aria-hidden="true" style={{ ...visual.graphic, ...editorialEntrance(editorial, graphicRemaining) }}>
        {editorialGraphicLayers(editorial, format, scene, sceneCount, settings.accent, settings.gradient)
          .map(({ style, shapes }, group) => <div key={group} style={style}>
            {shapes.map((shape, index) => <i key={index} style={shape} />)}
          </div>)}
      </div>}
    </AbsoluteFill>;
  }
  const legacy = template as Template;
  const layout = layouts[legacy][format];
  const strength = settings.motion / 100;
  const customization = settings.style ?? defaultStyle;
  const entrance = interpolate(frame + elapsed, [0, Math.max(1, (0.18 + strength * 0.22) * fps)], [0, 1], clamp);
  const emphasis = strength ? entrance : 1;
  const zoom = interpolate(frame, [0, Math.max(2, (clip?.frames ?? fps * 3) - 1)], [0.05, 1], clamp);
  const cut = clip?.edit ? entryAt(clip, clip.from - elapsed, settings, frame) : transitionAt(frame, clip?.frames ?? fps * 3, settings.motion, settings.transition);
  const accent = template === 'alert' ? warning : settings.accent;
  const portrait = format === 'portrait';
  const chrome = template === 'demo' || template === 'terminal';
  const alternate = template === 'comparison' && (scene + slot) % 2 === 1;
  const verticalDemo = template === 'demo' && !portrait && clip && clip.width / clip.height < 0.9;
  const wideInPortrait = portrait && clip && clip.width / clip.height > 1.45 && template !== 'comparison';
  const baseStage = verticalDemo ? { x: 63, y: 15, w: 28, h: 74 } :
    alternate && !portrait ? { ...layout.stage, x: 28 } :
      wideInPortrait ? { ...layout.stage, y: layout.stage.y + (layout.stage.h - 32) / 3, h: 32 } : layout.stage;
  const stage = sizedArea(baseStage, customization.frameSize);
  const radius = customization.radius ?? layout.radius;
  const headline = verticalDemo ? { x: 8, y: 30, w: 44, h: 37 } : layout.headline;
  const frameAspect = width * stage.w / (height * stage.h * (chrome ? 0.92 : 1));
  const frameColor = template === 'demo' ? '#CDE5F3' : accent;
  const headerSize = template === 'news' && !portrait ? 64 : portrait ? 76 : 80;
  const size = Math.min(headerSize, Math.max(44, width * headline.w / 100 / Math.min(18, Math.max(9, manifest.title.length)) * 1.8));
  const [x, y, angle] = verticalDemo ? [49, 64, -15] : layout.arrow;
  const direction = alternate ? -1 : 1;
  const float = template === 'showcase' && clip?.edit !== 'detail' ? Math.sin(zoom * Math.PI * 2) * 7 * strength : 0;

  return <AbsoluteFill data-template={template} style={{ background: 'white', color: ink,
    backgroundImage: customization.background === 'white' ? undefined : `radial-gradient(ellipse at ${portrait ? '50% 65%' : '78% 55%'}, ${settings.gradient}, white 66%)` }}>
    {customization.graphics && <Motif template={legacy} format={format} color={accent} gradient={settings.gradient} progress={emphasis} alternate={alternate} index={scene} playback={sceneFrames ? Math.min(1, (frame + elapsed + 1) / sceneFrames) : zoom} />}
    {settings.typography ? renderTitle(headline, stage, labels[legacy]) : <div style={{ ...location(headline), overflow: 'hidden', translate: `0 ${(1 - emphasis) * 32 * strength}px`,
      opacity: 0.55 + emphasis * 0.45 }}>
      <div style={{ fontSize: portrait ? 30 : 26, letterSpacing: '0.06em', fontWeight: 780, color: template === 'alert' ? warning : '#164963' }}>
        {labels[legacy]}
      </div>
      <div style={{ fontSize: size * customization.textSize / 100, fontFamily: fonts[settings.style?.font ?? (template === 'documentary' ? 'editorial' : template === 'terminal' ? 'mono' : 'system')], lineHeight: 0.99, wordSpacing: '.075em', fontWeight: 850, letterSpacing: '-0.05em',
        marginTop: 12, overflowWrap: 'anywhere', display: '-webkit-box', WebkitBoxOrient: 'vertical',
        WebkitLineClamp: headline.h >= 29 ? 4 : 2, overflow: 'hidden' }}>{manifest.title}</div>
    </div>}
    <div data-stage style={{ ...location(stage), borderRadius: radius, overflow: 'hidden',
      background: template === 'demo' ? '#F9FCFF' : `linear-gradient(135deg, white, ${settings.gradient})`,
      boxShadow: template === 'showcase' ? '0 27px 65px #0c426b38' : '0 14px 35px #15395026',
      border: `3px solid ${frameColor}`, opacity: cut.opacity, clipPath: `inset(0 ${cut.inset}% 0 0 round ${radius}px)`,
      translate: `${cut.shift * direction}px ${float}px` }}>
      {chrome && <div aria-hidden="true" style={{ height: '8%', minHeight: 26, display: 'flex', gap: 11,
        alignItems: 'center', paddingLeft: 20, background: template === 'terminal' ? '#10283e' : undefined, borderBottom: '2px solid #CDE5F3' }}>
        {[warning, '#A16207', positive].map((dot) => <span key={dot} style={{ background: dot, width: 13, height: 13, borderRadius: 20 }} />)}
        <span style={{ width: '37%', height: '37%', background: '#E3EFF7', borderRadius: 20, marginLeft: 18 }} />
      </div>}
      <div style={{ position: 'absolute', inset: chrome ? '8% 0 0' : 0, overflow: 'hidden' }}>
        {clip?.url ? <ClipImage clip={clip} format={format} frameAspect={frameAspect} strength={template === 'demo' ? 0 : strength}
          renderSources={!!renderSources} zoom={zoom} customization={customization} /> :
          <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', fontWeight: 730, fontSize: 46,
            color: warning }}>Missing approved footage</div>}
        {template === 'alert' && customization.graphics && <div aria-hidden="true" style={{ position: 'absolute', top: `${zoom * 90}%`,
          height: 5, width: '100%', background: warning, opacity: 0.55 * strength }} />}
      </div>
      {clip && <div data-provenance style={{ position: 'absolute', top: chrome ? '12%' : '5%', left: '3%',
        borderRadius: 8, padding: '8px 14px', color: clip.provenance === 'AI illustration' ? '#202721' : ink, background: '#FFFFFFF2',
        fontSize: 23, fontWeight: 750 }}>{clip.provenance}</div>}
    </div>
    {customization.graphics && template !== 'documentary' && <Gesture x={x} y={y} angle={angle} strength={strength} color={accent} progress={emphasis} />}
  </AbsoluteFill>;
}

function Scene({ scene, props }: { scene: DesignScene; props: DesignCompositionProps }) {
  const { fps } = useVideoConfig();
  if (scene.branding) return <AbsoluteFill style={{ background: 'white', justifyContent: 'center', alignItems: 'center' }}>
    {props.manifest.logo ? <Img src={props.manifest.logo} alt="Y4" style={{ width: '26%', height: '23%', objectFit: 'contain' }} /> :
      <p style={{ fontSize: 46 }}>Import the original Y4 logo</p>}
  </AbsoluteFill>;
  const shot = scene.motion === false || scene.typography ? { ...props, settings: {
    ...props.settings, ...(scene.motion === false ? { motion: 0 } : {}),
    ...(scene.typography ? { typography: scene.typography } : {}),
  } } : props;
  let cursor = scene.from;
  const takes = [];
  for (const [slot, clip] of scene.clips.entries()) {
    if (clip.from > cursor) takes.push(<Sequence key={`gap-${cursor}`} from={cursor - scene.from} durationInFrames={clip.from - cursor}>
      <Shot {...shot} scene={scene.index} sceneFrames={scene.frames} slot={slot} elapsed={cursor - scene.from} />
    </Sequence>);
    takes.push(<Sequence key={`clip-${clip.from}`} from={clip.from - scene.from} durationInFrames={clip.frames} premountFor={Math.round(fps / 4)}>
      <Shot {...shot} clip={clip} scene={scene.index} sceneFrames={scene.frames} slot={slot} elapsed={clip.from - scene.from} />
    </Sequence>);
    cursor = clip.from + clip.frames;
  }
  const end = scene.from + scene.frames;
  if (cursor < end) takes.push(<Sequence key="end-gap" from={cursor - scene.from} durationInFrames={end - cursor}>
    <Shot {...shot} scene={scene.index} sceneFrames={scene.frames} slot={scene.clips.length} elapsed={cursor - scene.from} />
  </Sequence>);
  return <>{takes}</>;
}

export function DesignComposition(props: DesignCompositionProps) {
  const { manifest, settings } = props;
  const { fps } = useVideoConfig();
  const closing = props.preview ?? { outroFrom: outroStart, frames: totalFrames };
  const scenes = manifest.scenes.filter(({ frames }) => frames > 0);
  const frame = useCurrentFrame();
  const inScene = scenes.some((scene) => scene.from <= frame && frame < scene.from + scene.frames);
  return <AbsoluteFill style={{ background: 'white', color: ink, fontFamily: 'system-ui, sans-serif' }}>
    {!inScene && frame < closing.outroFrom && <Shot {...props} scene={0} slot={0} />}
    {scenes.map((scene) => <Sequence key={scene.index} from={scene.from} durationInFrames={scene.frames}
      premountFor={Math.round(fps / 3)}>
      <Scene scene={scene} props={props} />
    </Sequence>)}
    {manifest.narration && <Html5Audio src={manifest.narration} />}
    {closing.outroFrom > 0 && <Sequence durationInFrames={closing.outroFrom}>
      <Logo src={manifest.logo} right={settings.logoPosition === 'right'} />
    </Sequence>}
    <Sequence from={closing.outroFrom} durationInFrames={closing.frames - closing.outroFrom}>
      <Outro manifest={manifest} settings={settings} format={props.format} preview={props.preview} />
    </Sequence>
  </AbsoluteFill>;
}
