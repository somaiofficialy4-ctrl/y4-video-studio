import type { ScriptVersion } from './research-contracts.ts';

export const maxImportLength = 64_000;
export const maxScriptImportLength = 8_000;
export const importKinds = ['content', 'script'] as const;
export const importLanguages = ['Somali', 'English'] as const;
export const transformModes = ['improve', 'translate', 'summarize'] as const;
export type ImportKind = (typeof importKinds)[number];
export type ImportLanguage = (typeof importLanguages)[number];
export type TransformMode = (typeof transformModes)[number];

export interface ImportSource {
  id: string;
  kind: ImportKind;
  language: ImportLanguage;
  format: 'text' | 'markdown';
  label: string;
  file: string;
  links: string[];
  text: string;
  created: number;
}
export interface EvidenceRef { report: string; index: number }
export interface EvidenceOption extends EvidenceRef { text: string; url: string }
export interface ImportReview {
  verdict: 'no-factual-claims' | 'verified';
  evidence: EvidenceRef[];
  rights: string;
}
export interface ContentState {
  sources: Omit<ImportSource, 'text'>[];
  script: ScriptVersion | null;
  wordsPerMinute: number;
  review: ImportReview | null;
  evidence: EvidenceOption[];
}

export interface ContentApi {
  state(project: string): Promise<ContentState>;
  source(input: { project: string; id: string }): Promise<ImportSource>;
  saveSource(input: Omit<ImportSource, 'id' | 'created'> & { project: string }): Promise<ImportSource>;
  draft(input: { project: string; id: string; revision: number; text: string; language: ImportLanguage; addHook: boolean }): Promise<ScriptVersion>;
  transform(input: { project: string; id: string; mode: TransformMode; text: string; confirmed: boolean }): Promise<string>;
  review(input: ImportReview & { project: string; revision: number; confirmed: boolean }): Promise<ImportReview>;
}

export const contentChannels = {
  state: 'content:state', source: 'content:source', saveSource: 'content:save-source',
  draft: 'content:draft', transform: 'content:transform', review: 'content:review',
} as const satisfies Record<keyof ContentApi, string>;

export const hasY4Hook = (text: string) => /^Ma ogtahay\b/i.test(text.trimStart());
