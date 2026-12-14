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
export const draftPreviewWarning = 'Draft Preview — factual verification pending. Not ready for publication.';
export const claimStatuses = ['unverified', 'partially verified', 'verified', 'disputed'] as const;
export type ClaimStatus = (typeof claimStatuses)[number];
export interface ClaimSource {
  url: string; title: string; excerpt: string; kind: 'official' | 'publication' | 'web' | 'manual';
}
export interface ScriptClaim {
  id: string; text: string; query: string; status: ClaimStatus; excluded: boolean; note: string;
  sources: ClaimSource[]; supporting: string[]; feedback: string[];
  reviewed?: { reviewer: 'local-editor'; at: number };
  evidenceToken?: string;
}

export interface ContentState {
  sources: Omit<ImportSource, 'text'>[];
  script: ScriptVersion | null;
  wordsPerMinute: number;
  review: ImportReview | null;
  evidence: EvidenceOption[];
  claims: ScriptClaim[];
  preview: boolean;
}

export interface ContentApi {
  preview(project: string): Promise<boolean>;
  enablePreview(input: { project: string; revision: number }): Promise<void>;
  searchClaim(input: { project: string; revision: number; claim: string; query: string }): Promise<ScriptClaim>;
  addClaimSource(input: { project: string; revision: number; claim: string; url: string; title: string; excerpt: string }): Promise<ScriptClaim>;
  markClaim(input: { project: string; revision: number; claim: string; status: ClaimStatus; excluded: boolean;
    note: string; supporting: string[]; evidenceToken: string }): Promise<ScriptClaim>;
  state(project: string): Promise<ContentState>;
  source(input: { project: string; id: string }): Promise<ImportSource>;
  saveSource(input: Omit<ImportSource, 'id' | 'created'> & { project: string }): Promise<ImportSource>;
  draft(input: { project: string; id: string; revision: number; text: string; language: ImportLanguage; addHook: boolean; publicationHeadline?: string }): Promise<ScriptVersion>;
  transform(input: { project: string; id: string; mode: TransformMode; text: string; confirmed: boolean }): Promise<string>;
  review(input: ImportReview & { project: string; revision: number; confirmed: boolean }): Promise<ImportReview>;
}

export const contentChannels = {
  preview: 'content:preview', enablePreview: 'content:enable-preview', searchClaim: 'content:search-claim',
  addClaimSource: 'content:add-claim-source', markClaim: 'content:mark-claim',
  state: 'content:state', source: 'content:source', saveSource: 'content:save-source',
  draft: 'content:draft', transform: 'content:transform', review: 'content:review',
} as const satisfies Record<keyof ContentApi, string>;

export const hasY4Hook = (text: string) => /^Ma ogtahay\b/i.test(text.trimStart());
