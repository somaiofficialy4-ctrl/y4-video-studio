import type { FlowModel, FlowPurpose, FlowWorkflow } from './flow-contracts.ts';

export interface FlowOrigin {
  workflow?: FlowWorkflow;
  requestId: string; revision: number; scene: number | null; sceneKey: string | null; purpose: FlowPurpose; model: FlowModel;
}
export const orientations = ['landscape', 'portrait'] as const;
export type Orientation = typeof orientations[number];
export const stockProviders = ['Pexels', 'Pixabay'] as const;
export type StockProvider = typeof stockProviders[number];
export const footageProviders = ['Wikimedia Commons', ...stockProviders] as const;
export interface MediaProviderStatus {
  provider: StockProvider; keySource: 'saved' | 'environment' | null; secureStorage: boolean;
}
export type FootageProvider = typeof footageProviders[number];
export type Rights = 'unverified' | 'user-authorized' | 'open-license' | 'provider-license';
export type FootageKind = 'product-demo' | 'product-related' | 'stock' | 'official-recording' | 'authorized-promo';
export interface MediaSearchAttempt {
  provider: FootageProvider; query: string; tier: 'exact' | 'broader' | 'manual';
  status: 'searched' | 'cached' | 'unavailable'; received: number; accepted: number;
  rejected: Record<string, number>; rejectedClips?: { title: string; reason: string }[]; message?: string;
}
export interface MediaDiscovery {
  items: MediaCandidate[]; alternatives?: string[]; note: string; diagnostics: MediaSearchAttempt[];
}
export interface MediaAsset {
  id: string; project: string; title: string; source: string | null;
  kind: 'local' | 'download' | 'recording' | 'generated'; flow?: FlowOrigin; rights: Rights; license: string; provider?: FootageProvider;
  footageKind?: FootageKind; sceneTargets?: string[]; batchTargets?: string[]; description?: string; downloadSource?: string; recordedPage?: string;
  status: 'pending' | 'approved' | 'rejected'; duration: number; width: number; height: number; codec: string;
}
export interface MediaCandidate {
  id: string; title: string; page: string; download: string; license: string; attribution: string; relevance?: number;
  provider?: FootageProvider; footageKind?: FootageKind; description?: string; width?: number; height?: number; duration?: number;
}
export interface SceneClip {
  edit?: 'detail' | 'motion';
  cutFrames?: number;
  assetId: string; sourceIn: number; duration: number;
  framing: Record<Orientation, 'cover' | 'contain'>;
}
export const isFollowMe = (text: string) => /^follow me[.!]?$/i.test(text.trim());
export interface SceneTiming { index: number; start: number; end: number; narration: string; branding?: boolean }
export interface MediaScene extends SceneTiming {
  clips: SceneClip[]; suggestions: SceneClip[]; mode: 'automatic' | 'manual'; covered: number;
}
export interface SceneAssignment {
  project: string; voice: string; scene: number; assets: string[] | null;
}
export const maxSceneClips = 12;
export interface OfficialFootageSource {
  id: string; title: string; url: string; scenes: number[];
}
export interface FootageGrant {
  sourceId: string; permission: string; allowPromo: boolean;
}
export interface FootageBatch {
  state: MediaState;
  scenes: { index: number; keywords: string[]; notes: string[] }[];
}
export const maxFootageGrants = 8;
export const maxBatchReview = 24;
export interface MediaState {
  officialSources: OfficialFootageSource[];
  reviewClips: { id: string; scenes: number[] }[];
  scenesPending: { index: number; covered: number }[];
  assets: MediaAsset[]; assignable: string[]; scenes: MediaScene[]; voiceDuration: number | null; ready: boolean; voice: string | null;
}
export interface MediaProgress { message: string; received: number; total: number | null }
export interface MediaApi {
  state(project: string): Promise<MediaState>;
  plan(project: string): Promise<MediaState>;
  assign(input: SceneAssignment): Promise<MediaState>;
  findAll(input: { project: string; voice: string; grants: FootageGrant[] }): Promise<FootageBatch>;
  reviewBatch(input: { project: string; voice: string; ids: string[]; approve: boolean }): Promise<MediaState>;
  discover(project: string, scene?: number, keywords?: string): Promise<MediaDiscovery>;
  providers(): Promise<MediaProviderStatus[]>;
  saveProviderKey(provider: StockProvider, replace: boolean): Promise<MediaProviderStatus>;
  removeProviderKey(provider: StockProvider): Promise<MediaProviderStatus>;
  testProvider(provider: StockProvider): Promise<{ checkedAt: number; cached: boolean }>;
  providerLink(provider: FootageProvider): Promise<void>;
  progress(project: string): Promise<MediaProgress | null>;
  importVideo(input: { project: string; title: string; source: string | null; permission: string }): Promise<MediaAsset | null>;
  download(input: { project: string; candidateId?: string; scene?: number; keywords?: string; url?: string; title?: string; permission?: string }): Promise<MediaAsset>;
  cancelRecording(project: string): Promise<void>;
  record(input: { project: string; url: string; orientation: Orientation; permission: string; captureAllowed: boolean; demo: string; seconds?: number; zoom?: number }): Promise<MediaAsset>;
  review(input: { project: string; id: string; approve: boolean; permission: string }): Promise<MediaAsset>;
}
export const mediaChannels = {
  state: 'media:state', plan: 'media:plan', assign: 'media:assign', findAll: 'media:find-all', reviewBatch: 'media:review-batch', discover: 'media:discover', progress: 'media:progress', providerLink: 'media:provider-link',
  providers: 'media:providers', saveProviderKey: 'media:provider-save',
  removeProviderKey: 'media:provider-remove', testProvider: 'media:provider-test', importVideo: 'media:import',
  download: 'media:download', record: 'media:record', cancelRecording: 'media:record-cancel', review: 'media:review',
} as const satisfies Record<keyof MediaApi, string>;
