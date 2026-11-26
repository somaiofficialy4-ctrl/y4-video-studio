import type { Format } from './design/contracts.ts';
import type { TypographySettings } from './typography/settings.ts';

export const platformPresets = {
  youtube: { label: 'YouTube Regular', format: 'landscape', title: 100, description: 5000, hashtags: 15, safe: [5, 6, 5, 9] },
  tiktok: { label: 'TikTok', format: 'portrait', title: 100, description: 2200, hashtags: 15, safe: [8, 12, 17, 22] },
  facebook: { label: 'Facebook Regular', format: 'landscape', title: 100, description: 2200, hashtags: 15, safe: [6, 7, 6, 12] },
  instagram: { label: 'Instagram Regular', format: 'landscape', title: 100, description: 2200, hashtags: 5, safe: [8, 8, 8, 13] },
} as const;
export type Platform = keyof typeof platformPresets;
export const platforms = Object.keys(platformPresets) as Platform[];

export interface ThumbnailSpec {
  template: string; format: Format; platform: Platform; headline: string; typography: TypographySettings;
  background: string; image: string | null; x: number; y: number; zoom: number; framing: 'cover' | 'contain';
  logo: 'left' | 'right';
}
export interface ThumbnailRevision {
  id: string; alternative: string; parent: string | null; created: number; revision: number;
  spec: ThumbnailSpec; approved: boolean; image?: string; logo?: string; preview?: string;
}
export interface ThumbnailState {
  headline: string; ready: boolean; alternatives: ThumbnailRevision[];
  history: ThumbnailRevision[]; favorites: string[]; recent: string[];
  assets: { id: string; label: string; url: string }[]; footage: { id: string; title: string; duration: number }[];
  logo?: string; flowImages: { id: string; title: string }[]; masters: boolean; recommendation: string;
}
export interface Metadata {
  title: string; description: string; hashtags: string[]; keywords: string[];
  thumbnail: string | null; master: string | null; checklist: boolean; account?: string; plannedAt?: string;
}
export interface Publication {
  platform: Platform; version: number; metadata: Metadata; status: 'draft' | 'approved' | 'exported' | 'published';
  issues: string[]; url?: string; folder?: string;
}
export interface PublishingState {
  publications: Publication[];
  masters: { id: string; label: string }[];
  thumbnails: ThumbnailRevision[];
  history: { platform: Platform; action: string; at: number; detail: string }[];
  busy: boolean;
}

export const phase9Channels = {
  thumbnail: 'phase9:thumbnail', thumbnailSave: 'phase9:thumb-save', thumbnailHead: 'phase9:thumb-head',
  thumbnailRender: 'phase9:thumb-render', thumbnailApprove: 'phase9:thumb-approve', thumbnailAsset: 'phase9:thumb-asset',
  thumbnailFavorite: 'phase9:thumb-favorite', publishing: 'phase9:publishing', publishingSave: 'phase9:publish-save',
  publishingApprove: 'phase9:publish-approve', publishingSuggest: 'phase9:publish-suggest', publishingExport: 'phase9:publish-export', publishingRecord: 'phase9:publish-record',
  openPackage: 'phase9:open-package', copyText: 'phase9:copy-text', cancel: 'phase9:cancel',
} as const;
export interface Phase9Api {
  thumbnail(project: string): Promise<ThumbnailState>;
  thumbnailSave(input: { project: string; head: string | null; spec: ThumbnailSpec }): Promise<ThumbnailState>;
  thumbnailHead(input: { project: string; id: string; head: string }): Promise<ThumbnailState>;
  thumbnailRender(input: { project: string; id: string }): Promise<ThumbnailState>;
  thumbnailApprove(input: { project: string; id: string; confirmed: boolean }): Promise<ThumbnailState>;
  thumbnailAsset(input: { project: string; kind: 'file' | 'footage' | 'master' | 'flow'; rights?: string; id?: string; format?: Format; seconds?: number }): Promise<ThumbnailState>;
  thumbnailFavorite(input: { project: string; template: string; favorite: boolean }): Promise<ThumbnailState>;
  publishing(project: string): Promise<PublishingState>;
  publishingSave(input: { project: string; platform: Platform; version: number; metadata: Metadata }): Promise<PublishingState>;
  publishingSuggest(input: { project: string; platform: Platform; confirmed: boolean }): Promise<Pick<Metadata, 'title' | 'description' | 'hashtags' | 'keywords'>>;
  publishingApprove(input: { project: string; platform: Platform; version: number; confirmed: boolean }): Promise<PublishingState>;
  publishingExport(input: { project: string; platforms: Platform[] }): Promise<PublishingState>;
  publishingRecord(input: { project: string; platform: Platform; version: number; url: string; confirmed: boolean }): Promise<PublishingState>;
  openPackage(input: { project: string; platform: Platform }): Promise<void>;
  copyText(text: string): Promise<void>;
  cancel(project: string): Promise<void>;
}

export const publicationChecklist = [
  'Confirm the correct destination account and the intended visibility.',
  'Check Somali metadata, factual claims, playback, cover crop and original Y4 branding.',
  'Review source permissions, attributions and platform disclosure requirements for synthetic material.',
  'Check how this destination classifies the uploaded video. Confirm the intended placement before publishing.',
  'Publish manually and record the actual video link after verifying the post.',
];
