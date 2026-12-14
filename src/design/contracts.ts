import type { ImportedFont } from '../typography/catalog.ts';
import type { TypographySettings } from '../typography/settings.ts';

export const templates = {
  news: { name: 'Modern Tech News', description: 'Editorial headline, live ticker motif and a newsroom frame.' },
  showcase: { name: 'AI Product Showcase', description: 'A floating product stage with a focused reveal.' },
  demo: { name: 'Website and App Demonstration', description: 'A readable browser frame with guided visual cues.' },
  comparison: { name: 'Software Comparison', description: 'Two facing panels with alternating footage and a shared axis.' },
  alert: { name: 'Cybersecurity Alert', description: 'A warning rail, restrained red accents and a scan sweep.' },
  documentary: { name: 'Documentary Chapter', description: 'Wide film panel, serif chapter headline, and synchronized scene progress.' },
  terminal: { name: 'Terminal Walkthrough', description: 'A tall console frame with a sequenced caret and a side-by-side code review layout.' },
  explainer: { name: 'Technology Explainer', description: 'Chapter markers and a progressive visual path.' },
} as const;
export type Template = keyof typeof templates;
export type RemotionTemplateId = Template | import('./editorial-recipes.ts').RemotionEditorialId;
export type Format = 'landscape' | 'portrait';
export const fps = 30;
export const totalFrames = 60 * fps;
export const outroStart = 58 * fps;
export const dimensions = {
  landscape: { width: 1920, height: 1080 },
  portrait: { width: 1080, height: 1920 },
} satisfies Record<Format, { width: number; height: number }>;

export interface DesignSettings {
  template: RemotionTemplateId | import('./hyperframes.ts').HyperFramesTemplateId | 'automatic';
  motion: number;
  transition: 'slide' | 'wipe' | 'fade';
  accent: string;
  gradient: string;
  logoPosition: 'left' | 'right';
  typography?: TypographySettings;
  style?: import('./style.ts').DesignStyle;
}
export const defaultDesign: DesignSettings = {
  template: 'automatic', motion: 55, transition: 'slide',
  accent: '#38BDF8', gradient: '#E0F2FE', logoPosition: 'left',
};
export interface DesignClip {
  edit?: 'detail' | 'motion';
  id: string;
  from: number;
  frames: number;
  trim: number;
  width: number;
  height: number;
  framing: Record<Format, 'cover' | 'contain'>;
  provenance: 'AI illustration' | 'Website recording' | 'Product footage' | 'Stock footage' | 'Approved footage';
  url?: string;
}
export interface DesignScene {
  index: number;
  from: number;
  frames: number;
  clips: DesignClip[];
  motion?: boolean;
  branding?: boolean;
  template?: import('./catalog.ts').TemplateId;
  typography?: TypographySettings;
  typographyContext?: string;
}
export interface DesignManifest {
  importedFonts?: ImportedFont[];
  title: string;
  scenes: DesignScene[];
  narration?: string;
  narrationFrames: number;
  logo?: string;
}
export interface DesignState {
  draftPreview?: boolean;
  timelineEpoch?: number;
  preview: import('./timing.ts').PreviewTiming;
  narrationSeconds: number | null;
  settings: DesignSettings;
  recommendation: Template;
  reason: string;
  revision: number;
  approval: 'draft' | 'approved' | 'outdated';
  issues: string[];
  manifest: DesignManifest;
}
export interface QualityFinding {
  check: 'black' | 'frozen' | 'silent' | 'relevance' | 'text';
  from: number;
  to: number;
  detail: string;
}
export interface DesignApi {
  importedFonts(): Promise<ImportedFont[]>;
  importFont(input: { authorized: boolean }): Promise<ImportedFont | null>;
  gallery(): Promise<import('./catalog.ts').GalleryPreferences>;
  setFavorite(input: { id: import('./catalog.ts').TemplateId; favorite: boolean }): Promise<import('./catalog.ts').GalleryPreferences>;
  state(project: string): Promise<DesignState>;
  save(input: { project: string; revision: number; settings: DesignSettings }): Promise<DesignState>;
  approve(input: { project: string; revision: number }): Promise<DesignState>;
  importLogo(input: { project: string; revision: number }): Promise<DesignState | null>;
  renderProductionReview(input: { project: string; revision: number; format: Format }): Promise<{ url: string; findings?: QualityFinding[] }>;
  renderHyperFramesPreview(input: { project: string; revision: number; format: Format }): Promise<{ url: string }>;
  saveAnalysisProxy(input: {
    project: string; revision: number; format: Format;
    confirmed: boolean; reviewUrl: string;
  }): Promise<boolean>;
  cancelRender(): Promise<void>;
  renderProof(input: { project: string; revision: number; format: Format; segment?: 'opening' | 'outro' }): Promise<{ url: string }>;
}
export const designChannels = {
  importedFonts: 'design:imported-fonts', importFont: 'design:import-font',
  gallery: 'design:gallery', setFavorite: 'design:favorite',
  saveAnalysisProxy: 'design:save-analysis-proxy',
  state: 'design:state', save: 'design:save', approve: 'design:approve',
  importLogo: 'design:logo', renderProof: 'design:proof',
  renderProductionReview: 'design:production-review', renderHyperFramesPreview: 'design:hf-preview', cancelRender: 'design:cancel-render',
} as const satisfies Record<keyof DesignApi, string>;
