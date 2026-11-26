import { defaultStyle, fonts, sizedArea } from './style.ts';
import { dimensions, fps, type DesignSettings, type DesignManifest, type Format } from './contracts.ts';

export const hyperframesTemplate = {
  id: 'hf-interface-walkthrough',
  name: 'Interface Walkthrough',
  category: 'Website Demonstration',
  description: 'Browser chrome, a responsive headline, and a numbered demonstration sequence.',
} as const;

const escape = (value: string) => value.replace(/[&<>"']/g, (character) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);
const color = (value: string, fallback: string) => /^#[\da-f]{6}$/i.test(value) ? value : fallback;

export function walkthroughHtml({ manifest, settings, format, from, frames, outroFrom, scale, asset }: {
  manifest: DesignManifest; settings: DesignSettings; format: Format;
  from: number; frames: number; outroFrom: number; scale: number; asset: (id: string) => string | undefined;
}) {
  const { width, height } = dimensions[format];
  const portrait = format === 'portrait';
  const customization = settings.style ?? defaultStyle;
  const area = sizedArea(portrait ? { x: 7, y: 37, w: 86, h: 49 } : { x: 36, y: 19, w: 58, h: 68 }, customization.frameSize);
  const end = from + frames;
  const logo = asset('logo');
  const accent = color(settings.accent, '#38BDF8');
  const gradient = color(settings.gradient, '#E0F2FE');
  const motion = Math.max(0, Math.min(100, settings.motion)) / 100;
  const transition = settings.transition === 'wipe' || settings.transition === 'fade' ? settings.transition : 'slide';
  const timing = (id: string, start: number, stop: number, track: number) =>
    `id="${id}" data-start="${(start - from) / fps}" data-duration="${(stop - start) / fps}" data-track-index="${track}"`;
  const sections: string[] = [];
  let serial = 0;
  function shot(start: number, stop: number, label: string, video?: string, trim = 0, contain = false, animate = true) {
    start = Math.max(start, from);
    stop = Math.min(end, stop);
    if (stop <= start) return;
    const id = ++serial;
    sections.push(`<section class="clip shot${animate && motion ? ' animated' : ''}" ${timing(`shot-${id}`, start, stop, 0)}>
      <header><p>${escape(label)}</p><h1>${escape(manifest.title)}</h1></header>
      <div class="browser"><div class="toolbar"><i></i><i></i><i></i><span></span></div>
      ${video ? '' : '<div class="missing">Missing approved footage</div>'}</div>
    </section>`);
    if (video) {
      const zoom = contain ? 1 : 1 + customization.cameraZoom / 100;
      const inset = 50 * (1 - 1 / zoom);
      sections.push(`<video ${timing(`video-${id}`, start, stop, 1)} class="clip footage${animate && motion ? ` animated ${transition}` : ''}"
        src="${escape(video)}" muted playsinline data-volume="0" data-media-start="${trim / fps}"
        style="object-fit:${contain ? 'contain' : 'cover'};object-position:${customization.focusX}% ${customization.focusY}%;
        scale:${zoom};--zoom-inset:${inset}%"></video>`);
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
        const name = `Step ${scene.index + 1}`;
        if (cursor < start) shot(cursor, start, name);
        const source = asset(clip.id);
        shot(start, stop, source ? `${name} · ${clip.provenance}` : name,
          source, clip.trim + start - clip.from, clip.framing[format] === 'contain', scene.motion !== false);
        cursor = stop;
      }
      if (cursor < sceneEnd) shot(cursor, sceneEnd, `Step ${scene.index + 1}`);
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
        --border:${4 * scale}px;--bar:${54 * scale}px;--radius:${(customization.radius ?? 24) * scale}px}
      .shot,.closing{position:absolute;inset:0;background:linear-gradient(150deg,white 45%,${gradient})}
      .shot{background:${customization.background === 'white' ? 'white' : `linear-gradient(150deg,white 45%,${gradient})`}}
      header{position:absolute;left:7%;top:${portrait ? 13 : 29}%;width:${portrait ? 86 : 24}%;height:${portrait ? 23 : 52}%;overflow:hidden}
      header p{font-weight:800;text-transform:uppercase;letter-spacing:.08em;font-size:${23 * scale}px;color:#17533d;margin:0}
      h1{margin:.24em 0;font-family:${fonts[customization.font]};font-size:${(portrait ? 69 : 72) * customization.textSize / 100 * scale}px;line-height:1.02;letter-spacing:-.055em;overflow-wrap:anywhere}
      ${customization.graphics ? `header::after{content:'';display:block;width:28%;height:${5 * scale}px;background:${accent}}` : ''}
      .browser,.footage{position:absolute;left:var(--left);top:var(--top);width:var(--width);height:var(--height)}
      .browser{overflow:hidden;background:#f4faff;border:var(--border) solid ${accent};border-radius:var(--radius);
        box-shadow:0 ${18 * scale}px ${42 * scale}px #10283e33}
      .toolbar{height:var(--bar);display:flex;align-items:center;gap:${9 * scale}px;padding:0 ${18 * scale}px;background:#e2eef7}
      .toolbar i{width:${13 * scale}px;aspect-ratio:1;background:#177557;border-radius:50%}
      .toolbar i:nth-child(2){background:${accent}}.toolbar i:nth-child(3){background:#10283e}
      .toolbar span{width:62%;height:42%;background:white;border-radius:1rem;margin-left:4%}
      .footage{left:calc(var(--left) + var(--border));top:calc(var(--top) + var(--bar) + var(--border));
        width:calc(var(--width) - 2 * var(--border));height:calc(var(--height) - var(--bar) - 2 * var(--border));
        border-radius:0 0 var(--radius) var(--radius);background:#101c2b;clip-path:inset(var(--zoom-inset))}
      .missing{display:grid;place-items:center;height:80%;color:#891d26;font-weight:700;font-size:${36 * scale}px}
      .logo{position:absolute;${settings.logoPosition === 'right' ? 'right' : 'left'}:7%;top:5%;width:12%;height:5%;object-fit:contain}
      .closing{display:grid;place-items:center;text-align:center}.closing img{width:${240 * scale}px;height:${155 * scale}px;object-fit:contain}
      .outro strong{display:block;font-size:${94 * scale}px;letter-spacing:-.055em;color:#101820}
      .outro strong::after{display:block;content:'';margin:.1em auto 0;width:55%;height:${8 * scale}px;background:${accent}}
      .shot.animated header,.outro div{animation:reveal .55s ease-out both}
      .overlay{background:none;align-items:end;padding-bottom:4%}.overlay div{background:#fffefb;padding:.5em 1em;border-radius:var(--radius)}
      .overlay strong{font-size:${62 * scale}px}.overlay img{height:${86 * scale}px}
      .footage.animated{animation-duration:.25s;animation-timing-function:ease-out;animation-fill-mode:both}
      .footage.slide{animation-name:slide}.footage.fade{animation-name:fade}.footage.wipe{animation-name:wipe}
      @keyframes slide{from{transform:translateX(${25 * scale * motion}px)}to{transform:none}}
      @keyframes fade{from{opacity:${1 - .6 * motion}}to{opacity:1}}
      @keyframes wipe{from{clip-path:inset(var(--zoom-inset) calc(var(--zoom-inset) + ${40 * motion}%) var(--zoom-inset) var(--zoom-inset))}
        to{clip-path:inset(var(--zoom-inset))}}
      @keyframes reveal{from{transform:translateY(${32 * scale * motion}px);opacity:${1 - .45 * motion}}to{transform:none;opacity:1}}
    </style></head><body><main id="y4" data-composition-id="y4" data-no-timeline data-start="0"
      data-duration="${frames / fps}" data-width="${width * scale}" data-height="${height * scale}">${sections.join('\n')}</main></body></html>`;
}
