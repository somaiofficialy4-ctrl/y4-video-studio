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
export interface MediaAsset {
  id: string; project: string; title: string; source: string | null;
  kind: 'local' | 'download' | 'recording'; rights: Rights; license: string; provider?: FootageProvider;
  status: 'pending' | 'approved' | 'rejected'; duration: number; width: number; height: number; codec: string;
}
export interface MediaCandidate {
  id: string; title: string; page: string; download: string; license: string; attribution: string;
  provider?: FootageProvider; width?: number; height?: number; duration?: number;
}
export interface MediaScene { index: number; start: number; end: number; narration: string; landscape: string | null; portrait: string | null }
export interface MediaState {
  assets: MediaAsset[]; scenes: MediaScene[]; voiceDuration: number | null; ready: boolean;
}
export interface MediaProgress { message: string; received: number; total: number | null }
export interface MediaApi {
  state(project: string): Promise<MediaState>;
  plan(project: string): Promise<MediaState>;
  discover(project: string, scene?: number): Promise<{ items: MediaCandidate[]; note: string }>;
  providers(): Promise<MediaProviderStatus[]>;
  saveProviderKey(provider: StockProvider, replace: boolean): Promise<MediaProviderStatus>;
  removeProviderKey(provider: StockProvider): Promise<MediaProviderStatus>;
  testProvider(provider: StockProvider): Promise<{ checkedAt: number; cached: boolean }>;
  providerLink(provider: FootageProvider): Promise<void>;
  progress(project: string): Promise<MediaProgress | null>;
  importVideo(input: { project: string; title: string; source: string | null; permission: string }): Promise<MediaAsset | null>;
  download(input: { project: string; candidateId?: string; scene?: number; url?: string; title?: string; permission?: string }): Promise<MediaAsset>;
  record(input: { project: string; url: string; orientation: Orientation; permission: string; captureAllowed: boolean; demo: string }): Promise<MediaAsset>;
  review(input: { project: string; id: string; approve: boolean; permission: string }): Promise<MediaAsset>;
}
export const mediaChannels = {
  state: 'media:state', plan: 'media:plan', discover: 'media:discover', progress: 'media:progress', providerLink: 'media:provider-link',
  providers: 'media:providers', saveProviderKey: 'media:provider-save',
  removeProviderKey: 'media:provider-remove', testProvider: 'media:provider-test', importVideo: 'media:import',
  download: 'media:download', record: 'media:record', review: 'media:review',
} as const satisfies Record<keyof MediaApi, string>;
