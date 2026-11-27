import type { LivePost } from '../../unified-analytics.ts';
import { AnalyticsReadError } from './live-error.ts';
import type { SocialPlatform } from '../../growth-contracts.ts';
import type { CredentialStore } from '../credentials.ts';
import { boundedJson, googleFetch } from '../operations/oauth.ts';

export type OwnerPlatform = Exclude<SocialPlatform, 'YouTube'>;
type Identity = { id: string; label: string; followers: number | null };
type Connection = { platform: OwnerPlatform; id: string; label: string; token: string };
type Observation = { scope: string; metric: string; value: number | null; periodEnd?: string; periodStart?: string };
const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {};
const graph = 'https://graph.facebook.com/v26.0/';

export function ownerPlatform(input: unknown): OwnerPlatform {
  if (input !== 'Facebook' && input !== 'Instagram' && input !== 'TikTok') throw new Error('Choose TikTok, Facebook, or Instagram.');
  return input;
}

export class OwnerSocial {
  private busy = false;
  private readonly retryAt = new Map<OwnerPlatform, number>();
  constructor(private readonly store: CredentialStore, private readonly fetcher: typeof fetch = fetch) {}

  private rows(): Connection[] { return this.store.exists() ? JSON.parse(this.store.read()) as Connection[] : []; }

  state(platform: OwnerPlatform) {
    const secure = this.store.secure();
    return { secure, channels: secure ? this.rows().filter((row) => row.platform === platform).map(({ id, label }) => ({ id, label })) : [] };
  }

  private async exclusive<T>(action: () => Promise<T>) {
    if (!this.store.secure()) throw new Error('Unlock an OS-backed credential store first.');
    if (this.busy) throw new Error('Wait for the current social connector operation.');
    this.busy = true;
    try { return await action(); }
    finally { this.busy = false; }
  }

  private async request(platform: OwnerPlatform, path: string, token: string, body?: object) {
    if (Date.now() < (this.retryAt.get(platform) ?? 0)) throw new AnalyticsReadError(platform + ' reads are paused after throttling. Try later.', 'throttled', this.retryAt.get(platform));
    const origin = platform === 'TikTok' ? 'https://open.tiktokapis.com/v2/' : graph;
    const response = await googleFetch(this.fetcher, origin + path, AbortSignal.timeout(30_000), {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const payload = response.ok ? await boundedJson(response) : object(await boundedJson(response).catch(() => null));
    const error = object(payload.error);
    const code = error.code;
    if (response.status === 429 || code === 'rate_limit_exceeded' || code === 4 || code === 17 || code === 32 || code === 613 || code === 80001 || code === 80002) {
      const retry = response.headers.get('retry-after') ?? '';
      const interval = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
      const retryAt = Date.now() + Math.max(60_000, interval || 0);
      this.retryAt.set(platform, retryAt);
      throw new AnalyticsReadError(platform + ' rate-limited the request. Try later.', 'throttled', retryAt);
    }
    if (response.status === 401 || code === 190 || code === 'access_token_invalid') throw new AnalyticsReadError(platform + ' authorization expired or was revoked. Reconnect with a current approved grant.', 'authorization');
    if (!response.ok || (code && code !== 'ok')) throw new Error(platform + ' did not grant this read. Check app permissions, account eligibility, and API availability.');
    return payload;
  }

  private async identity(platform: OwnerPlatform, token: string): Promise<Identity> {
    const payload = platform === 'TikTok' ? object(object((await this.request(platform,
      'user/info/?fields=open_id,display_name,follower_count', token)).data).user) :
      await this.request(platform, 'me?fields=' + (platform === 'Facebook' ? 'id,name,followers_count' :
        'id,instagram_business_account%7Bid,username,followers_count%7D'), token);
    const row = platform === 'Instagram' ? object(payload.instagram_business_account) : payload;
    const id = platform === 'TikTok' ? row.open_id : row.id;
    const label = platform === 'TikTok' ? row.display_name : platform === 'Facebook' ? row.name : row.username;
    if (typeof id !== 'string' || !(platform === 'TikTok' ? /^[\w-]{1,128}$/ : /^\d{1,32}$/).test(id) ||
        typeof label !== 'string' || !label.trim()) throw new Error('No eligible identity was returned. Check the token type and granted permissions.');
    return { id, label: label.slice(0, 180), followers: count(platform === 'TikTok' ? row.follower_count : row.followers_count) };
  }

  connect(platform: OwnerPlatform, token: string) {
    return this.exclusive(async () => {
      if (!/^[\x21-\x7e]{1,4096}$/.test(token)) throw new Error('Enter an approved provider access token.');
      const identity = await this.identity(platform, token);
      const rows = this.rows().filter((row) => row.platform !== platform || row.id !== identity.id);
      if (rows.length >= 24) throw new Error('Disconnect an account before connecting another.');
      this.store.replace(JSON.stringify([...rows, { platform, id: identity.id, label: identity.label, token }]));
      return this.state(platform);
    });
  }

  disconnect(platform: OwnerPlatform, id: unknown) {
    return this.exclusive(async () => {
      const saved = this.rows();
      const rows = saved.filter((row) => row.platform !== platform || row.id !== id);
      if (rows.length === saved.length) throw new Error('Choose a connected account.');
      if (rows.length) this.store.replace(JSON.stringify(rows));
      else this.store.remove();
      return this.state(platform);
    });
  }

  private async recentPosts(platform: 'Facebook' | 'Instagram', id: string, token: string): Promise<LivePost[]> {
    const facebook = platform === 'Facebook';
    const fields = facebook ? 'id,message,created_time,reactions.limit(0).summary(true),comments.limit(0).summary(true),shares' :
      'id,caption,timestamp,like_count,comments_count';
    const result = await this.request(platform, id + (facebook ? '/published_posts?' : '/media?') +
      new URLSearchParams({ fields, limit: '15' }), token);
    if (!Array.isArray(result.data)) return [];
    return result.data.slice(0, 15).flatMap((value) => {
      const row = object(value);
      if (typeof row.id !== 'string' || !/^\d{1,32}(?:_\d{1,32})?$/.test(row.id)) return [];
      const published = facebook ? row.created_time : row.timestamp;
      const day = typeof published === 'string' && Number.isFinite(Date.parse(published)) ? new Date(published).toISOString().slice(0, 10) : undefined;
      const title = facebook ? row.message : row.caption;
      return [{ id: row.id, day, label: typeof title === 'string' ? title.trim().slice(0, 180) || undefined : undefined, reactions: facebook ? count(object(object(row.reactions).summary).total_count) : undefined,
        likes: facebook ? undefined : count(row.like_count), comments: count(facebook ? object(object(row.comments).summary).total_count : row.comments_count),
        shares: facebook ? count(object(row.shares).count) : undefined }];
    });
  }

  sync(platform: OwnerPlatform, id: unknown, extended = false) {
    return this.exclusive(async () => {
      const grant = this.rows().find((row) => row.platform === platform && row.id === id);
      if (!grant) throw new Error('Choose a connected account.');
      const channel = await this.identity(platform, grant.token);
      if (channel.id !== grant.id) throw new Error('The provider returned a different account.');
      const observations: Observation[] = [];
      let posts: LivePost[] = [];
      if (platform === 'TikTok') {
        const result = await this.request(platform, 'video/list/?fields=id,title,view_count,like_count,comment_count,share_count', grant.token, { max_count: 20 });
        const videos = object(result.data).videos;
        if (Array.isArray(videos)) for (const value of videos.slice(0, 20)) {
          const row = object(value);
          if (typeof row.id !== 'string' || !/^\d{1,32}$/.test(row.id)) continue;
          for (const metric of ['view_count', 'like_count', 'comment_count', 'share_count']) {
            observations.push({ scope: row.id, metric, value: count(row[metric]) });
          }
        }
      } else {
        const metric = platform === 'Facebook' ? 'page_total_actions' : 'reach';
        const collect = async (metric: string, query = '') => {
          const result = await this.request(platform, grant.id + '/insights?period=day&metric=' + metric + query, grant.token);
          if (Array.isArray(result.data)) for (const value of result.data.slice(0, 10)) {
            const row = object(value);
            if (row.name !== metric || !Array.isArray(row.values)) continue;
            for (const sample of row.values.slice(0, 100)) {
              const observation = object(sample);
              if (typeof observation.end_time === 'string' && Number.isFinite(Date.parse(observation.end_time))) {
                observations.push({ scope: 'Account', metric, value: count(observation.value), periodEnd: observation.end_time.slice(0, 35) });
              }
            }
          }
        };
        const optional = async (read: () => Promise<void>) => {
          try { await read(); } catch (error) {
            if (error instanceof AnalyticsReadError) throw error;
          }
        };
        if (!extended) await collect(metric);
        else {
          await optional(() => collect(metric));
          if (platform === 'Facebook') {
            await optional(() => collect('page_media_view'));
            await optional(() => collect('page_total_media_view_unique'));
          } else {
            await optional(async () => {
              const until = Math.floor(Date.now() / 86_400_000) * 86_400;
              const since = until - 7 * 86_400;
              const metrics = ['views', 'likes', 'comments', 'shares', 'total_interactions', 'reach'];
              const params = new URLSearchParams({ period: 'day', metric_type: 'total_value', metric: metrics.join(','),
                since: String(since), until: String(until) });
              const result = await this.request(platform, grant.id + '/insights?' + params, grant.token);
              if (Array.isArray(result.data)) for (const value of result.data.slice(0, 10)) {
                const row = object(value);
                if (typeof row.name !== 'string' || !metrics.includes(row.name)) continue;
                observations.push({ scope: 'Account', metric: row.name, value: count(object(row.total_value).value),
                  periodStart: new Date(since * 1000).toISOString().slice(0, 10),
                  periodEnd: new Date(until * 1000).toISOString().slice(0, 10) });
              }
            });
          }
          await optional(async () => { posts = await this.recentPosts(platform, grant.id, grant.token); });
        }
      }
      return { channel, observations, posts, observed: new Date().toISOString() };
    });
  }
}
