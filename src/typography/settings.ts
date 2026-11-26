import { animationsById, designsById, effectsById, fontById } from './catalog.ts';

export interface TypographySettings {
  design: string;
  font?: string;
  pairing?: string;
  animation?: string;
  effect?: string;
  weight?: number;
  size?: number;
  tracking?: number;
  leading?: number;
  align?: 'left' | 'center' | 'right';
  position?: 'top' | 'center' | 'bottom';
  color?: string;
  gradient?: string;
  speed?: number;
  intensity?: number;
  outline?: boolean;
  shadow?: boolean;
  highlight?: boolean;
  panel?: boolean;
}

export const defaultTypography: TypographySettings = { design: 'automatic' };

export const numericRules = {
  weight: [100, 900], size: [60, 135], tracking: [-8, 10], leading: [95, 145],
  speed: [50, 200], intensity: [0, 100],
} as const;

export function validateTypography(input: unknown, imported: (id: string) => boolean = () => false): TypographySettings {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new Error('Choose valid typography settings.');
  const value = input as Record<string, unknown>;
  if (typeof value.design !== 'string' || (value.design !== 'automatic' && !designsById.has(value.design))) {
    throw new Error('Choose a registered text design.');
  }
  const result: TypographySettings = { design: value.design };
  for (const [key, allowed] of [['font', fontById], ['pairing', fontById], ['animation', animationsById], ['effect', effectsById]] as const) {
    const item = value[key];
    if (item === undefined) continue;
    if (typeof item !== 'string' || (!allowed.has(item) && !((key === 'font' || key === 'pairing') && imported(item)))) throw new Error('Choose a registered typography option.');
    result[key] = item;
  }
  for (const key of Object.keys(numericRules) as (keyof typeof numericRules)[]) {
    const item = value[key];
    const [min, max] = numericRules[key];
    if (item === undefined) continue;
    if (typeof item !== 'number' || !Number.isInteger(item) || item < min || item > max) throw new Error('Typography value is out of range.');
    result[key] = item;
  }
  for (const key of ['color', 'gradient'] as const) {
    const item = value[key];
    if (item === undefined) continue;
    if (typeof item !== 'string' || !/^#[0-9a-f]{6}$/i.test(item)) throw new Error('Choose a six-digit text color.');
    result[key] = item;
  }
  for (const key of ['outline', 'shadow', 'highlight', 'panel'] as const) {
    if (value[key] === undefined) continue;
    if (typeof value[key] !== 'boolean') throw new Error('Choose valid text effect controls.');
    result[key] = value[key];
  }
  const { align, position } = value;
  if (align !== undefined) {
    if (align !== 'left' && align !== 'center' && align !== 'right') throw new Error('Choose a valid alignment.');
    result.align = align;
  }
  if (position !== undefined) {
    if (position !== 'top' && position !== 'center' && position !== 'bottom') throw new Error('Choose a valid text position.');
    result.position = position;
  }
  return result;
}
