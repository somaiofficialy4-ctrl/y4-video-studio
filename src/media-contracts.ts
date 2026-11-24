export const orientations = ['landscape', 'portrait'] as const;
export type Orientation = typeof orientations[number];
export type Rights = 'unverified' | 'user-authorized' | 'open-license';
export interface MediaAsset {
  id: string; project: string; title: string; source: string | null;
  kind: 'local' | 'download' | 'recording'; rights: Rights; license: string;
  status: 'pending' | 'approved' | 'rejected'; duration: number; width: number; height: number; codec: string;
}
export interface MediaCandidate { id: string; title: string; page: string; download: string; license: string; attribution: string }
export interface MediaScene { index: number; start: number; end: number; narration: string; landscape: string | null; portrait: string | null }
export interface MediaState {
  assets: MediaAsset[]; scenes: MediaScene[]; voiceDuration: number | null; ready: boolean;
}
export interface MediaProgress { message: string; received: number; total: number | null }
export interface MediaApi {
  state(project: string): Promise<MediaState>;
  plan(project: string): Promise<MediaState>;
  discover(project: string, scene?: number): Promise<{ items: MediaCandidate[]; note: string }>;
  progress(project: string): Promise<MediaProgress | null>;
  importVideo(input: { project: string; title: string; source: string | null; permission: string }): Promise<MediaAsset | null>;
  download(input: { project: string; candidateId?: string; url?: string; title?: string; permission?: string }): Promise<MediaAsset>;
  record(input: { project: string; url: string; orientation: Orientation; permission: string; captureAllowed: boolean; demo: string }): Promise<MediaAsset>;
  review(input: { project: string; id: string; approve: boolean; permission: string }): Promise<MediaAsset>;
}
export const mediaChannels = {
  state: 'media:state', plan: 'media:plan', discover: 'media:discover', progress: 'media:progress', importVideo: 'media:import',
  download: 'media:download', record: 'media:record', review: 'media:review',
} as const satisfies Record<keyof MediaApi, string>;
