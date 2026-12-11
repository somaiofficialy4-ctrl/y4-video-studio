import type { TypographySettings } from '../typography/settings.ts';
import type { TemplateId } from '../design/catalog.ts';
import type { DesignScene } from '../design/contracts.ts';
import type { PreviewTiming } from '../design/timing.ts';
import type { SceneClip } from '../media-contracts.ts';

export interface TimelineClip {
  edit?: 'detail' | 'motion';
  id: string; asset: string; from: number; frames: number; trim: number; framing: SceneClip['framing'];
}
export interface TimelineScene {
  index: number; from: number; frames: number; narration: string; motion: boolean; fillFromStoryboard?: boolean; template?: TemplateId; typography?: TypographySettings; clips: TimelineClip[];
}
export interface TimelineContent {
  source: { script: number; voice: string; storyboard: string };
  narrationFrames: number;
  scenes: TimelineScene[];
}
export interface TimelineIssue {
  code: 'source' | 'narration' | 'missing' | 'gap' | 'overlap' | 'bounds';
  message: string;
}
export interface TimelineState {
  publicationHeadline: string;
  version: number | null;
  epoch: number;
  canUndo: boolean;
  canRedo: boolean;
  canImport: boolean;
  importBlocker: string | null;
  storyboardChanged: boolean;
  canReconcile?: boolean;
  content: TimelineContent | null;
  preview: PreviewTiming;
  previewScenes: DesignScene[];
  issues: TimelineIssue[];
  narrationUrl: string | null;
  hasLogo: boolean;
  history: { version: number; parent: number | null; operation: string }[];
  assets: { id: string; title: string; frames: number; generated: boolean; scenes: number[] | null }[];
}
export type TimelineEdit =
  | { kind: 'director-look'; looks: import('../director-contracts.ts').SceneLook[] }
  | { kind: 'design-all'; mode: 'automatic' | 'reset'; format: import('../design/contracts.ts').Format }
  | { kind: 'typography'; scene: number; typography: TypographySettings | null }
  | { kind: 'design'; scene: number; template: TemplateId | 'automatic' | null; format?: import('../design/contracts.ts').Format }
  | { kind: 'scene'; scene: number; frames: number; motion: boolean }
  | { kind: 'clip'; scene: number; clip: string; from: number; frames: number; trim: number }
  | { kind: 'add'; scene: number; asset: string; from: number; frames: number; trim: number }
  | { kind: 'remove'; scene: number; clip: string };
export interface TimelineApi {
  state(project: string): Promise<TimelineState>;
  change(input: { project: string; epoch: number; edit: TimelineEdit | 'import' | 'undo' | 'redo' }): Promise<TimelineState>;
}
export const timelineChannels = { state: 'timeline:state', change: 'timeline:change' } as const;
