import type { Format, Template } from './contracts.ts';

type Area = { x: number; y: number; w: number; h: number };
type Layout = { stage: Area; headline: Area; arrow: [number, number, number]; radius: number };
const area = (x: number, y: number, w: number, h: number): Area => ({ x, y, w, h });

export const layouts: Record<Template, Record<Format, Layout>> = {
  news: {
    landscape: { stage: area(37, 15, 58, 74), headline: area(6, 29, 28, 46), arrow: [28, 77, 0], radius: 22 },
    portrait: { stage: area(6, 39, 88, 48), headline: area(8, 14, 84, 22), arrow: [82, 31, 90], radius: 27 },
  },
  showcase: {
    landscape: { stage: area(24, 29, 70, 63), headline: area(7, 12, 70, 16), arrow: [13, 59, -15], radius: 48 },
    portrait: { stage: area(7, 35, 86, 48), headline: area(8, 15, 84, 16), arrow: [76, 84, -55], radius: 50 },
  },
  demo: {
    landscape: { stage: area(6, 25, 88, 67), headline: area(6, 10, 82, 14), arrow: [86, 15, 115], radius: 18 },
    portrait: { stage: area(5, 32, 90, 56), headline: area(7, 13, 80, 16), arrow: [82, 24, 115], radius: 26 },
  },
  comparison: {
    landscape: { stage: area(9, 25, 64, 66), headline: area(10, 10, 80, 14), arrow: [80, 48, 180], radius: 26 },
    portrait: { stage: area(7, 32, 86, 40), headline: area(8, 14, 84, 14), arrow: [44, 77, -90], radius: 29 },
  },
  alert: {
    landscape: { stage: area(10, 27, 81, 62), headline: area(13, 11, 74, 14), arrow: [86, 14, 130], radius: 10 },
    portrait: { stage: area(10, 35, 84, 48), headline: area(14, 14, 75, 16), arrow: [76, 85, -95], radius: 15 },
  },
  documentary: {
    landscape: { stage: area(5, 32, 90, 54), headline: area(20, 10, 72, 19), arrow: [8, 90, 0], radius: 4 },
    portrait: { stage: area(4, 37, 92, 39), headline: area(10, 18, 79, 17), arrow: [10, 81, 0], radius: 5 },
  },
  terminal: {
    landscape: { stage: area(8, 13, 62, 73), headline: area(73, 29, 23, 46), arrow: [78, 76, 180], radius: 16 },
    portrait: { stage: area(9, 14, 82, 51), headline: area(13, 70, 73, 21), arrow: [80, 69, -90], radius: 19 },
  },
  explainer: {
    landscape: { stage: area(30, 18, 62, 68), headline: area(7, 29, 21, 30), arrow: [15, 72, -22], radius: 34 },
    portrait: { stage: area(9, 34, 82, 45), headline: area(12, 14, 76, 16), arrow: [69, 82, -22], radius: 34 },
  },
};

export function transitionAt(frame: number, frames: number, motion: number, cut: 'slide' | 'wipe' | 'fade') {
  const width = Math.min(Math.floor(frames / 3), Math.round(4 + motion / 10));
  const edge = width && motion ? Math.min(1, Math.min(frame, frames - 1 - frame) / width) : 1;
  const reveal = 1 - (1 - Math.max(0, edge)) ** 3;
  return { opacity: cut === 'fade' ? 0.32 + reveal * 0.68 : 1,
    shift: cut === 'slide' ? (1 - reveal) * motion * 0.85 : 0,
    inset: cut === 'wipe' ? (1 - reveal) * motion * 0.38 : 0 };
}
