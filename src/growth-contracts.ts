export const socialPlatforms = ['YouTube', 'TikTok', 'Facebook', 'Instagram'] as const;
export const growthMetrics = ['followers', 'new_followers', 'views', 'impressions', 'reach', 'likes', 'comments', 'shares', 'watch_minutes', 'retention_percent', 'estimated_revenue', 'audience_country', 'audience_demographic'] as const;
export type SocialPlatform = typeof socialPlatforms[number];
export type GrowthMetric = typeof growthMetrics[number];
export type GrowthAccount = { id: string; label: string; platform: SocialPlatform };
export type GrowthFact = { day: string; post: string; metric: GrowthMetric; value: number | null; unit: string; source: 'manual' | 'csv'; status: 'observed' | 'unavailable' | 'withheld' | 'delayed'; basis: 'daily' | 'snapshot'; recorded: string };
export const growthKinds = ['topic', 'competitor', 'experiment', 'plan', 'goal'] as const;
export type GrowthNote = { id: string; kind: typeof growthKinds[number]; title: string; notes: string; day: string; url: string };
export type GrowthTarget = { metric: 'followers' | 'views'; day: string; target: number; actual: number | null; observedDay: string | null };
export type PostingTest = { native: string; cohort: string; published: string; views: number; evidence: string };
export type GrowthView = { accounts: GrowthAccount[]; targets: GrowthTarget[]; postingTests: PostingTest[]; facts: GrowthFact[]; notes: GrowthNote[]; originals: number; posts: { platform: string; count: number }[]; publications: { platform: string; day: string; title: string; url: string }[]; batches: { id: string; recorded: string; count: number }[] };
export const growthChannels = ['unifiedView', 'unifiedOpen', 'unifiedConfigure', 'unifiedRefresh', 'unifiedExport', 'view', 'account', 'preview', 'import', 'manual', 'rollback', 'note', 'target', 'postingTest', 'export', 'youtubeState', 'youtubeConnect', 'youtubeSync', 'youtubeDisconnect', 'ownerState', 'ownerConnect', 'ownerSync', 'ownerDisconnect', 'tiktokState', 'tiktokConnect', 'tiktokSync', 'tiktokDisconnect'] as const;
export type GrowthAction = typeof growthChannels[number];
export interface GrowthApi {
  run(action: GrowthAction, input: unknown): Promise<unknown>;
}
