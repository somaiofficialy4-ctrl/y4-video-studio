import { templates, type DesignSettings, type Template } from './contracts.ts';
import { hyperframesTemplate } from './hyperframes.ts';

export const categories = [
  'Technology News', 'AI News and Updates', 'AI Product Showcase', 'Website Demonstration', 'Mobile App Showcase',
  'Software Comparison', 'Cybersecurity Alerts', 'Technology Explainers', 'Cinematic Technology',
  'Minimalist Professional', 'Futuristic Technology', 'Animated Infographics', '3D Motion Graphics', 'Gaming News',
  'Technology Documentaries', 'Product Launches', 'Breaking News', 'Programming and Coding', 'Digital Tutorials',
  'Data Visualization', 'Social Media Technology', 'Split-Screen Comparisons', 'Animated UI Demonstrations',
  'Professional Editorial', 'Creative Motion Design',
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
};

export const catalog: readonly TemplateEntry[] = [
  ...Object.entries(templates).map(([key, details]): TemplateEntry => {
    const id = key as Template;
    return { ...details, id, engine: 'Remotion', category: legacyCategories[id] };
  }),
  { ...hyperframesTemplate, engine: 'HyperFrames' },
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
