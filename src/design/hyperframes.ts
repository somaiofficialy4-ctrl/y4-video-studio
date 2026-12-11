import { cameraAt, entryAt } from './camera.ts';
import { markupTitle } from '../typography/html.ts';
import { reserveTitle, titleLayout } from '../typography/layout.ts';
import { hyperframesRecipe, type HyperFramesEditorialId } from './editorial-recipes.ts';
import { editorialDefaults, editorialEntrance, editorialGraphicLayers, editorialLayout } from './editorial-visual.ts';
import type { CSSProperties } from 'react';
import { fonts, sizedArea } from './style.ts';
import { dimensions, fps, type DesignClip, type DesignSettings, type DesignManifest, type Format } from './contracts.ts';

export const hyperframesTemplate = {
  id: 'hf-interface-walkthrough',
  name: 'Interface Walkthrough',
  category: 'Website Demonstration',
  description: 'Browser chrome, a responsive headline, and a numbered demonstration sequence.',
} as const;

export const hyperframesTemplates = [
  hyperframesTemplate,
  { id: 'hf-phone-review', name: 'Pocket App Review', category: 'Mobile App Showcase',
    description: 'Tall device bezel with a status header and editorial space for the app headline.' },
  { id: 'hf-history-rail', name: 'Technology History Rail', category: 'Technology History',
    description: 'Archival-style video panel and a scene-by-scene chronology with an active chapter marker.' },
] as const;

export type HyperFramesTemplateId = typeof hyperframesTemplates[number]['id'] | HyperFramesEditorialId;

export function isHyperFramesTemplate(template: unknown): template is HyperFramesTemplateId {
  return typeof template === 'string' && (!!hyperframesRecipe(template) || hyperframesTemplates.some(({ id }) => id === template));
}

export function hyperframesArea(id: HyperFramesTemplateId, format: Format) {
  if (id === 'hf-phone-review') return format === 'portrait' ? { x: 24, y: 34, w: 52, h: 56 } : { x: 58, y: 9, w: 27, h: 82 };
  if (id === 'hf-history-rail') return format === 'portrait' ? { x: 8, y: 34, w: 84, h: 37 } : { x: 7, y: 27, w: 66, h: 59 };
  return format === 'portrait' ? { x: 7, y: 37, w: 86, h: 49 } : { x: 36, y: 19, w: 58, h: 68 };
}

const escape = (value: string) => value.replace(/[&<>"']/g, (character) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);
const css = (styles: CSSProperties) => Object.entries(styles)
  .filter(([, value]) => value !== undefined)
  .map(([key, value]) => `${key.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase())}:${typeof value === 'number' &&
    !['opacity', 'fontWeight', 'lineHeight'].includes(key) ? `${value}px` : value}`).join(';');
const color = (value: string, fallback: string) => /^#[\da-f]{6}$/i.test(value) ? value : fallback;

export function walkthroughHtml({ manifest, settings, format, from, frames, outroFrom, scale, asset, fontAsset = () => undefined }: {
  manifest: DesignManifest; settings: DesignSettings; format: Format;
  from: number; frames: number; outroFrom: number; scale: number; asset: (id: string) => string | undefined; fontAsset?: (id: string) => string | undefined;
}) {
  const { width, height } = dimensions[format];
  const portrait = format === 'portrait';
  const template = isHyperFramesTemplate(settings.template) ? settings.template : hyperframesTemplate.id;
  const recipe = hyperframesRecipe(template);
  const customization = settings.style ?? editorialDefaults(recipe);
  const editorial = recipe ? editorialLayout(recipe, format, settings, scale) : undefined;
  const phone = template === 'hf-phone-review';
  const history = template === 'hf-history-rail';
  const area = sizedArea(hyperframesArea(template, format), customization.frameSize);
  const phoneToolbar = 37;
  const phoneRatio = (width * area.w / 100) / Math.max(1, height * area.h / 100 - phoneToolbar);
  const headerArea = phone ? (portrait ? [11, 12, 78, 20] : [8, 26, 41, 49])
    : history ? (portrait ? [8, 12, 84, 19] : [7, 10, 86, 15])
      : (portrait ? [7, 13, 86, 23] : [7, 29, 24, 52]);
  const end = from + frames;
  const logo = asset('logo');
  const accent = color(settings.accent, '#38BDF8');
  const gradient = color(settings.gradient, '#E0F2FE');
  const motion = Math.max(0, Math.min(100, settings.motion)) / 100;
  const transition = settings.transition === 'wipe' || settings.transition === 'fade' ? settings.transition : 'slide';
  const timing = (id: string, start: number, stop: number, track: number) =>
    `id="${id}" data-start="${(start - from) / fps}" data-duration="${(stop - start) / fps}" data-track-index="${track}"`;
  const sections: string[] = [];
  const fontStyles = new Map<string, string>();
  const scenesByIndex = new Map(manifest.scenes.map((scene) => [scene.index, scene]));
  const cameras: string[] = [];
  let serial = 0;
  function shot(start: number, stop: number, label: string, video?: string, trim = 0, contain = false, animate = true, chapter = 0, clipAspect = 16 / 9, clip?: DesignClip) {
    start = Math.max(start, from);
    stop = Math.min(end, stop);
    if (stop <= start) return;
    const id = ++serial;
    const scene = scenesByIndex.get(chapter);
    const text = scene?.typography ?? settings.typography;
    const [x, y, w, h] = recipe?.[format][1] ?? headerArea;
    const styledTitle = text ? markupTitle(titleLayout({ settings: text, title: manifest.title,
      label: label.includes(' · ') ? `${recipe?.label ?? label.split(' · ')[0]} · ${label.split(' · ')[1]}` : recipe?.label ?? label,
      category: recipe?.category ?? hyperframesTemplates.find(({ id }) => id === template)?.category ?? '',
      box: reserveTitle({ x, y, w, h }, editorial?.screen ?? area), width, height, scale, imported: manifest.importedFonts, topic: scene?.typographyContext,
      tallFootage: clipAspect < 1, motion: animate ? settings.motion : 0,
    }), scale, fps, Math.max(0, start - (scene?.from ?? start)), fontStyles, fontAsset) : '';
    sections.push(`<section class="clip shot${animate && motion ? ' animated' : ''}" ${timing(`shot-${id}`, start, stop, 0)}>
      ${styledTitle || `<header><p>${escape(label)}</p><h1>${escape(manifest.title)}</h1></header>`}
      <div class="browser"><div class="toolbar">${phone ? '<span class="speaker"></span>' :
        history ? '<span class="archive-mark"></span>' : '<i></i><i></i><i></i><span></span>'}</div>
      ${video ? '' : '<div class="missing">Missing approved footage</div>'}</div>
      ${history ? `<ol class="chapters">${manifest.scenes.filter(({ branding }) => !branding)
        .map(({ index }) => `<li${index === chapter ? ' class="active"' : ''}>Cutubka ${index + 1}</li>`).join('')}</ol>` : ''}
    </section>`);
    if (editorial && recipe) {
      const graphics = customization.graphics ? editorialGraphicLayers(recipe, format, chapter, manifest.scenes.filter(({ branding }) => !branding).length,
        accent, gradient).map(({ style, shapes }) => `<div style="${escape(css(style))}">${shapes
          .map((shape) => `<i style="${escape(css(shape))}"></i>`).join('')}</div>`).join('') : '';
      const caption = label.split(' · ')[1];
      const chrome = editorial.bar ? `<div style="height:${editorial.bar}px;border-bottom:1px solid #d9e6ef;color:#e0f2fe;
        padding-left:${14 * scale}px;font-size:${24 * scale}px">${recipe.frame === 'browser' ? '●  ●  ●' : ''}</div>` : '';
      sections[sections.length - 1] = `<section class="clip shot editorial ${animate && motion ? 'animated' : ''}" ${timing(`shot-${id}`, start, stop, 0)}>
        <div style="${escape(css(editorial.stage))}">${chrome}${video ? '' : '<div class="missing">Missing approved footage</div>'}</div>
        ${styledTitle || `<div class="editorial-title" style="${escape(css(editorial.headline))}"><div style="${escape(css(editorial.label))}">${escape(recipe.label)}${caption ? ` · ${escape(caption)}` : ''}</div>
        <h1 style="${escape(css(editorial.title))}">${escape(manifest.title)}</h1></div>`}
        <div class="editorial-graphic" style="${escape(css(editorial.graphic))}" aria-hidden="true">${graphics}</div></section>`;
    }
    if (video) {
      const stage = editorial?.screen;
      const ratio = stage ? (width * stage.w) / Math.max(1, height * stage.h - 100 * editorial.bar / scale) : undefined;
      if (ratio && Math.min(clipAspect / ratio, ratio / clipAspect) < .7) contain = true;
      let movement = '';
      if (clip?.edit && scene) {
        const aspect = ratio ?? (width * area.w - 800) /
          Math.max(1, height * area.h - 100 * ((phone ? phoneToolbar : history ? 14 : 54) + 8));
        const strength = animate ? motion : 0;
        const at = (frame: number) => cameraAt(clip, format, aspect, customization, strength, frame);
        const entry = (frame: number) => entryAt(clip, scene.from, settings, frame);
        contain = !at(0).cover;
        if (strength && clip.frames > 1 && (!contain || entry(0).length)) {
          const last = clip.frames - 1;
          const points = [...new Set([0, entry(0).length, last])].map((frame) => {
            const camera = at(frame);
            const cut = entry(frame);
            const edge = 50 * (1 - 1 / camera.scale);
            return `${100 * frame / last}%{scale:${camera.scale};object-position:${camera.position};
              opacity:${cut.opacity};translate:${cut.shift * scale}px 0;clip-path:inset(${edge}% ${edge + cut.inset}% ${edge}% ${edge}%)}`;
          });
          cameras.push(`@keyframes camera-${id}{${points.join('')}}`);
          movement = `;animation:camera-${id} ${last / fps}s linear ${(clip.from - start) / fps}s both`;
        }
      }
      const zoom = contain ? 1 : 1 + customization.cameraZoom / 100;
      const inset = 50 * (1 - 1 / zoom);
      const position = stage ? `left:calc(${stage.x}% + ${3 * scale}px);top:calc(${stage.y}% + ${editorial.bar + 3 * scale}px);
        width:calc(${stage.w}% - ${6 * scale}px);height:calc(${stage.h}% - ${editorial.bar + 6 * scale}px);
        border-radius:${(customization.radius ?? 8) * scale}px;` : '';
      sections.push(`<video ${timing(`video-${id}`, start, stop, 1)} class="clip footage${!clip?.edit && animate && motion ? ` animated ${transition}` : ''}"
        src="${escape(video)}" muted playsinline data-volume="0" data-media-start="${trim / fps}"
        style="${position}object-fit:${contain ? 'contain' : 'cover'};object-position:${customization.focusX}% ${customization.focusY}%;
        scale:${zoom};--zoom-inset:${inset}%${movement}"></video>`);
    }
  }
  let cursor = from;
  for (const scene of manifest.scenes) {
    const sceneEnd = Math.min(scene.from + scene.frames, end);
    if (sceneEnd <= from || scene.from >= end) continue;
    const sceneStart = Math.max(from, scene.from);
    if (cursor < sceneStart) shot(cursor, sceneStart, 'Interface walkthrough');
    if (scene.branding) {
      const stop = Math.min(sceneEnd, outroFrom);
      if (logo && sceneStart < stop) sections.push(`<div class="clip closing" ${timing(`brand-${scene.index}`, sceneStart, stop, 0)}>
        <img src="${escape(logo)}" alt="Y4"></div>`);
    } else {
      cursor = sceneStart;
      for (const clip of scene.clips) {
        const start = Math.max(sceneStart, clip.from);
        const stop = Math.min(sceneEnd, clip.from + clip.frames);
        if (stop <= start) continue;
        const name = phone ? 'Barnaamijka mobilka' : history ? 'Taariikhda teknolojiyadda' : `Step ${scene.index + 1}`;
        if (cursor < start) shot(cursor, start, name, undefined, 0, false, scene.motion !== false, scene.index);
        const source = asset(clip.id);
        shot(start, stop, source ? `${name} · ${clip.provenance}` : name,
          source, clip.trim + start - clip.from,
          clip.framing[format] === 'contain' || (phone && Math.min(clip.width / clip.height / phoneRatio, phoneRatio / (clip.width / clip.height)) < .75),
          scene.motion !== false, scene.index, clip.width / clip.height, clip);
        cursor = stop;
      }
      if (cursor < sceneEnd) shot(cursor, sceneEnd, `Step ${scene.index + 1}`, undefined, 0, false, scene.motion !== false, scene.index);
    }
    cursor = sceneEnd;
  }
  if (cursor < Math.min(end, outroFrom)) shot(cursor, outroFrom, 'Interface walkthrough');
  const logoEnd = Math.min(end, outroFrom);
  if (logo && logoEnd > from) sections.push(`<img ${timing('opening-logo', from, logoEnd, 2)} class="clip logo" src="${escape(logo)}" alt="Y4">`);
  const closingStart = Math.max(from, outroFrom);
  const footageEnd = manifest.scenes.reduce((end, scene) =>
    scene.clips.reduce((last, clip) => Math.max(last, clip.from + clip.frames), end), outroFrom);
  const overlayEnd = Math.min(end, footageEnd);
  function closing(id: string, start: number, stop: number, overlay: boolean) {
    if (start >= stop) return;
    sections.push(`<div ${timing(id, start, stop, 3)} class="clip closing outro${overlay ? ' overlay' : ''}">
      <div style="animation-delay:${(outroFrom - start) / fps}s">${logo ? `<img src="${escape(logo)}" alt="Y4">` : ''}
      <strong>Follow Me</strong></div></div>`);
  }
  closing('follow-me-over-footage', closingStart, overlayEnd, true);
  closing('follow-me', Math.max(closingStart, overlayEnd), end, false);
  return `<!doctype html><html lang="so"><head><meta charset="utf-8"><title>Y4 Interface Walkthrough</title>
    <style>
      *{box-sizing:border-box}body{margin:0;color:#10283e;font-family:system-ui,sans-serif}
      #y4{position:relative;overflow:hidden;width:${width * scale}px;height:${height * scale}px;background:white;
        --left:${area.x}%;--top:${area.y}%;--width:${area.w}%;--height:${area.h}%;
        --border:${4 * scale}px;--bar:${(phone ? phoneToolbar : history ? 14 : 54) * scale}px;--radius:${(customization.radius ?? (phone ? 60 : history ? 6 : 24)) * scale}px}
      .shot,.closing{position:absolute;inset:0;background:linear-gradient(150deg,white 45%,${gradient})}
      .shot{background:${customization.background === 'white' ? 'white' : `linear-gradient(150deg,white 45%,${gradient})`}}
      header{position:absolute;left:${headerArea[0]}%;top:${headerArea[1]}%;width:${headerArea[2]}%;height:${headerArea[3]}%;overflow:hidden}
      header p{font-weight:800;text-transform:uppercase;letter-spacing:.08em;font-size:${23 * scale}px;color:#17533d;margin:0}
      h1{margin:.24em 0;font-family:${fonts[settings.style?.font ?? (history ? 'editorial' : 'system')]};font-size:${(portrait ? 69 : 72) * customization.textSize / 100 * scale}px;line-height:1.02;letter-spacing:-.055em;overflow-wrap:anywhere}
      ${customization.graphics ? `header::after{content:'';display:block;width:28%;height:${5 * scale}px;background:${accent}}` : ''}
      .browser,.footage{position:absolute;left:var(--left);top:var(--top);width:var(--width);height:var(--height)}
      .browser{overflow:hidden;background:#f4faff;border:var(--border) solid ${accent};border-radius:var(--radius);
        box-shadow:0 ${18 * scale}px ${42 * scale}px #10283e33}
      .toolbar{height:var(--bar);display:flex;align-items:center;gap:${9 * scale}px;padding:0 ${18 * scale}px;background:#e2eef7}
      .toolbar i{width:${13 * scale}px;aspect-ratio:1;background:#177557;border-radius:50%}
      .toolbar i:nth-child(2){background:${accent}}.toolbar i:nth-child(3){background:#10283e}
      .toolbar span{width:62%;height:42%;background:white;border-radius:1rem;margin-left:4%}
      .phone .browser{border-color:#10283e;background:#10283e}.phone .toolbar{background:#10283e;justify-content:center}
      .phone .speaker{width:27%;height:48%;margin:0;background:#637b8e}
      .history .toolbar{background:#10283e}.history .archive-mark{background:${accent};width:16%}
      .chapters{position:absolute;left:${portrait ? 9 : 77}%;top:${portrait ? 74 : 31}%;width:${portrait ? 82 : 19}%;margin:0;
        list-style:none;padding:0 0 0 ${12 * scale}px;border-left:2px solid ${accent};color:#526679;font-size:${29 * scale}px}
      .chapters li{margin:${12 * scale}px 0;padding:${8 * scale}px}.chapters .active{background:${gradient};color:#10283e;font-weight:800}
      .footage{left:calc(var(--left) + var(--border));top:calc(var(--top) + var(--bar) + var(--border));
        width:calc(var(--width) - 2 * var(--border));height:calc(var(--height) - var(--bar) - 2 * var(--border));
        border-radius:0 0 var(--radius) var(--radius);background:#101c2b;clip-path:inset(var(--zoom-inset))}
      .missing{display:grid;place-items:center;height:80%;color:#891d26;font-weight:700;font-size:${36 * scale}px}
      .logo{position:absolute;${settings.logoPosition === 'right' ? 'right' : 'left'}:7%;top:5%;width:12%;height:5%;object-fit:contain}
      .closing{display:grid;place-items:center;text-align:center}.closing img{width:${240 * scale}px;height:${155 * scale}px;object-fit:contain}
      .editorial h1{font-family:inherit}.editorial-graphic i{display:block}
      ${recipe?.reveal !== 'still' && recipe ? `.editorial.animated .editorial-title,.editorial.animated .editorial-graphic{animation:editorial-enter .46s ease-out both}
        ${recipe.treatment ? '.editorial.animated .editorial-graphic{animation-delay:.1s}' : ''}
        @keyframes editorial-enter{from{${css(editorialEntrance(recipe,motion,scale))}}to{opacity:1;transform:none;clip-path:none}}` : ''}
      .outro strong{display:block;font-size:${94 * scale}px;letter-spacing:-.055em;color:#101820}
      .outro strong::after{display:block;content:'';margin:.1em auto 0;width:55%;height:${8 * scale}px;background:${accent}}
      .shot.animated header,.outro div{animation:reveal .55s ease-out both}
      .overlay{background:none;align-items:end;padding-bottom:4%}.overlay div{background:#fffefb;padding:.5em 1em;border-radius:var(--radius)}
      .overlay strong{font-size:${62 * scale}px}.overlay img{height:${86 * scale}px}
      .footage.animated{animation-duration:.25s;animation-timing-function:ease-out;animation-fill-mode:both}
      .footage.slide{animation-name:slide}.footage.fade{animation-name:fade}.footage.wipe{animation-name:wipe}
      ${cameras.join('\n')}
      @keyframes slide{from{transform:translateX(${25 * scale * motion}px)}to{transform:none}}
      @keyframes fade{from{opacity:${1 - .6 * motion}}to{opacity:1}}
      @keyframes wipe{from{clip-path:inset(var(--zoom-inset) calc(var(--zoom-inset) + ${40 * motion}%) var(--zoom-inset) var(--zoom-inset))}
        to{clip-path:inset(var(--zoom-inset))}}
      @keyframes reveal{from{transform:translateY(${32 * scale * motion}px);opacity:${1 - .45 * motion}}to{transform:none;opacity:1}}
      ${[...fontStyles.values()].join('\n')}
    </style></head><body><main id="y4" class="${phone ? 'phone' : history ? 'history' : 'walkthrough'}" data-composition-id="y4" data-no-timeline data-start="0"
      data-duration="${frames / fps}" data-width="${width * scale}" data-height="${height * scale}">${sections.join('\n')}</main></body></html>`;
}
