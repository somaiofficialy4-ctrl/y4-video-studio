import { hyperframesEditions, remotionEditions } from './catalog-editions.ts';
import { templates, type DesignSettings, type Template } from './contracts.ts';
import { hyperframesEditorial, remotionEditorial, type HyperFramesEditorialId, type RemotionEditorialId } from './editorial-recipes.ts';
import { hyperframesTemplates } from './hyperframes.ts';

export const categories = [
  'Technology News', 'AI News and Updates', 'AI Product Showcase', 'Website Demonstration', 'Mobile App Showcase',
  'Software Comparison', 'Cybersecurity Alerts', 'Technology Explainers', 'Cinematic Technology',
  'Minimalist Professional', 'Futuristic Technology', 'Animated Infographics', '3D Motion Graphics', 'Gaming News',
  'Documentary Technology', 'Breaking News', 'Product Reviews', 'Step-by-Step Tutorials', 'Social Media Technology',
  'Data Visualization', 'Digital Business', 'Programming and Development', 'Open Source Software', 'Technology History',
  'Experimental Motion Design',
] as const;

export type DesignCategory = typeof categories[number];
export type Engine = 'Remotion' | 'HyperFrames';
export type TemplateId = Exclude<DesignSettings['template'], 'automatic'>;
export interface GalleryPreferences {
  favorites: TemplateId[];
  recent: TemplateId[];
}
export interface TemplateEntry {
  id: TemplateId;
  engine: Engine;
  category: DesignCategory;
  name: string;
  description: string;
}

const legacyCategories: Record<Template, DesignCategory> = {
  news: 'Technology News',
  showcase: 'AI Product Showcase',
  demo: 'Website Demonstration',
  comparison: 'Software Comparison',
  alert: 'Cybersecurity Alerts',
  explainer: 'Technology Explainers',
  documentary: 'Documentary Technology',
  terminal: 'Programming and Development',
};

export const catalog: readonly TemplateEntry[] = [
  ...Object.entries(templates).map(([key, details]): TemplateEntry => {
    const id = key as Template;
    return { ...details, id, engine: 'Remotion', category: legacyCategories[id] };
  }),
  ...Object.entries(remotionEditorial).map(([id, design]): TemplateEntry => ({
    id: id as RemotionEditorialId, name: design.name, category: design.category, engine: 'Remotion',
    description: `${design.label} · ${design.frame} footage frame`,
  })),
  ...Object.entries(hyperframesEditorial).map(([id, design]): TemplateEntry => ({
    id: id as HyperFramesEditorialId, name: design.name, category: design.category, engine: 'HyperFrames',
    description: `${design.label} · ${design.frame} footage frame`,
  })),
  ...hyperframesTemplates.map((entry): TemplateEntry => ({ ...entry, engine: 'HyperFrames' })),
  ...remotionEditions.map(({ id, recipe }): TemplateEntry => ({
    id, name: recipe.name, category: recipe.category, engine: 'Remotion',
    description: `${recipe.frame} footage frame · ${recipe.motif} graphics · ${recipe.reveal} entrance`,
  })),
  ...hyperframesEditions.map(({ id, recipe }): TemplateEntry => ({
    id, name: recipe.name, category: recipe.category, engine: 'HyperFrames',
    description: `${recipe.frame} footage frame · ${recipe.motif} graphics · ${recipe.reveal} entrance`,
  })),
];

export function filterCatalog({ engine, category, search }: { engine?: Engine; category?: DesignCategory; search: string }) {
  const terms = search.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return catalog.filter((entry) => {
    if (engine && entry.engine !== engine) return false;
    if (category && entry.category !== category) return false;
    const text = [entry.name, entry.description, entry.category, entry.engine, entry.id].join(' ').toLowerCase();
    return terms.every((term) => text.includes(term));
  });
}
