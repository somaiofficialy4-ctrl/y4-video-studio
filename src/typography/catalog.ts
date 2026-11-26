import manifest from './fonts.json';

export interface RegisteredFont { id: string; name: string; category: string; widths: number[]; weights: number[] }
export type FontExtension = 'ttf' | 'otf' | 'woff' | 'woff2';
export interface ImportedFont extends RegisteredFont { extension: FontExtension; url: string }
export const fonts = manifest as RegisteredFont[];
export const fontById = new Map(fonts.map((font) => [font.id, font]));

const arrangements = [
  ['Lead', 'stack', 'left', 1], ['Centered Feature', 'stack', 'center', 1], ['Right Column', 'stack', 'right', 1],
  ['News Rail', 'rail', 'left', 1], ['Editorial Rule', 'rule', 'left', 1], ['Framed Title', 'frame', 'center', 1],
  ['Wide Headline', 'stack', 'center', 0], ['Two-line Deck', 'stack', 'left', 2], ['Three-line Deck', 'stack', 'left', 3],
  ['Keyword Lead', 'lead', 'left', 2], ['Keyword Close', 'close', 'left', 2], ['Headline Placard', 'panel', 'center', 2],
  ['Centered Chapter', 'rule', 'center', 2], ['Compact Brief', 'rail', 'right', 3], ['Split Editorial', 'split', 'left', 2],
] as const;

const directions = [
  ['Signal', 'Modern Technology', 'spacegrotesk', 'inter', 720, -.045, 1.04, 'dark'],
  ['Studio', 'Minimalist', 'manrope', 'inter', 560, -.025, 1.18, 'dark'],
  ['Journal', 'Premium Editorial', 'newsreader', 'manrope', 650, -.032, 1.12, 'first'],
  ['Gate', 'Futuristic', 'orbitron', 'rajdhani', 740, -.02, 1.11, 'first'],
  ['Feature', 'Cinematic', 'cinzel', 'manrope', 650, .023, 1.11, 'last'],
  ['Dispatch', 'Professional News', 'oswald', 'inter', 680, -.018, 1.03, 'first'],
  ['Advisory', 'Cybersecurity', 'rajdhani', 'spacegrotesk', 700, .005, 1.04, 'last'],
  ['Arcade', 'Gaming', 'exo2', 'rajdhani', 840, -.035, 1.04, 'split'],
  ['Archive', 'Documentary', 'cormorantgaramond', 'manrope', 650, -.023, 1.06, 'dark'],
  ['Geometry', 'Geometric', 'poppins', 'inter', 780, -.045, 1.13, 'split'],
  ['Review', 'Modern Sans Serif', 'outfit', 'inter', 680, -.028, 1.14, 'last'],
  ['Terminal', 'Monospace', 'ibmplexmono', 'inter', 700, -.064, 1.12, 'first'],
  ['Benchmark', 'Modern Technology', 'sora', 'manrope', 760, -.04, 1.05, 'split'],
  ['Edition', 'Elegant Serif', 'playfairdisplay', 'inter', 760, -.042, 1.05, 'first'],
  ['Bulletin', 'Bold Headlines', 'anton', 'montserrat', 400, -.016, 1.02, 'last'],
  ['Premiere', 'Cinematic', 'bebasneue', 'outfit', 400, .035, 1.02, 'dark'],
  ['Product', 'Geometric', 'urbanist', 'sora', 650, -.045, 1.1, 'gradient'],
  ['Document', 'Documentary', 'lora', 'manrope', 630, -.035, 1.14, 'gradient'],
  ['Perspective', 'Creative Display', 'bricolagegrotesque', 'inter', 740, -.055, 1.09, 'gradient'],
  ['Field Notes', 'Minimalist', 'montserrat', 'inter', 580, -.035, 1.21, 'last'],
] as const;

const id = (name: string) => name.toLowerCase().replaceAll(' ', '-');

export const textDesigns = directions.flatMap(([direction, category, font, pairing, weight, tracking, leading, emphasis]) =>
  arrangements.map(([arrangement, form, align, lines]) => ({
    id: `${id(direction)}-${id(arrangement)}`, name: `${direction} · ${arrangement}`, category,
    font, pairing, weight, tracking, leading, emphasis, form, align, lines,
  })));

const movements = [
  'Fade', 'Rise', 'Drop', 'Slide Left', 'Slide Right', 'Zoom In', 'Pull Back', 'Rotate In', 'Shutter', 'Focus',
] as const;
const timing = [
  ['Immediate', 8, 0, 2, 0], ['Brisk', 12, 1, 3, 0], ['Measured', 18, 0, 3, 1],
  ['Patient', 26, 2, 2, 1], ['Gradual', 35, 0, 1, 1], ['Delayed', 20, 7, 3, 1],
  ['Staggered', 17, 0, 3, 3], ['Cascade', 22, 2, 2, 5], ['Eased', 24, 1, 4, 2],
  ['Extended', 43, 4, 3, 4],
] as const;
export const textAnimations = movements.flatMap((movement, axis) =>
  timing.map(([name, frames, delay, ease, stagger]) => ({
    id: `${id(movement)}-${id(name)}`, name: `${movement} · ${name}`, category: movement, axis, frames, delay, ease, stagger,
  })));

const surfaces = ['Clean', 'Offset Shadow', 'Outline', 'Layered Depth', 'Gradient', 'Glow', 'Glass', 'Paper', 'Solid Panel', 'Keyline'] as const;
const embellishments = ['Plain', 'Underline', 'Side Rule', 'Bracket', 'Capsule'] as const;
export const textEffects = surfaces.flatMap((surface, mode) => embellishments.map((mark, decoration) => ({
  id: `${id(surface)}-${id(mark)}`, name: `${surface} · ${mark}`, category: surface, mode, decoration,
})));

export const designsById = new Map(textDesigns.map((design) => [design.id, design]));
export const animationsById = new Map(textAnimations.map((animation) => [animation.id, animation]));
export const effectsById = new Map(textEffects.map((effect) => [effect.id, effect]));
export const familyName = (id: string) => `Y4-${id}`;
export const fontFile = (id: string) => `${id}.ttf`;
