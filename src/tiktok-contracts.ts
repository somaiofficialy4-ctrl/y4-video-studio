export const tiktokRedirectPath = '/tiktok/callback/';
export const tiktokRegisteredRedirect = 'http://127.0.0.1:*' + tiktokRedirectPath;
export const tiktokScopes = ['user.info.basic', 'user.info.stats', 'video.list'] as const;
export type TikTokScope = typeof tiktokScopes[number];
export type TikTokEnvironment = 'sandbox' | 'production';
export interface TikTokState {
  secure: boolean;
  broker?: TikTokEnvironment;
  channels: { id: string; label: string; environment: TikTokEnvironment; missingScopes: TikTokScope[] }[];
}
export interface TikTokReport {
  environment: TikTokEnvironment;
  observed: string;
  profile: { label: string; followers: number | null; following: number | null; likes: number | null; videos: number | null };
  videos: { id: string; title: string; published?: string; views: number | null; likes: number | null; comments: number | null; shares: number | null }[];
  videoStatus: 'available' | 'scopeRequired' | 'unavailable';
  hasMore: boolean;
}
