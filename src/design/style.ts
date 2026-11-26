export const fonts = {
  system: 'system-ui, sans-serif',
  editorial: 'Georgia, serif',
  mono: '"Liberation Mono", monospace',
} as const;

export interface DesignStyle {
  font: keyof typeof fonts;
  textSize: number;
  frameSize: number;
  radius: number | null;
  focusX: number;
  focusY: number;
  cameraZoom: number;
  graphics: boolean;
  background: 'gradient' | 'white';
}

export const defaultStyle: DesignStyle = {
  font: 'system', textSize: 100, frameSize: 100, radius: null, focusX: 50, focusY: 50,
  cameraZoom: 0, graphics: true, background: 'gradient',
};

export const styleRanges = {
  textSize: { label: 'Headline size', min: 80, max: 120 },
  frameSize: { label: 'Footage frame size', min: 80, max: 105 },
  focusX: { label: 'Footage horizontal focus', min: 0, max: 100 },
  focusY: { label: 'Footage vertical focus', min: 0, max: 100 },
  cameraZoom: { label: 'Camera zoom', min: 0, max: 12 },
} as const;

export function sizedArea(area: { x: number; y: number; w: number; h: number }, percent: number) {
  if (percent === 100) return area;
  const w = Math.min(94, area.w * percent / 100);
  const h = Math.min(94, area.h * percent / 100);
  return { w, h, x: Math.max(3, Math.min(97 - w, area.x + (area.w - w) / 2)),
    y: Math.max(3, Math.min(97 - h, area.y + (area.h - h) / 2)) };
}
