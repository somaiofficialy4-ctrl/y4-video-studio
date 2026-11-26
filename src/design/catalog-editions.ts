import { authorCategory, type CategoryBrief } from './catalog-directions.ts';

const briefs = [
// Expansion batches are grouped by category. Baseline counts include the legacy engines and authored editorials.
  // Batch 1.
  { category: 'Cinematic Technology', name: 'Cinema', label: 'Muuqaalka', remotion: 1, hyperframes: 1,
    shape: 'wide', motif: 'aperture', first: 2, next: 3, inset: 0 },
  { category: 'Minimalist Professional', name: 'Studio', label: 'Aragti', remotion: 1, hyperframes: 1,
    shape: 'balanced', motif: 'focus', first: 4, next: 9, inset: 4 },
  { category: 'Futuristic Technology', name: 'Future', label: 'Jiilka cusub', remotion: 1, hyperframes: 1,
    shape: 'balanced', motif: 'stack', first: 9, next: 7, inset: 1 },
  { category: '3D Motion Graphics', name: 'Motion Depth', label: 'Lakabyada', remotion: 1, hyperframes: 1,
    shape: 'balanced', motif: 'stack', first: 5, next: 3, inset: 6 },
  { category: 'Experimental Motion Design', name: 'Motion Lab', label: 'Tijaabada muuqaalka', remotion: 1, hyperframes: 1,
    shape: 'balanced', motif: 'aperture', first: 18, next: 9, inset: 11 },
  // Batch 2.
  { category: 'Technology News', name: 'Newsroom', label: 'Wararka teknolojiyadda', remotion: 2, hyperframes: 1,
    shape: 'wide', motif: 'signal', first: 0, next: 7, inset: 2 },
  { category: 'AI News and Updates', name: 'AI Desk', label: 'Wararka AI', remotion: 2, hyperframes: 3,
    shape: 'wide', motif: 'index', first: 1, next: 3, inset: 6 },
  { category: 'Breaking News', name: 'Dispatch', label: 'War degdeg ah', remotion: 1, hyperframes: 2,
    shape: 'wide', motif: 'signal', first: 9, next: 9, inset: 0 },
  { category: 'Gaming News', name: 'Games Desk', label: 'Wararka ciyaaraha', remotion: 1, hyperframes: 1,
    shape: 'wide', motif: 'aperture', first: 2, next: 7, inset: 4 },
  { category: 'Cybersecurity Alerts', name: 'Security Desk', label: 'Digniin amni', remotion: 2, hyperframes: 1,
    shape: 'balanced', motif: 'signal', first: 11, next: 3, inset: 8 },
  // Batch 3.
  { category: 'Website Demonstration', name: 'Web Demo', label: 'Bogga iyo shaqadiisa', remotion: 2, hyperframes: 2,
    shape: 'wide', motif: 'brackets', first: 1, next: 9, inset: 1 },
  { category: 'Mobile App Showcase', name: 'App Demo', label: 'Barnaamijka mobilka', remotion: 1, hyperframes: 2,
    shape: 'tall', motif: 'focus', first: 7, next: 3, inset: 0 },
  { category: 'AI Product Showcase', name: 'AI Showcase', label: 'Aaladda AI', remotion: 2, hyperframes: 1,
    shape: 'balanced', motif: 'focus', first: 4, next: 7, inset: 3 },
  { category: 'Product Reviews', name: 'Review Desk', label: 'Dib u eegis', remotion: 2, hyperframes: 1,
    shape: 'balanced', motif: 'compare', first: 8, next: 9, inset: 5 },
  { category: 'Software Comparison', name: 'Comparison Desk', label: 'Kala doorasho', remotion: 2, hyperframes: 1,
    shape: 'wide', motif: 'compare', first: 13, next: 3, inset: 3 },
] as const satisfies readonly CategoryBrief[];

export type RemotionEditionId = `rm-edition-${string}-${number}`;
export type HyperFramesEditionId = `hf-edition-${string}-${number}`;

export const remotionEditions = briefs.flatMap((brief) => authorCategory(brief, 'rm'));
export const hyperframesEditions = briefs.flatMap((brief) => authorCategory(brief, 'hf'));
