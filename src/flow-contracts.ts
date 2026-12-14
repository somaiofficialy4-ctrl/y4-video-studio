export const flowUrl = 'https://labs.google/fx/tools/flow';
export const flowModels = {
  'banana-lite': { label: 'Nano Banana 2 Lite', video: false },
  'banana-21': { label: 'Nano Banana 2.1', video: false },
  'banana-pro': { label: 'Nano Banana Pro', video: false },
  'omni-12': { label: 'Gemini Omni 1.2 Flash', video: true },
  'veo-lite': { label: 'Veo 3.1 Lite', video: true },
  'veo-fast': { label: 'Veo 3.1 Fast', video: true, retires: '2026-12-05' },
  'veo-quality': { label: 'Veo 3.1 Quality', video: true, retires: '2026-12-05' },
} as const;

export type FlowModel = keyof typeof flowModels;
export type FlowPurpose = 'video' | 'image' | 'thumbnail';

export const flowOperations = {
  generate: 'Generate',
  'image-to-video': 'Image to Video',
  'first-last-frame': 'First / Last Frame',
  ingredients: 'Ingredients',
  edit: 'Edit Video',
  extend: 'Extend Video',
  upscale: 'Upscale Video',
} as const;

export type FlowOperation = keyof typeof flowOperations;

export interface FlowWorkflow {
  operation: FlowOperation;
  sourceAssetIds: string[];
  sourceRightsConfirmed: boolean;
  browserCompatibilityConfirmed: boolean;
  outputCount: 1;
  browserCredits: number;
  upscaleResolution?: '720p' | '1080p';
}

export interface FlowChoice {
  model: FlowModel;
  seconds: number;
  resolution: '360p' | '720p';
}
export const flowDays = (date: Date) => {
  const day = date.toISOString().slice(0, 10);
  return { day, month: day.slice(0, 7) };
};
export function flowCost({ model, seconds, resolution }: FlowChoice): number {
  if (!flowModels[model].video) return 0;
  if (model === 'omni-12') {
    if (!Number.isInteger(seconds) || seconds < 3 || seconds > 15) throw new Error('Choose 3–15 seconds for Omni.');
    return (seconds + Math.max(0, seconds - 10)) * (resolution === '720p' ? 3 : 1);
  }
  if (!(model === 'veo-quality' ? [8] : [4, 6, 8]).includes(seconds)) {
    throw new Error('Choose a duration supported by this Veo model.');
  }
  return model === 'veo-lite' ? 10 : model === 'veo-fast' ? 20 : 100;
}

export interface FlowCredits {
  balance: number | null;
  updatedAt: string | null;
  daily: number;
  monthly: number;
  dayUsed: number;
  monthUsed: number;
}
export type FlowCreditSettings = Pick<FlowCredits, 'daily' | 'monthly'> & { balance?: number | null };
export interface FlowScene { index: number; narration: string; authentic: boolean }
export interface FlowDraft extends FlowChoice {
  workflow?: FlowWorkflow;
  project: string; revision: number; scene: number | null; purpose: FlowPurpose; visualDirection: string;
}
export interface FlowRequest extends FlowDraft {
  id: string; prompt: string; credits: number; status: 'reserved' | 'used' | 'cancelled'; createdAt: string;
}
export interface FlowSource {
  id: string;
  title: string;
  type: 'image' | 'video';
  duration: number;
  width: number;
  height: number;
}

export interface FlowState {
  revision: number | null;
  scenes: FlowScene[];
  requests: FlowRequest[];
  sources?: FlowSource[];
}
export interface FlowApi {
  state(project: string): Promise<FlowState>;
  credits(): Promise<FlowCredits>;
  configure(input: FlowCreditSettings): Promise<FlowCredits>;
  prepare(input: FlowDraft): Promise<{ prompt: string; credits: number }>;
  approve(input: FlowDraft & { credits: number; confirmed: true }): Promise<FlowRequest>;
  open(input: { project: string; id: string }): Promise<void>;
  exportSource(input: {
    project: string;
    id: string;
    assetId: string;
    confirmed: true;
  }): Promise<boolean>;
  settle(input: { project: string; id: string; used: boolean }): Promise<void>;
  importMedia(input: { project: string; id: string; authorized: true }): Promise<boolean>;
}
export const flowChannels = {
  exportSource: 'flow:export-source',
  state: 'flow:state', credits: 'flow:credits', configure: 'flow:configure', prepare: 'flow:prepare',
  approve: 'flow:approve', open: 'flow:open', settle: 'flow:settle', importMedia: 'flow:import',
} as const satisfies Record<keyof FlowApi, string>;
