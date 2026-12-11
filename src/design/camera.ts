import { fps, type DesignClip, type DesignSettings, type Format } from './contracts.ts';
import type { DesignStyle } from './style.ts';

// All motion is evaluated in original clip frames, including partial proof renders.
export function cameraAt(clip: DesignClip, format: Format, stageAspect: number, style: DesignStyle, strength: number, frame: number) {
  const ratio = clip.width / clip.height / stageAspect;
  const cover = clip.edit === 'motion' && clip.framing[format] === 'cover' && Math.min(ratio, 1 / ratio) >= .78;
  const progress = Math.max(0, Math.min(1, frame / Math.max(1, clip.frames - 1)));
  const direction = Math.floor(clip.from / fps) % 2 ? -1 : 1;
  const amount = cover ? strength * Math.min(1, Math.max(0, clip.frames / fps - 1) / 3) : 0;
  const travel = (progress - .5) * direction * amount * 18;
  const clamp = (n: number) => Math.min(100, Math.max(0, n));
  const x = clamp(style.focusX + (ratio >= 1 ? travel : 0));
  const y = clamp(style.focusY + (ratio < 1 ? travel : 0));
  const scale = cover ? 1 + style.cameraZoom / 100 + amount * .045 * progress : 1;
  return { cover, scale, position: `${x}% ${y}%` };
}

// Cut directly into demonstrations and very short inserts. Other shots ease
// in over existing frames; no overlapping media or change to narration timing.
export function entryAt(clip: DesignClip, sceneStart: number, settings: Pick<DesignSettings, 'motion' | 'transition'>, frame: number) {
  const boundary = clip.from === sceneStart;
  const length = clip.edit === 'motion' && settings.motion && clip.frames >= fps && clip.from > 0
    ? Math.min(boundary ? 9 : 5, Math.floor(clip.frames / 6)) : 0;
  const amount = length ? Math.max(0, 1 - frame / length) * settings.motion / 100 : 0;
  const transition = boundary ? settings.transition : 'fade';
  return { length, opacity: transition === 'fade' ? 1 - amount * .45 : 1,
    shift: transition === 'slide' ? amount * 24 : 0, inset: transition === 'wipe' ? amount * 24 : 0 };
}
