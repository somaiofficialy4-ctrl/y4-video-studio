import type { SocialPlatform } from './growth-contracts.ts';

export type LivePlatform = Exclude<SocialPlatform, 'TikTok'>;
export type LiveAccount = { id: string; label: string; expires?: number };
export type MetricRow = { metric: string; value: number | null; day: string; basis: 'day' | 'interval'; from?: string; observed?: number };
export type LivePost = { id: string; label?: string; day?: string; views?: number | null; likes?: number | null;
  thumbnail?: boolean; reactions?: number | null; comments?: number | null; shares?: number | null };
export type AnalyticsIssue = { stage: string; message: string; retryAt?: number };
export type OwnerSnapshot = { audience: number | null; rows: MetricRow[]; posts: LivePost[]; postBasis: 'period views' | 'recent post totals'; from: string; to: string; issues?: AnalyticsIssue[]; rankingAvailable?: boolean; rankingObserved?: number; audienceObserved?: number };
export type AnalyticsSnapshot = OwnerSnapshot & { observed: number };
export type AudiencePoint = { observed: number; value: number | null };
export type UnifiedAccount = LiveAccount & {
  platform: LivePlatform; snapshot?: AnalyticsSnapshot; audience: AudiencePoint[];
  status: 'connected' | 'refreshing' | 'throttled' | 'reauthorize' | 'unavailable';
  retryAt?: number;
  problem?: string;
  deferred?: { reason: 'cache' | 'cooldown'; until: number };
};
export type UnifiedView = {
  enabled: boolean; automatic: boolean; minutes: number; accounts: UnifiedAccount[];
  locked: LivePlatform[]; busy: boolean;
};
export const intervals = [15, 30, 60, 120] as const;
export const analyticsRetentionDays = 28;
export const millisecondsPerDay = 86_400_000;

export function netAudience(before: number | null, after: number | null) {
  if (before === null || after === null) return undefined;
  return { net: after - before, percent: before === 0 ? null : (after - before) / before * 100 };
}

export type GrowthPeriod = 'daily' | 'weekly' | 'monthly' | 'yearly';

export function audiencePeriods(points: AudiencePoint[], period: GrowthPeriod) {
  const windows = new Map<string, AudiencePoint[]>();
  for (const point of [...points].sort((a, b) => a.observed - b.observed)) {
    const date = new Date(point.observed);
    if (period === 'weekly') date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
    const time = date.toISOString();
    const key = time.slice(0, period === 'yearly' ? 4 : period === 'monthly' ? 7 : 10);
    const values = windows.get(key) ?? [];
    values.push(point);
    windows.set(key, values);
  }
  let previous: AudiencePoint | undefined;
  return [...windows].map(([key, values]) => {
    const last = values.at(-1)!;
    const entry = { key, last, first: values[0], observedDays: new Set(values.filter((point) => point.value !== null).map((point) => new Date(point.observed).toISOString().slice(0, 10))).size, previous };
    previous = last;
    return entry;
  });
}

export function metricInRange(row: MetricRow, from: string, to: string) {
  const end = row.day.slice(0, 10);
  return end >= from && end <= to && (!row.from || row.from >= from);
}
