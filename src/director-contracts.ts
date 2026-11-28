import type { VoiceProvider } from './voice-contracts.ts';
import type { Format, QualityFinding } from './design/contracts.ts';
import type { TemplateId } from './design/catalog.ts';
import type { TypographySettings } from './typography/settings.ts';

export const directorSources = ['custom', 'trending', 'imported-content', 'provided-script'] as const;
export type DirectorSource = typeof directorSources[number];
export type DirectorStage = 'topic' | 'script' | 'narration' | 'storyboard' | 'footage' | 'timeline' | 'look' | 'design' | 'preview';
export type DirectorAction = 'storyboard' | 'timeline' | 'reconcile' | 'look';
export type DirectorStatus = 'proposed' | 'active' | 'paused' | 'cancelled' | 'interrupted' | 'approved';
export type DirectorChange = 'approve' | 'pause' | 'resume' | 'cancel' | 'apply' | 'review' | 'finalize' | 'confirm-facts';
export interface SceneLook {
  scene: number;
  template?: TemplateId;
  typography?: TypographySettings;
}
export interface DirectorPlan {
  project: string;
  revision: number;
  source: DirectorSource;
  language: 'English' | 'Somali';
  status: DirectorStatus;
  focus?: DirectorStage;
  focusScene?: number;
  history?: { at: number; kind: Format | 'final'; current: boolean; findings?: QualityFinding[] }[];
  format: Format;
  reviewed: Format[];
  finalCurrent: boolean;
  reviewToken?: string;
  factToken?: string;
  factMode?: 'cited' | 'no-claims';
  voice?: { token: string; provider: VoiceProvider };
  running?: boolean;
  localError?: string;
  activity?: { action: DirectorAction; at: number; status: 'completed' | 'failed' }[];
  editorial?: { revision: number; approved: boolean; history: { revision: number; at: number }[];
    sources: { url: string; checked: boolean }[]; attachedSources: string[]; acceptsEvidence: boolean };
  progress: { completed: number; total: number; active?: string; blockers: string[] };
  steps: { stage: DirectorStage; ready: boolean; detail: string }[];
  issues: string[];
  next?: { action: DirectorAction; token: string; looks?: SceneLook[] };
}
export interface DirectorApi {
  state(project: string): Promise<DirectorPlan | null>;
  propose(input: { project: string; revision: number; source: DirectorSource; request: string; format: Format }): Promise<DirectorPlan>;
  change(input: { project: string; revision: number; change: DirectorChange; token?: string; format?: Format }): Promise<DirectorPlan>;
  attachEditorialEvidence(input: { project: string; scriptRevision: number; urls: string[] }): Promise<DirectorPlan>;
  generateVoice(input: { project: string; revision: number; token: string }): Promise<DirectorPlan>;
  feedback(input: { project: string; revision: number; token: string; accepted: boolean }): Promise<DirectorPlan>;
}
export const directorChannels = {
  attachEditorialEvidence: 'director:editorial-evidence', state: 'director:state', propose: 'director:propose', change: 'director:change', generateVoice: 'director:voice', feedback: 'director:feedback',
} as const;
